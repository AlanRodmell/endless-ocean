import {GLTFLoader} from 'https://unpkg.com/three@0.170.0/examples/jsm/loaders/GLTFLoader.js';
import {oarweedGeometry} from './marineAssets.js?v=0.2.21';
import * as T from 'three';
import {OrbitControls} from 'https://unpkg.com/three@0.170.0/examples/jsm/controls/OrbitControls.js';
import {atlas,bakePhotos,SIZE,terrainSample} from './terrainAtlas.js?v=0.9.0';
const $=id=>document.getElementById(id),cv=$('view'),map=$('map'),ctx=map.getContext('2d');
const renderer=new T.WebGLRenderer({canvas:cv,antialias:false});renderer.setPixelRatio(1);renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.85;
const scene=new T.Scene(),camera=new T.PerspectiveCamera(48,1,.2,1800),ctl=new OrbitControls(camera,cv);camera.position.set(155,120,180);ctl.target.set(0,6,0);ctl.enableDamping=true;
const ambient=new T.HemisphereLight(0xc7efff,0x605648,1.15),sun=new T.DirectionalLight(0xfff1db,1.45);sun.position.set(-70,110,45);scene.add(ambient,sun);
let current=null,mesh=null,texture=null,serial=0,extraTextures=[],props=null;
const limits=()=>({fast:{rock:80000,formation:150000,coral:50000,kelp:24,pebble:180},balanced:{rock:200000,formation:350000,coral:150000,kelp:60,pebble:400},detail:{rock:450000,formation:800000,coral:400000,kelp:120,pebble:800}}[$('quality').value]);
const tris=g=>(g.index?.count||g.attributes.position.count)/3;
const cost=scan=>Math.max(1,scan.parts.reduce((n,p)=>n+tris(p.g),0));
function subset(items,n){n=Math.max(0,Math.min(items.length,Math.floor(n)));return Array.from({length:n},(_,i)=>items[Math.floor(i*items.length/n)]);}
const propAssets={rock:[new T.SphereGeometry(1,24,16),new T.MeshStandardMaterial({color:0x666a60,roughness:.94})],pebble:[new T.SphereGeometry(1,10,7),new T.MeshStandardMaterial({color:0x999180,roughness:.92})],kelp:[oarweedGeometry(),new T.MeshStandardMaterial({color:0x817044,vertexColors:true,side:T.DoubleSide,roughness:.7})]};
propAssets.kelp[0].translate(0,2.5,0);
const pRock=propAssets.rock[0].attributes.position;for(let k=0;k<pRock.count;k++){const x=pRock.getX(k),y=pRock.getY(k),z=pRock.getZ(k),f=1+.15*Math.sin(x*4+y*2)*Math.cos(z*3);pRock.setXYZ(k,x*f,y*f*.65,z*f);}propAssets.rock[0].computeVertexNormals();
const scans=[],scanLoader=new GLTFLoader(),formationCache=new Map();
let formationGroup=null,formationSerial=0;
const scanRoot=new URL('../assets/environment/geology/',import.meta.url);
async function loadScan(id,url=new URL(id+'/'+id+'.gltf',scanRoot).href){
 const {scene:root}=await scanLoader.loadAsync(url);
 root.updateMatrixWorld(true);const box=new T.Box3().setFromObject(root),center=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3()),width=Math.max(size.x,size.z);if(!Number.isFinite(width)||width<.001)throw Error('Invalid scan '+id);
 const parts=[];root.traverse(m=>{if(!m.isMesh||m.isSkinnedMesh)return;const g=m.geometry.clone();g.applyMatrix4(m.matrixWorld);g.translate(-center.x,-box.min.y,-center.z);g.scale(2/width,2/width,2/width);parts.push({g,m:m.material});});
 return {id,parts};
}
Promise.allSettled(['boulder_01','rock_09','namaqualand_boulder_02','coast_rocks_01'].map(loadScan)).then(results=>{for(const r of results)if(r.status==='fulfilled'&&r.value.parts.length)scans.push(r.value);$('scanStatus').textContent=scans.length+'/4 scans loaded';if(current)placeProps();});
function addScans(items,f){const obj=new T.Object3D();for(let s=0;s<scans.length;s++){const list=subset(items.filter((_,i)=>i%scans.length===s),limits().rock/scans.length/cost(scans[s]));if(!list.length)continue;for(const {g,m} of scans[s].parts){const batch=new T.InstancedMesh(g,m,list.length);list.forEach((o,i)=>{obj.position.set(o.x,terrainSample(o.x,o.z,current.seed,current.mode).height*f-o.size*.22,o.z);obj.rotation.set(0,o.angle,0);obj.scale.setScalar(o.size);obj.updateMatrix();batch.setMatrixAt(i,obj.matrix);});props.add(batch);}}}
function clearFormations(){if(!formationGroup)return;scene.remove(formationGroup);for(const m of formationGroup.children)if(m.isInstancedMesh)m.dispose();formationGroup=null;}
function getFormation(id){if(!formationCache.has(id))formationCache.set(id,loadScan(id).catch(e=>{formationCache.delete(id);throw e;}));return formationCache.get(id);}
async function placeFormations(){
 const seq=++formationSerial;clearFormations();if(!current||!$('formations').checked||!$('objects').checked||!$('scans').checked)return;
 const plans=current.formations||[],f=Number($('relief').value);
 const ids=[...new Set(plans.map(p=>p.id))];$('formationStatus').textContent='Loading '+ids.length+' formation types…';
 const loaded=await Promise.allSettled(ids.map(getFormation));if(seq!==formationSerial)return;
 formationGroup=new T.Group();const dummy=new T.Object3D();let count=0;
 for(let i=0;i<ids.length;i++){const result=loaded[i];if(result.status!=='fulfilled')continue;const list=subset(plans.filter(p=>p.id===ids[i]),limits().formation/Math.max(1,ids.length)/cost(result.value));if(!list.length)continue;count+=list.length;
 for(const {g,m} of result.value.parts){const mesh=new T.InstancedMesh(g,m,list.length);list.forEach((p,k)=>{const y=terrainSample(p.x,p.z,current.seed,current.mode).height*f;dummy.position.set(p.x,y-p.size*.12,p.z);dummy.rotation.set(0,p.angle,0);dummy.scale.setScalar(p.size/2);dummy.updateMatrix();mesh.setMatrixAt(k,dummy.matrix);});formationGroup.add(mesh);}}
 scene.add(formationGroup);$('formationStatus').textContent=count+'/'+plans.length+' formations placed';
}
const coralCache=new Map();let coralGroup=null,coralSerial=0;
async function placeCoral(){
 const seq=++coralSerial;if(coralGroup){scene.remove(coralGroup);for(const m of coralGroup.children)m.dispose();coralGroup=null;}
 if(!current||!$('coral').checked||!$('objects').checked)return;
 const plans=current.coral||[],ids=[...new Set(plans.map(p=>p.id))],f=Number($('relief').value);
 const loaded=await Promise.allSettled(ids.map(id=>{if(!coralCache.has(id))coralCache.set(id,loadScan(id,new URL('../assets/environment/specimens/'+id+'.glb',import.meta.url).href).catch(e=>{coralCache.delete(id);throw e;}));return coralCache.get(id);}));
 if(seq!==coralSerial)return;coralGroup=new T.Group();const obj=new T.Object3D();let count=0;
 for(let i=0;i<ids.length;i++){if(loaded[i].status!=='fulfilled')continue;const list=subset(plans.filter(p=>p.id===ids[i]),limits().coral/Math.max(1,ids.length)/cost(loaded[i].value));if(!list.length)continue;count+=list.length;for(const {g,m} of loaded[i].value.parts){const batch=new T.InstancedMesh(g,m,list.length);list.forEach((p,k)=>{obj.position.set(p.x,terrainSample(p.x,p.z,current.seed,current.mode).height*f-.06,p.z);obj.rotation.set(0,p.angle,0);obj.scale.setScalar(p.size/2);obj.updateMatrix();batch.setMatrixAt(k,obj.matrix);});coralGroup.add(batch);}}
 scene.add(coralGroup);$('coralStatus').textContent=count+'/'+plans.length+' coral colonies';
}
function paint(){if(!current)return;const c=current.layers[$('layer').value]||current.layers.colour;map.width=c.width;map.height=c.height;ctx.drawImage(c,0,0);}
function placeProps(){if(!current)return;if(props){scene.remove(props);for(const m of props.children)m.dispose();}props=new T.Group();const dummy=new T.Object3D(),f=Number($('relief').value);for(const [type,[g,m]] of Object.entries(propAssets)){const all=current.objects.filter(o=>o.type===type),items=type==='rock'?all:subset(all,limits()[type]);if(!items.length)continue;if(type==='rock'&&$('scans').checked&&scans.length){addScans(items,f);continue;}const chosen=type==='rock'?subset(items,limits().rock/tris(g)):items;const batch=new T.InstancedMesh(g,m,chosen.length);chosen.forEach((o,k)=>{dummy.position.set(o.x,terrainSample(o.x,o.z,current.seed,current.mode).height*f-(type==='rock'?.14*o.size:0),o.z);dummy.rotation.set(0,o.angle,0);dummy.scale.set(o.size,o.size,type==='rock'?o.size*.8:o.size);dummy.updateMatrix();batch.setMatrixAt(k,dummy.matrix);});props.add(batch);}props.visible=$('objects').checked;scene.add(props);}
function updateRelief(){if(!mesh||!current)return;const p=mesh.geometry.attributes.position,f=Number($('relief').value),n=mesh.geometry.parameters.widthSegments;for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const ix=Math.round(i/n*(current.res-1)),iz=Math.round(j/n*(current.res-1));p.setY(j*(n+1)+i,current.field[(iz*current.res+ix)*4]*f);}p.needsUpdate=true;mesh.geometry.computeVertexNormals();mesh.geometry.computeBoundingSphere();placeProps();placeFormations();placeCoral();}
function lighting(){const water=$('water').checked;scene.background=new T.Color(water?0x164b60:0x91a8b1);scene.fog=water?new T.FogExp2(0x164b60,.004):null;ambient.color.setHex(water?0x9edcf3:0xffffff);sun.color.setHex(water?0xb5e5e0:0xfff2dc);}
async function generate(){const token=++serial,seed=Number($('seed').value)|0;$('generate').disabled=true;$('status').textContent='Generating shared terrain layers…';await new Promise(requestAnimationFrame);try{
 const a=atlas(seed,Number($('resolution').value),-128,-128,$('landform').value);if(token!==serial)return;current=a;
 if(mesh){scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();texture.dispose();extraTextures.forEach(t=>t.dispose());extraTextures=[];}
 texture=new T.CanvasTexture(a.layers.colour);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
 // PlaneGeometry has V=1 on its north edge, matching CanvasTexture's default flipY.
 mesh=new T.Mesh(new T.PlaneGeometry(SIZE,SIZE,128,128).rotateX(-Math.PI/2),new T.MeshStandardMaterial({map:texture,roughness:.95}));scene.add(mesh);updateRelief();paint();
 $('status').textContent='Procedural atlas active · loading photographs…';
 try{const counts=await bakePhotos(a,(layer,count)=>{$('status').textContent='Baked '+layer+' · '+count+'/10 source maps';if(layer==='colour'){texture.needsUpdate=true;paint();}});if(token!==serial)return;texture.needsUpdate=true;for(const [layer,prop] of [['normal','normalMap'],['roughness','roughnessMap'],['displacement','bumpMap']]){if(!a.layers[layer]||layer==='displacement'&&a.layers.normal)continue;const t=new T.CanvasTexture(a.layers[layer]);extraTextures.push(t);mesh.material[prop]=t;}if(a.layers.displacement){const d=new T.CanvasTexture(a.layers.displacement);extraTextures.push(d);mesh.material.displacementMap=d;mesh.material.displacementScale=.18;mesh.material.displacementBias=-.09;}mesh.material.normalScale.set(.8,.8);mesh.material.bumpScale=.12;mesh.material.needsUpdate=true;paint();$('status').textContent='Atlas '+a.res+'² · '+counts.colour+'/10 photographic materials · normal '+counts.normal+'/10 · roughness '+counts.roughness+'/10 · height '+counts.displacement+'/10 · seed '+seed;}catch(e){if(token===serial)$('status').textContent='Procedural fallback · photographic assets unavailable';}
 }catch(e){$('status').textContent='Generation error: '+e.message;}finally{if(token===serial)$('generate').disabled=false;}}
$('inspect').onclick=()=>{if(!current)return;const y=terrainSample(0,0,current.seed,current.mode).height*Number($('relief').value);camera.position.set(0,y+2,0);ctl.target.set(0,y+1,-5);ctl.update();};$('overview').onclick=()=>{camera.position.set(155,120,180);ctl.target.set(0,6,0);ctl.update();};$('objects').onchange=()=>{if(props)props.visible=$('objects').checked;placeFormations();placeCoral();};$('scans').onchange=()=>{placeProps();placeFormations();};$('formations').onchange=placeFormations;$('coral').onchange=placeCoral;$('generate').onclick=generate;$('layer').onchange=paint;$('water').onchange=lighting;$('relief').onchange=updateRelief;$('quality').onchange=()=>{renderer.setPixelRatio($('quality').value==='detail'?Math.min(devicePixelRatio,1.5):1);resize();placeProps();placeFormations();placeCoral();};
function resize(){const w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
new ResizeObserver(resize).observe(cv);lighting();resize();generate();let frames=0,lastStat=performance.now();renderer.setAnimationLoop(()=>{ctl.update();renderer.render(scene,camera);frames++;const now=performance.now();if(now-lastStat>1000){$('perf').textContent=Math.round(frames*1000/(now-lastStat))+' FPS · '+renderer.info.render.triangles.toLocaleString()+' triangles · '+renderer.info.render.calls+' draws';frames=0;lastStat=now;}});
