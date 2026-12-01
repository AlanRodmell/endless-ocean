import json, pathlib, urllib.request, urllib.parse, hashlib, zipfile, io, concurrent.futures, time
root=pathlib.Path(__file__).resolve().parents[1]/"assets"/"environment"
cat=json.loads((root/"catalogue.json").read_text())
def get(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"DeepDiveAssetImporter/2.0 (+https://github.com/AlanRodmell/endless-ocean)"}),timeout=90) as r:
                data=r.read(75*1024*1024+1)
                if len(data)>75*1024*1024: raise ValueError("file exceeds 75 MB cap")
                return data
        except Exception:
            if i==2: raise
            time.sleep(2**i)
def save(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(data)
def verified(entry):
    data=get(entry["url"])
    if entry.get("md5") and hashlib.md5(data).hexdigest()!=entry["md5"]: raise ValueError("checksum mismatch")
    return data
def safe(folder,name):
    p=(folder/name).resolve()
    if not p.is_relative_to(folder.resolve()): raise ValueError("unsafe path")
    return p
def poly(id):
    folder=root/"geology"/id
    metadata=json.loads(get("https://api.polyhaven.com/files/"+id))
    entry=metadata["gltf"]["1k"]["gltf"]
    data=verified(entry); model=json.loads(data)
    main=folder/(id+".gltf")
    includes=entry.get("include",{})
    for item in model.get("buffers",[])+model.get("images",[]):
        uri=item.get("uri","")
        if not uri or uri.startswith("data:"): continue
        path=safe(folder,urllib.parse.unquote(uri))
        info=includes.get(uri) or includes.get(urllib.parse.unquote(uri))
        if not info: info={"url":urllib.parse.urljoin(entry["url"],uri)}
        save(path,verified(info))
    save(main,data)
    return {"path":str(main.relative_to(root)),"source":"https://polyhaven.com/a/"+id}
def direct(item):
    data=get(item["url"])
    if data[:4]!=b"glTF" or len(data)<20 or int.from_bytes(data[8:12],"little")!=len(data): raise ValueError("invalid GLB")
    path=root/item["category"]/(item["id"]+".glb");save(path,data)
    return {"path":str(path.relative_to(root)),"source":item["source"],"bytes":len(data)}
def archive(item):
    folder=root/"effects"/item["id"];n=0
    with zipfile.ZipFile(io.BytesIO(get(item["url"]))) as z:
        for f in z.infolist():
            if f.filename.lower().endswith(".png") and f.file_size<10*1024*1024:
                save(safe(folder,f.filename),z.read(f));n+=1
    if not n: raise ValueError("no PNG files")
    return {"path":str(folder.relative_to(root)),"source":item["source"],"images":n}
tasks=[(poly,x,x) for x in cat["polyhaven"]]+[(direct,x,x["id"]) for x in cat["direct"]]+[(archive,x,x["id"]) for x in cat["archives"]]
report={}
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    futures={pool.submit(fn,arg):id for fn,arg,id in tasks}
    for f in concurrent.futures.as_completed(futures):
        id=futures[f]
        try: report[id]={"status":"ok",**f.result()}
        except Exception as e: report[id]={"status":"failed","error":str(e)}
        print(id,report[id],flush=True)
save(root/"import-report.json",json.dumps(report,indent=2).encode())
