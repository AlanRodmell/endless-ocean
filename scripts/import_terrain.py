import json, pathlib, urllib.request, zipfile, io, concurrent.futures
root=pathlib.Path(__file__).resolve().parents[1]/"assets"/"terrain"
catalog=json.loads((root/"catalogue.json").read_text())
def get(url):
    req=urllib.request.Request(url,headers={"User-Agent":"DeepDiveTerrainImporter/1.0"})
    with urllib.request.urlopen(req,timeout=90) as r: return r.read()
def save(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    if not path.exists(): path.write_bytes(data)
def poly(asset):
    folder=root/"polyhaven"/asset
    if all((folder/(k+".jpg")).exists() for k in ("diff","nor_gl","rough","disp")): return
    data=json.loads(get("https://api.polyhaven.com/files/"+asset))
    for key in ("diff","nor_gl","rough","disp","ao"):
        fmt=data.get(key,{}).get("1k",{}).get("jpg",{})
        if fmt.get("url"): save(folder/(key+".jpg"),get(fmt["url"]))
    if not (folder/"diff.jpg").exists(): raise RuntimeError("No diffuse map: "+asset)
def ambient(asset):
    folder=root/"ambientcg"/asset
    if (folder/"diff.jpg").exists(): return
    data=get("https://ambientcg.com/get?file="+asset+"_1K-JPG.zip")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for name in z.namelist():
            for suffix,key in (("_Color.jpg","diff"),("_NormalGL.jpg","nor_gl"),("_Roughness.jpg","rough"),("_Displacement.jpg","disp"),("_AmbientOcclusion.jpg","ao")):
                if name.endswith(suffix): save(folder/(key+".jpg"),z.read(name))
    if not (folder/"diff.jpg").exists(): raise RuntimeError("No diffuse map: "+asset)
tasks=[(poly,x) for x in catalog["polyhaven"]]+[(ambient,x) for x in catalog["ambientcg"]]
fail=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    futures={pool.submit(fn,x):x for fn,x in tasks}
    for f in concurrent.futures.as_completed(futures):
        try: f.result(); print("OK",futures[f],flush=True)
        except Exception as e: fail.append(futures[f]); print("FAILED",futures[f],e,flush=True)
(root/"import-report.json").write_text(json.dumps({"requested":len(tasks),"failed":fail,"completed":len(tasks)-len(fail)},indent=2))

# Marine vegetation: pinned CC0 GLB assets, validate binary headers before committing.
veg=root.parent/"vegetation"
models=json.loads((veg/"catalogue.json").read_text())
results={}
for model in models:
    try:
        path=veg/model["file"]
        if not path.exists():
            data=get(model["url"])
            if data[:4]!=b"glTF" or len(data)<20: raise ValueError("Invalid GLB")
            if int.from_bytes(data[8:12],"little")!=len(data): raise ValueError("Truncated GLB")
            save(path,data)
        results[model["file"]]={"status":"ok","bytes":path.stat().st_size}
    except Exception as e: results[model["file"]]={"status":"failed","error":str(e)}
(veg/"import-report.json").write_text(json.dumps(results,indent=2))
