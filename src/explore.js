import * as THREE from 'three';
import {createOceanSystem} from './ocean.js';
import {floorHeight,discovery,zone,hash} from './deepWorld.js';
const $=id=>document.getElementById(id),canvas=$('c');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,stencil:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(65,1,.15,2500),ocean=createOceanSystem();
scene.add(ocean.mesh,ocean.dome);ocean.setQuality('low');ocean.uniforms.uBoat.value.set(1e6,1e6,0,0);
ocean.uniforms.uAmp.value=.8;ocean.uniforms.uBig.value=.6;ocean.uniforms.uCloud.value=.25;
ocean.mesh.material.side=THREE.DoubleSide;
// Retain the original displaced surface; shade its underside independently.
const mat=ocean.mesh.material;
mat.fragmentShader=mat.fragmentShader.replace('void main() {','void main() {\n if(cameraPosition.y < vWorld.y){ float d=length(cameraPosition-vWorld); vec3 c=mix(vec3(.005,.035,.055),vec3(.12,.48,.58),exp(-d*.035)); gl_FragColor=vec4(c,1.0); return; }');
const ambient=new THREE.HemisphereLight(0x9edaff,0x35464a,1.4),sun=new THREE.DirectionalLight(0xb7eaff,2);sun.position.set(40,100,30);scene.add(ambient,sun);
const fog=new THREE.FogExp2(0x103c50,.018);const lamp=new THREE.SpotLight(0xc6edff,1800,100,.65,.55,1.5);scene.add(lamp,lamp.target);
const sub=new THREE.Group();const hull=new THREE.Mesh(new THREE.SphereGeometry(1,24,16),new THREE.MeshStandardMaterial({color:0xe4aa37,roughness:.45}));hull.scale.set(1.2,.85,2.2);sub.add(hull);
const glass=new THREE.Mesh(new THREE.SphereGeometry(.7,20,12),new THREE.MeshStandardMaterial({color:0x194b65,metalness:.45,roughness:.2}));glass.position.set(0,.15,-1.65);sub.add(glass);
for(const x of [-1.15,1.15]){const pod=new THREE.Mesh(new THREE.CylinderGeometry(.28,.28,1.5,12),new THREE.MeshStandardMaterial({color:0x586b71}));pod.rotation.x=Math.PI/2;pod.position.set(x,-.15,.65);sub.add(pod);}scene.add(sub);
let saved={};try{saved=JSON.parse(localStorage.getItem('endless-deep-v1')||'{}')||{};}catch{}
const seed=Number.isInteger(saved.seed)?saved.seed:42;
const valid=n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<1e6;
const pos=new THREE.Vector3(valid(saved.x)?saved.x:0,valid(saved.y)?saved.y:2,valid(saved.z)?saved.z:0);
const found=new Set(Array.isArray(saved.found)?saved.found.filter(x=>typeof x==='string'):[]);
let yaw=valid(saved.yaw)?saved.yaw:0,pitch=-.12,lights=true,returning=false;
const terrain=new Map(),features=new Map(),size=256;
const rockMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
const featureGeo=new THREE.ConeGeometry(1,7,6),featureMat=new THREE.MeshStandardMaterial({color:0x2b797e,emissive:0x0b4848,emissiveIntensity:.7});
function stream(){const cx=Math.floor(pos.x/size),cz=Math.floor(pos.z/size);for(let i=cx-2;i<=cx+2;i++)for(let j=cz-2;j<=cz+2;j++){const key=i+':'+j;if(terrain.has(key))continue;
const geo=new THREE.PlaneGeometry(size,size,32,32).rotateX(-Math.PI/2),p=geo.attributes.position,colors=[];for(let k=0;k<p.count;k++){const x=p.getX(k)+(i+.5)*size,z=p.getZ(k)+(j+.5)*size,y=floorHeight(x,z,seed);p.setY(k,y);const c=new THREE.Color().setHSL(.52,.12,.19+.13*hash(Math.floor(x/8),Math.floor(z/8),seed));colors.push(c.r,c.g,c.b);}geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.computeVertexNormals();const mesh=new THREE.Mesh(geo,rockMat);mesh.position.set((i+.5)*size,0,(j+.5)*size);scene.add(mesh);terrain.set(key,mesh);
const f=discovery(i,j,seed);if(f){const m=new THREE.Mesh(featureGeo,featureMat);m.position.set(f.x,f.y,f.z);scene.add(m);features.set(key,{...f,mesh:m});}}
for(const [key,m] of terrain){const [i,j]=key.split(':').map(Number);if(Math.abs(i-cx)>2||Math.abs(j-cz)>2){scene.remove(m);m.geometry.dispose();terrain.delete(key);const f=features.get(key);if(f){scene.remove(f.mesh);features.delete(key);}}}}
const keys=new Set(),aliases={arrowup:'w',arrowdown:'s',arrowleft:'a',arrowright:'d'};
addEventListener('keydown',e=>{if(e.target.tagName==='BUTTON')return;const k=aliases[e.key.toLowerCase()]||e.key.toLowerCase();if('wasdqe'.includes(k)&&k.length===1){e.preventDefault();keys.add(k);returning=false;}});
addEventListener('keyup',e=>keys.delete(aliases[e.key.toLowerCase()]||e.key.toLowerCase()));addEventListener('blur',()=>keys.clear());document.addEventListener('visibilitychange',()=>keys.clear());
for(const b of document.querySelectorAll('[data-key]')){const k=b.dataset.key;b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);keys.add(k);returning=false;};for(const ev of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(ev,()=>keys.delete(k));b.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter')keys.add(k);});b.addEventListener('keyup',()=>keys.delete(k));b.addEventListener('blur',()=>keys.delete(k));}
let pointer=null;canvas.onpointerdown=e=>{if(pointer!==null)return;pointer=e.pointerId;canvas.setPointerCapture(pointer);};canvas.onpointermove=e=>{if(pointer!==e.pointerId)return;yaw-=e.movementX*.005;pitch=THREE.MathUtils.clamp(pitch-e.movementY*.005,-1.2,1.2);};for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,e=>{if(pointer===e.pointerId)pointer=null;});
$('lamp').onclick=()=>{lights=!lights;$('lamp').textContent='Lights: '+(lights?'on':'off');};
$('home').onclick=()=>{returning=true;$('status').textContent='Ascending to surface';};
$('save').onclick=()=>{try{localStorage.setItem('endless-deep-v1',JSON.stringify({seed,x:pos.x,y:pos.y,z:pos.z,yaw,found:[...found]}));$('status').textContent='Expedition saved';}catch{$('status').textContent='Save unavailable';}};
$('scan').onclick=()=>{let best=null,range=Infinity;for(const f of features.values()){const d=Math.hypot(f.x-pos.x,f.y-pos.y,f.z-pos.z);if(d<range){range=d;best=f;}}if(!best||range>650){$('status').textContent='No returns within 650 m';return;}const bearing=(Math.atan2(best.x-pos.x,-(best.z-pos.z))*180/Math.PI+360)%360;if(range<25){found.add(best.id);$('status').textContent='Discovered: '+best.type;}else $('status').textContent='Return: '+Math.round(range)+' m · bearing '+Math.round(bearing)+'° · depth '+Math.round(-best.y)+' m';};
function resize(){renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();}addEventListener('resize',resize);resize();
let last=performance.now(),clock=0;const forward=new THREE.Vector3(),right=new THREE.Vector3(),velocity=new THREE.Vector3(),desired=new THREE.Vector3(),look=new THREE.Vector3(),waterColor=new THREE.Color();
function frame(now){requestAnimationFrame(frame);const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;clock+=dt;
forward.set(Math.sin(yaw),0,-Math.cos(yaw));right.set(Math.cos(yaw),0,Math.sin(yaw));desired.set(0,0,0).addScaledVector(forward,(+keys.has('w')-+keys.has('s'))*24).addScaledVector(right,(+keys.has('d')-+keys.has('a'))*16);desired.y=returning?24:(+keys.has('q')-+keys.has('e'))*22;velocity.lerp(desired,1-Math.exp(-dt*3));pos.addScaledVector(velocity,dt);
ocean.updateWaves(dt,pos.x,pos.z);const surface=ocean.getWaveHeight(pos.x,pos.z);const bottom=floorHeight(pos.x,pos.z,seed);pos.y=Math.max(bottom+4,Math.min(surface+2,pos.y));if(returning&&pos.y>=surface+1){returning=false;velocity.y=0;$('status').textContent='Surface reached';}
stream();sub.position.copy(pos);sub.rotation.y=-yaw;camera.position.copy(pos).addScaledVector(forward,-7);camera.position.y+=2;look.copy(pos).addScaledVector(forward,9);look.y+=Math.tan(pitch)*12;camera.lookAt(look);
const depth=Math.max(0,surface-pos.y),cameraDepth=Math.max(0,ocean.getWaveHeight(camera.position.x,camera.position.z)-camera.position.y),under=cameraDepth>.1;
ocean.dome.visible=!under;scene.fog=under?fog:null;waterColor.setRGB(.012*Math.exp(-cameraDepth/180),.16*Math.exp(-cameraDepth/210)+.003,.24*Math.exp(-cameraDepth/260)+.008);scene.background=under?waterColor:null;fog.color.copy(waterColor);fog.density=.012+Math.min(.028,cameraDepth/18000);ambient.intensity=under?1.3*Math.exp(-cameraDepth/100)+.035:1.4;sun.intensity=under?2*Math.exp(-cameraDepth/65):2;lamp.visible=under&&lights;lamp.position.copy(pos).addScaledVector(forward,1.8);lamp.target.position.copy(pos).addScaledVector(forward,30);lamp.target.position.y+=Math.tan(pitch)*25;
$('readout').textContent=Math.round(depth)+' m · '+zone(depth)+' · clearance '+Math.round(pos.y-bottom)+' m · heading '+Math.round((yaw*180/Math.PI%360+360)%360)+'° · '+found.size+' discoveries';renderer.render(scene,camera);}
requestAnimationFrame(frame);
