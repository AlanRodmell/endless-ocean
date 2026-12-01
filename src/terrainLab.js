import * as T from 'three';
import {OrbitControls} from 'https://unpkg.com/three@0.170.0/examples/jsm/controls/OrbitControls.js';
import {atlas,bakePhotos,SIZE,terrainSample} from './terrainAtlas.js';
const $=id=>document.getElementById(id),cv=$('view'),map=$('map'),ctx=map.getContext('2d');
const renderer=new T.WebGLRenderer({canvas:cv,antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;
const scene=new T.Scene(),camera=new T.PerspectiveCamera(48,1,.2,1800),ctl=new OrbitControls(camera,cv);camera.position.set(155,120,180);ctl.target.set(0,6,0);ctl.enableDamping=true;
const ambient=new T.HemisphereLight(0xc7efff,0x605648,1.9),sun=new T.DirectionalLight(0xfff1db,2.2);sun.position.set(-70,110,45);scene.add(ambient,sun);
let current=null,mesh=null,texture=null,serial=0;
function paint(){if(!current)return;const c=current.layers[$('layer').value];map.width=c.width;map.height=c.height;ctx.drawImage(c,0,0);}
function updateRelief(){if(!mesh||!current)return;const p=mesh.geometry.attributes.position,f=Number($('relief').value),n=256;for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const ix=Math.round(i/n*(current.res-1)),iz=Math.round(j/n*(current.res-1));p.setY(j*(n+1)+i,current.field[(iz*current.res+ix)*4]*f);}p.needsUpdate=true;mesh.geometry.computeVertexNormals();mesh.geometry.computeBoundingSphere();}
function lighting(){const water=$('water').checked;scene.background=new T.Color(water?0x164b60:0x91a8b1);scene.fog=water?new T.FogExp2(0x164b60,.004):null;ambient.color.setHex(water?0x9edcf3:0xffffff);sun.color.setHex(water?0xb5e5e0:0xfff2dc);}
async function generate(){const token=++serial,seed=Number($('seed').value)|0;$('generate').disabled=true;$('status').textContent='Generating shared terrain layers…';await new Promise(requestAnimationFrame);try{
 const a=atlas(seed,1024);if(token!==serial)return;current=a;
 if(mesh){scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();texture.dispose();}
 texture=new T.CanvasTexture(a.layers.colour);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
 // PlaneGeometry has V=1 on its north edge, matching CanvasTexture's default flipY.
 mesh=new T.Mesh(new T.PlaneGeometry(SIZE,SIZE,256,256).rotateX(-Math.PI/2),new T.MeshStandardMaterial({map:texture,roughness:.95}));scene.add(mesh);updateRelief();paint();
 $('status').textContent='Procedural atlas active · loading photographs…';
 try{await bakePhotos(a);if(token!==serial)return;texture.needsUpdate=true;paint();$('status').textContent='Photographic atlas active · 1024² pixels · 131,072 terrain triangles · seed '+seed;}catch(e){if(token===serial)$('status').textContent='Procedural fallback · photographic assets unavailable';}
 }catch(e){$('status').textContent='Generation error: '+e.message;}finally{if(token===serial)$('generate').disabled=false;}}
$('generate').onclick=generate;$('layer').onchange=paint;$('water').onchange=lighting;$('relief').oninput=updateRelief;
function resize(){const w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
new ResizeObserver(resize).observe(cv);lighting();resize();generate();renderer.setAnimationLoop(()=>{ctl.update();renderer.render(scene,camera);});
