import {GLTFLoader} from 'https://unpkg.com/three@0.170.0/examples/jsm/loaders/GLTFLoader.js';
import {starfishGeometry,urchinGeometry,archGeometry,kelpBladeGeometry} from './marineAssets.js?v=0.2.12';
import * as THREE from 'three';
import {createOceanSystem} from './ocean.js';
import {floorHeight,discovery,zone,hash,habitat,habitatObjects} from './deepWorld.js?v=0.2.18';
const VERSION='0.2.20';
const $=id=>document.getElementById(id),canvas=$('c');
$('version').textContent=' / v'+VERSION;
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,stencil:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(65,1,.15,2500),ocean=createOceanSystem();
scene.add(ocean.mesh,ocean.dome);ocean.setQuality('medium');ocean.uniforms.uBoat.value.set(1e6,1e6,0,0);
ocean.uniforms.uAmp.value=.8;ocean.uniforms.uBig.value=.6;ocean.uniforms.uCloud.value=.25;
ocean.mesh.material.side=THREE.DoubleSide;
// Retain the original displaced surface; shade its underside independently.
const mat=ocean.mesh.material;
mat.fragmentShader=mat.fragmentShader.replace('void main() {',`void main() {
 if(!gl_FrontFacing){
  vec3 ray=normalize(vWorld-cameraPosition);
  vec2 p=vWorld.xz;
  vec2 ripple=grad(p*.65+vec2(uTime*.13,-uTime*.09))*.23+grad(p*2.1-vec2(uTime*.21,uTime*.12))*.08;
  vec3 n=normalize(vN+vec3(ripple.x,0.,ripple.y));
  float cosI=clamp(dot(ray,n),0.,1.);
  vec3 transmitted=refract(ray,-n,1.333);
  float windowMask=smoothstep(.645,.69,cosI);
  float fresnel=.0204+.9796*pow(1.-cosI,5.);
  vec3 sky=mix(vec3(.38,.57,.68),vec3(.10,.32,.56),clamp(transmitted.y,0.,1.));
  float cloud=fbm2(transmitted.xz/max(.18,transmitted.y)*2.5+vec2(uTime*.008));
  sky=mix(sky,vec3(.75,.82,.85),smoothstep(.48,.78,cloud)*.55);
  float glint=pow(max(0.,dot(transmitted,normalize(vec3(.35,.88,.25)))),180.);
  sky+=vec3(1.,.86,.58)*glint*2.;
  float folds=fbm2(p*.9+vec2(uTime*.16,-uTime*.12));
  vec3 reflected=mix(vec3(.008,.035,.045),vec3(.09,.29,.32),folds);float crest=smoothstep(.35,.8,vJ)*smoothstep(.45,.75,fbm2(p*3.+uTime*.2));reflected+=vec3(.22,.35,.36)*crest;
  vec3 col=mix(reflected,sky*(1.-fresnel)+reflected*fresnel,windowMask);
  col+=vec3(.05,.13,.15)*pow(clamp(vJ,0.,1.),2.);
  float d=length(cameraPosition-vWorld);
  vec3 tr=exp(-d*vec3(.19,.065,.035));
  col=col*tr+vec3(.008,.045,.065)*(1.-tr);
  gl_FragColor=vec4(col,1.);
  return;
 }`);
const ambient=new THREE.HemisphereLight(0x9edaff,0x35464a,1.4),sun=new THREE.DirectionalLight(0xb7eaff,2);sun.position.set(40,100,30);scene.add(ambient,sun);
const fog=new THREE.FogExp2(0x103c50,.018);const lamp=new THREE.SpotLight(0xc6edff,1800,100,.65,.55,1.5);scene.add(lamp,lamp.target);
// Camera-relative suit arms and torch, deliberately simple prototype geometry.
scene.add(camera);
const rig=new THREE.Group();camera.add(rig);
const suitMat=new THREE.MeshStandardMaterial({color:0x344a50,roughness:.8}),gloveMat=new THREE.MeshStandardMaterial({color:0x17252c,roughness:.9});
for(const side of [-1,1]){
 const arm=new THREE.Group();arm.position.set(side*.39,-.39,-.65);arm.rotation.set(-.55,side*.2,side*.25);
 const sleeve=new THREE.Mesh(new THREE.CapsuleGeometry(.085,.35,4,8),suitMat);sleeve.rotation.x=Math.PI/2;arm.add(sleeve);
 const hand=new THREE.Mesh(new THREE.SphereGeometry(.09,12,8),gloveMat);hand.scale.set(1,.65,1.5);hand.position.z=-.24;arm.add(hand);rig.add(arm);
 if(side===1){const torch=new THREE.Mesh(new THREE.CylinderGeometry(.065,.075,.25,12),suitMat);torch.rotation.x=Math.PI/2;torch.position.set(0,.07,-.28);arm.add(torch);}
}
const dustGeo=new THREE.BufferGeometry(),dustArray=new Float32Array(600*3);
for(let i=0;i<dustArray.length;i++)dustArray[i]=(hash(i,17,92)-.5)*44;
dustGeo.setAttribute('position',new THREE.BufferAttribute(dustArray,3));
const dust=new THREE.Points(dustGeo,new THREE.PointsMaterial({color:0xa3c6c9,size:.022,transparent:true,opacity:.22,depthWrite:false}));scene.add(dust);
let saved={};try{saved=JSON.parse(localStorage.getItem('endless-deep-v1')||'{}')||{};}catch{}
const seed=Number.isInteger(saved.seed)?saved.seed:42;
const valid=n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<1e6;
const pos=new THREE.Vector3(valid(saved.x)?saved.x:0,valid(saved.y)?saved.y:-4,valid(saved.z)?saved.z:0);
const found=new Set(Array.isArray(saved.found)?saved.found.filter(x=>typeof x==='string'):[]);
let yaw=valid(saved.yaw)?saved.yaw:0,pitch=-.12,lights=true,returning=false;
const terrain=new Map(),features=new Map(),size=256;
// Seamless procedural sediment microrelief, shared across terrain chunks.
const sedimentCanvas=document.createElement('canvas');sedimentCanvas.width=sedimentCanvas.height=1024;
const sedimentCtx=sedimentCanvas.getContext('2d'),sedimentPixels=sedimentCtx.createImageData(1024,1024);
for(let y=0;y<1024;y++)for(let x=0;x<1024;x++){const a=x/1024*Math.PI*2,b=y/1024*Math.PI*2;const phase=a*13+Math.sin(b*2)*1.1+Math.cos(a*2-b*3)*.6;const ripple=Math.pow(.5+.5*Math.sin(phase),2);const grain=hash(x,y,91)-.5;const grit=hash(Math.floor(x/3),Math.floor(y/3),92)-.5;const v=Math.max(0,Math.min(255,Math.round(105+65*ripple+32*grain+24*grit+10*Math.sin(a*3+b*4))));const i=(y*1024+x)*4;sedimentPixels.data[i]=v;sedimentPixels.data[i+1]=v;sedimentPixels.data[i+2]=v;sedimentPixels.data[i+3]=255;}
sedimentCtx.putImageData(sedimentPixels,0,0);
const sedimentTexture=new THREE.CanvasTexture(sedimentCanvas);sedimentTexture.wrapS=sedimentTexture.wrapT=THREE.RepeatWrapping;sedimentTexture.repeat.set(80,80);sedimentTexture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
const rockMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,bumpMap:sedimentTexture,bumpScale:.055});


// Approximate moving caustic illumination on the seabed, fading with depth.
const causticTime={value:0};
const textureLoader=new THREE.TextureLoader();
const terrainPhoto={sand:{value:sedimentTexture},gravel:{value:sedimentTexture},stone:{value:sedimentTexture},ready:{value:0}};
const terrainRoot=new URL('../assets/terrain/ambientcg/',import.meta.url);
function loadTerrainMap(id,key,color=false){return textureLoader.loadAsync(new URL(id+'/'+key+'.jpg',terrainRoot).href).then(t=>{t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());if(color)t.colorSpace=THREE.SRGBColorSpace;return t;});}
Promise.all([loadTerrainMap('Ground061','diff',true),loadTerrainMap('Ground009','diff',true),loadTerrainMap('Ground014','diff',true)]).then(([a,b,c])=>{terrainPhoto.sand.value=a;terrainPhoto.gravel.value=b;terrainPhoto.stone.value=c;terrainPhoto.ready.value=1;$('materialStatus').textContent='Photographic terrain: active';}).catch(e=>($('materialStatus').textContent='Photographic terrain: fallback',console.warn('Photographic terrain fallback',e)));
loadTerrainMap('Ground061','nor_gl').then(t=>{t.repeat.set(100,100);rockMat.normalMap=t;rockMat.normalScale.set(.65,.65);rockMat.bumpMap=null;rockMat.needsUpdate=true;}).catch(()=>{});
loadTerrainMap('Ground061','rough').then(t=>{t.repeat.set(100,100);rockMat.roughnessMap=t;rockMat.needsUpdate=true;}).catch(()=>{});
rockMat.onBeforeCompile=shader=>{
 shader.uniforms.deepTime=causticTime;shader.uniforms.photoSand=terrainPhoto.sand;shader.uniforms.photoGravel=terrainPhoto.gravel;shader.uniforms.photoStone=terrainPhoto.stone;shader.uniforms.photoReady=terrainPhoto.ready;
 shader.vertexShader='varying vec3 deepPosition;\n'+shader.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\n deepPosition=(modelMatrix*vec4(transformed,1.0)).xyz;');
 shader.fragmentShader='uniform float deepTime; uniform sampler2D photoSand; uniform sampler2D photoGravel; uniform sampler2D photoStone; uniform float photoReady; varying vec3 deepPosition;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
 float strata=sin(deepPosition.y*3.8+deepPosition.x*.21+deepPosition.z*.12+sin(deepPosition.x*.17)*.8); strata=.55*strata+.45*pow(abs(strata),8.);
 vec2 sp=deepPosition.xz;
 float mottling=sin(sp.x*.8+sin(sp.y*.7)*2.)*sin(sp.y*.93+deepPosition.y*.4);
 float deposits=.5+.5*sin(sp.x*.12+sin(sp.y*.19)*2.3)*cos(sp.y*.15+sin(sp.x*.21));
 float grit=fract(sin(dot(floor(sp*42.),vec2(127.1,311.7)))*43758.5453);
 float grainFade=1.-smoothstep(.012,.05,max(length(dFdx(sp)),length(dFdy(sp))));
 float flecks=(grit-.5)*grainFade;
 float sedimentMix=smoothstep(.22,.78,deposits);
 float slope=1.-abs(normalize(cross(dFdx(deepPosition),dFdy(deepPosition))).y);
 vec3 sand=mix(vec3(.23,.19,.135),vec3(.48,.39,.255),sedimentMix)*(1.+.14*mottling+.26*flecks);
 vec3 stone=mix(vec3(.12,.145,.14),vec3(.29,.31,.27),sedimentMix)*(1.+.22*strata+.12*mottling+.18*flecks);
 float organic=smoothstep(.62,.88,.5+.5*sin(sp.x*1.3+sin(sp.y*.8)*2.)*cos(sp.y*1.7));
 stone=mix(stone,vec3(.10,.14,.065)*(1.+.2*mottling),organic*.55);
 diffuseColor.rgb=mix(diffuseColor.rgb,mix(sand,stone,smoothstep(.12,.55,slope)),.72);
 if(photoReady>.5){
 vec3 ps=texture2D(photoSand,sp*.65).rgb;
 vec3 pg=texture2D(photoGravel,sp*.42).rgb;
 vec3 pr=texture2D(photoStone,sp*.32).rgb;
 vec3 photographed=mix(mix(ps,pg,sedimentMix*.75),pr,smoothstep(.12,.55,slope));
 diffuseColor.rgb=mix(diffuseColor.rgb,photographed*(.84+.16*mottling),.87);
 }
 `).replace('#include <opaque_fragment>',`float a=sin(deepPosition.x*.38+sin(deepPosition.z*.31+deepTime*.7)*2.0+deepTime*.4);float b=sin(deepPosition.z*.45+sin(deepPosition.x*.29-deepTime*.5)*2.0);float c2=sin(deepPosition.x*.72-deepPosition.z*.41+deepTime*.31+sin(deepPosition.z*.55));float caustic=(pow(max(0.0,1.0-abs(a+b)),12.0)*.65+pow(max(0.0,1.0-abs(b+c2)),15.0)*.35)*exp(min(0.0,deepPosition.y)/32.0);outgoingLight+=vec3(.15,.36,.38)*caustic;\n#include <opaque_fragment>`);
};

const featureGeo=new THREE.ConeGeometry(1,7,6),featureMat=new THREE.MeshStandardMaterial({color:0x2b797e,emissive:0x0b4848,emissiveIntensity:.7});
const habitatMeshes=new Map();
function weatheredRock(){const g=new THREE.SphereGeometry(1.6,32,20),p=g.attributes.position;for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),f=1+.18*Math.sin(x*1.7+y*1.1)*Math.cos(z*2.2)+.035*Math.sin(z*5+x*3);p.setXYZ(i,x*f,y*f*.65,z*f*1.2);}g.computeVertexNormals();return g;}
function kelpGeometry(){const p=[],idx=[];for(let blade=0;blade<7;blade++){const angle=blade*2.399,base=p.length/3;for(let j=0;j<=18;j++){const t=j/18,y=-2.5+t*(3.3+blade*.23),w=.24*Math.pow(Math.sin(Math.PI*t),.7),bend=t*t*(.55+blade*.07),cx=Math.cos(angle)*bend,cz=Math.sin(angle)*bend;for(const s of [-1,1])p.push(cx+s*w*Math.sin(angle),y,cz-s*w*Math.cos(angle)+.08*Math.sin(t*15+blade));if(j){const a=base+j*2;idx.push(a-2,a-1,a,a-1,a+1,a);}}}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;}
const habitatAssets={
 kelp:[kelpBladeGeometry(),new THREE.MeshStandardMaterial({color:0x526b28,roughness:.75,side:THREE.DoubleSide})],
 vent:[new THREE.CylinderGeometry(.65,1.3,5,7),new THREE.MeshStandardMaterial({color:0x4a3931,roughness:1})],
 glow:[new THREE.IcosahedronGeometry(.8,1),new THREE.MeshStandardMaterial({color:0x267c85,emissive:0x1bc9bf,emissiveIntensity:1.5})],
 rock:[weatheredRock(),new THREE.MeshStandardMaterial({color:0x646961,roughness:1,bumpMap:sedimentTexture,bumpScale:.12})]
};
// Bend each blade in world-space currents, with the holdfast fixed.
const kelpTime={value:0};
habitatAssets.kelp[1].onBeforeCompile=shader=>{
 shader.uniforms.kelpTime=kelpTime;
 shader.vertexShader='uniform float kelpTime;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
 float h=clamp((position.y+2.5)/5.,0.,1.);
 vec3 anchor=vec3(0.);
 #ifdef USE_INSTANCING
 anchor=instanceMatrix[3].xyz;
 #endif
 float phase=kelpTime*.65+anchor.x*.12+anchor.z*.09;
 transformed.x+=h*h*(.38*sin(phase)+.12*sin(phase*2.3+position.y));
 transformed.z+=h*h*.25*cos(phase*.8+position.y*.3);
 `);
};
const gravelGeo=new THREE.SphereGeometry(1,10,7),gravelMat=new THREE.MeshStandardMaterial({color:0x77776b,roughness:.95});
// Dense localized sediment detail; deterministic and batched by material.
const shellGeo=new THREE.SphereGeometry(1,16,10,0,Math.PI*2,0,Math.PI*.53);
{const p=shellGeo.attributes.position;for(let k=0;k<p.count;k++){const x=p.getX(k),z=p.getZ(k),a=Math.atan2(z,x),f=1+.08*Math.cos(a*15);p.setXYZ(k,x*f,p.getY(k)*.38,z*f);}shellGeo.computeVertexNormals();}
const shellMat=new THREE.MeshStandardMaterial({color:0xc1ad8c,roughness:.78,side:THREE.DoubleSide});
const shadowCanvas=document.createElement('canvas');shadowCanvas.width=shadowCanvas.height=64;
{const ctx=shadowCanvas.getContext('2d'),g=ctx.createRadialGradient(32,32,1,32,32,32);g.addColorStop(0,'rgba(15,22,17,0.62)');g.addColorStop(.5,'rgba(15,22,17,0.28)');g.addColorStop(1,'rgba(15,22,17,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);}
const shadowMap=new THREE.CanvasTexture(shadowCanvas),shadowGeo=new THREE.PlaneGeometry(2,2).rotateX(-Math.PI/2),shadowMat=new THREE.MeshBasicMaterial({map:shadowMap,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,side:THREE.DoubleSide});
function addGravel(group,i,j){
 if(i< -1||i>0||j< -1||j>0)return;
 const items=[],shells=[],obj=new THREE.Object3D(),color=new THREE.Color();
 for(let k=0;k<1800;k++){const x=(i+hash(i*223+k,j,seed+70))*size,z=(j+hash(i,j*223+k,seed+71))*size;if(Math.hypot(x,z)>110)continue;
 const patch=.5+.5*Math.sin(x*.37+Math.cos(z*.21)*2)*Math.cos(z*.29);if(hash(k,i+j,seed+74)>patch)continue;
 const s=.045+.48*Math.pow(hash(k,i+j,seed+72),3),y=floorHeight(x,z,seed);items.push({x,y,z,s,k});if(k%5===0)shells.push({x:x+.25,z:z+.15,y:floorHeight(x+.25,z+.15,seed),s:.07+.12*hash(k,j,seed+75),k});}
 // Close inspection area has a dense mixed deposit rather than widely spaced props.
 for(let k=0;k<650;k++){const x=(hash(k,7,seed+76)-.5)*36,z=(hash(k,8,seed+77)-.5)*36;if(Math.floor(x/size)!==i||Math.floor(z/size)!==j)continue;const s=.035+.23*Math.pow(hash(k,9,seed+78),2);items.push({x,z,y:floorHeight(x,z,seed),s,k});if(k%4===0)shells.push({x,z:z+.18,y:floorHeight(x,z+.18,seed),s:.06+.12*hash(k,10,seed+79),k});}
 for(const [list,geo,mat,isShell] of [[items,gravelGeo,gravelMat,false],[shells,shellGeo,shellMat,true]]){if(!list.length)continue;const mesh=new THREE.InstancedMesh(geo,mat,list.length);list.forEach(({x,y,z,s,k},n)=>{obj.position.set(x,y+s*(isShell?.03:.22),z);obj.scale.set(s,isShell?s:s*.6,s*.8);obj.rotation.set(isShell?0:k*.37,k*2.399,isShell?0:k*.19);obj.updateMatrix();mesh.setMatrixAt(n,obj.matrix);color.setHSL(isShell?.09:.08,isShell?.15:.12,.38+.32*hash(k,j,seed+73));mesh.setColorAt(n,color);});group.add(mesh);}
 const large=items.filter(o=>o.s>.18);if(large.length){const mesh=new THREE.InstancedMesh(shadowGeo,shadowMat,large.length);large.forEach(({x,y,z,s},k)=>{obj.position.set(x,y+.04,z);obj.rotation.set(0,0,0);obj.scale.set(s*1.7,1,s*1.4);obj.updateMatrix();mesh.setMatrixAt(k,obj.matrix);});group.add(mesh);}
}
function grassGeometry(){const p=[],idx=[];for(let b=0;b<9;b++){const a=b*2.399,base=p.length/3;for(let j=0;j<=8;j++){const t=j/8,w=.045*(1-t),r=.3*t*t;for(const s of [-1,1])p.push(Math.cos(a)*r+s*w*Math.sin(a),t*(.35+.06*b),Math.sin(a)*r-s*w*Math.cos(a));if(j){const k=base+j*2;idx.push(k-2,k-1,k,k-1,k+1,k);}}}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;}
// World-space rock microstructure, independent of stretched mesh UVs.
const detailRock=habitatAssets.rock[1];
detailRock.onBeforeCompile=s=>{
 s.vertexShader='varying vec3 reefP;\n'+s.vertexShader.replace('#include <worldpos_vertex>',`#include <worldpos_vertex>
 vec4 rp=vec4(transformed,1.);
 #ifdef USE_INSTANCING
 rp=instanceMatrix*rp;
 #endif
 reefP=(modelMatrix*rp).xyz;`);
 s.fragmentShader=`varying vec3 reefP;
 float rh(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
 float rn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(rh(i),rh(i+vec3(1,0,0)),f.x),mix(rh(i+vec3(0,1,0)),rh(i+vec3(1,1,0)),f.x),f.y),mix(mix(rh(i+vec3(0,0,1)),rh(i+vec3(1,0,1)),f.x),mix(rh(i+vec3(0,1,1)),rh(i+vec3(1,1,1)),f.x),f.y),f.z);}
 `+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
 float coarse=rn(reefP*1.8),fine=rn(reefP*32.),grain=rn(reefP*85.);
 float seam=1.-smoothstep(.015,.07,abs(sin(reefP.y*5.+reefP.x*.9+coarse*2.)));
 float algae=smoothstep(.52,.72,rn(reefP*3.5)+.15*fine);
 diffuseColor.rgb*=.65+.45*coarse+.22*fine+.12*grain-.24*seam;
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.09,.15,.055)*( .7+.5*fine),algae*.8);
 `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
 float relief=rn(reefP*24.)*.035+rn(reefP*7.)*.08;
 normal=normalize(normal-dFdx(relief)*normalize(dFdx(vViewPosition))-dFdy(relief)*normalize(dFdy(vViewPosition)));
 `);
};
function anemoneGeometry(){const g=new THREE.BufferGeometry(),p=[],idx=[];for(let b=0;b<22;b++){const a=b*2.399,base=p.length/3;for(let j=0;j<=8;j++){const t=j/8,r=.08+.23*t,y=.08+.25*Math.sin(t*2.1),w=.025*(1-.85*t);for(let k=0;k<5;k++){const q=k*6.283/5;p.push(Math.cos(a)*(r+w*Math.cos(q)),y+w*Math.sin(q),Math.sin(a)*(r+w*Math.cos(q)));}if(j)for(let k=0;k<5;k++){const x=base+j*5+k,z=base+j*5+(k+1)%5;idx.push(x-5,z-5,x,z-5,z,x);}}}g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;}
const reefAssets=[
 [grassGeometry(),new THREE.MeshStandardMaterial({color:0x526c36,side:THREE.DoubleSide,roughness:.9})],
 [new THREE.SphereGeometry(.35,24,16),new THREE.MeshStandardMaterial({color:0xa77945,roughness:.94})],
 [anemoneGeometry(),new THREE.MeshStandardMaterial({color:0xa46c61,roughness:.8})],
 [habitatAssets.rock[0],habitatAssets.rock[1]],
 [starfishGeometry(),new THREE.MeshStandardMaterial({color:0xb66a38,roughness:.9,side:THREE.DoubleSide})],
 [urchinGeometry(),new THREE.MeshStandardMaterial({color:0x493044,roughness:.85})]
];
const archGeo=archGeometry();
function addArches(group,i,j){
 if(Math.abs(i)>1||Math.abs(j)>1)return;
 const sites=[[-19,-28],[35,-42],[-42,24],[55,36]],items=sites.filter(([x,z])=>Math.floor(x/size)===i&&Math.floor(z/size)===j);
 if(!items.length)return;
 const mesh=new THREE.InstancedMesh(archGeo,detailRock,items.length),obj=new THREE.Object3D();
 items.forEach(([x,z],k)=>{const y=floorHeight(x,z,seed),a=hash(i+k,j,seed+108)*Math.PI*2;obj.position.set(x,y-.45,z);obj.rotation.y=a;obj.scale.setScalar(1.3+hash(i,j+k,seed+109)*.8);obj.updateMatrix();mesh.setMatrixAt(k,obj.matrix);});group.add(mesh);
}
// Bedrock outcrops: partially buried, elongated and aligned with local strata.
function addOutcrops(group,i,j){
 if(i< -1||i>0||j< -1||j>0)return;
 const items=[],obj=new THREE.Object3D(),col=new THREE.Color();
 for(let k=0;k<90;k++){const x=(hash(k,31,seed+111)-.5)*96,z=(hash(k,32,seed+112)-.5)*96;
 if(Math.floor(x/size)!==i||Math.floor(z/size)!==j)continue;
 const slope=Math.hypot(floorHeight(x+1,z,seed)-floorHeight(x-1,z,seed),floorHeight(x,z+1,seed)-floorHeight(x,z-1,seed))*.5;
 if(slope<.3&&hash(k,33,seed+113)<.65)continue;
 const s=.35+2.1*hash(k,34,seed+114)**2;items.push({x,z,s,k});}
 if(!items.length)return;
 const mesh=new THREE.InstancedMesh(habitatAssets.rock[0],detailRock,items.length);
 const shadows=new THREE.InstancedMesh(shadowGeo,shadowMat,items.length);
 items.forEach(({x,z,s,k},n)=>{const y=floorHeight(x,z,seed);obj.position.set(x,y-.18*s,z);obj.rotation.set(.12*Math.sin(k),.5+.4*hash(k,35,seed+115),.12*Math.cos(k));obj.scale.set(s*1.55,s*.65,s*.75);obj.updateMatrix();mesh.setMatrixAt(n,obj.matrix);col.setHSL(.11,.1,.55+.35*hash(k,36,seed+116));mesh.setColorAt(n,col);obj.position.set(x,y+.06,z);obj.rotation.set(0,0,0);obj.scale.set(s*2.1,1,s*1.1);obj.updateMatrix();shadows.setMatrixAt(n,obj.matrix);});group.add(mesh,shadows);
}
function populateReef(group,i,j){
 if(Math.abs(i)>1||Math.abs(j)>1)return;
 const buckets=[[],[],[],[],[],[]],obj=new THREE.Object3D(),color=new THREE.Color();
 for(let k=0;k<28;k++){const cx=(i+hash(i*97+k,j,seed+90))*size,cz=(j+hash(i,j*97+k,seed+91))*size;if(Math.hypot(cx,cz)>145)continue;
 const type=Math.floor(hash(k+i*29,j,seed+92)*6),count=type===0?36:type===3?8:14;
 for(let n=0;n<count;n++){const a=hash(k*41+n,i,seed+93)*6.283,r=6*Math.sqrt(hash(k*41+n,j,seed+94)),x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r,y=floorHeight(x,z,seed);if(y< -65)continue;buckets[type].push({x,y,z,s:.5+hash(k*41+n,i+j,seed+95)*1.3,a});}}
 buckets.forEach((items,type)=>{if(!items.length)return;const [g,m]=reefAssets[type],mesh=new THREE.InstancedMesh(g,m,items.length);items.forEach((o,k)=>{obj.position.set(o.x,o.y+(type===1?.12*o.s:type===2?.08*o.s:0),o.z);obj.scale.set(o.s,o.s*(type===1?.65:1),o.s);obj.rotation.set(0,o.a,0);obj.updateMatrix();mesh.setMatrixAt(k,obj.matrix);color.setScalar(.65+.35*hash(k,i+j,seed+96));mesh.setColorAt(k,color);});group.add(mesh);});
}
const importedPlants=[];
const plantSwayTime={value:0};
const gltfLoader=new GLTFLoader();
const vegetationRoot=new URL('../assets/vegetation/',import.meta.url);
function refreshHabitats(){for(const [key,g] of habitatMeshes){scene.remove(g);for(const m of g.children)if(m.isInstancedMesh)m.dispose();const [i,j]=key.split(':').map(Number);populateHabitat(key,i,j);}}
function loadPlant(file){return gltfLoader.loadAsync(new URL(file,vegetationRoot).href).then(({scene:root})=>{
 root.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(root),center=box.getCenter(new THREE.Vector3()),height=box.max.y-box.min.y;if(!Number.isFinite(height)||height<.001)throw Error('Empty plant '+file);
 const parts=[];root.traverse(m=>{if(!m.isMesh||m.isSkinnedMesh)return;const geo=m.geometry.clone();geo.applyMatrix4(m.matrixWorld);geo.translate(-center.x,-box.min.y,-center.z);geo.scale(1/height,1/height,1/height);const mat=Array.isArray(m.material)?m.material.map(x=>x.clone()):m.material.clone();for(const material of (Array.isArray(mat)?mat:[mat])){
 material.side=THREE.DoubleSide;
 material.onBeforeCompile=shader=>{
 shader.uniforms.plantSwayTime=plantSwayTime;
 shader.vertexShader='uniform float plantSwayTime;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
 float h=clamp(position.y,0.,1.);
 vec3 anchor=vec3(0.);
 #ifdef USE_INSTANCING
 anchor=instanceMatrix[3].xyz;
 #endif
 float phase=plantSwayTime*.85+anchor.x*.17+anchor.z*.13;
 transformed.x+=h*h*(.085*sin(phase)+.025*sin(phase*2.1+position.y*6.));
 transformed.z+=h*h*.065*cos(phase*.77+position.y*4.);
 `);
 };
 }parts.push({geo,mat});});if(!parts.length)throw Error('No plant meshes '+file);return parts;
 });}
Promise.allSettled(['giant-kelp-lod1.glb','kelp-frond-cluster.glb','kelp-clump.glb'].map(loadPlant)).then(results=>{for(const x of results)if(x.status==='fulfilled')importedPlants.push(x.value);if(importedPlants.length)refreshHabitats();$('assetStatus').textContent='Kelp models: '+importedPlants.length+'/3';});
function addImportedPlants(group,items){const obj=new THREE.Object3D();for(let k=0;k<importedPlants.length;k++){const plants=items.filter((_,n)=>n%importedPlants.length===k);if(!plants.length)continue;for(const {geo,mat} of importedPlants[k]){const mesh=new THREE.InstancedMesh(geo,mat,plants.length);plants.forEach((o,n)=>{obj.position.set(o.x,o.y-.08,o.z);obj.scale.setScalar(o.scale*(k===0?5:2.5));obj.rotation.set(0,n*2.399,0);obj.updateMatrix();mesh.setMatrixAt(n,obj.matrix);});group.add(mesh);}}}
function populateHabitat(key,i,j){
 const objects=habitatObjects(i,j,seed),group=new THREE.Group();
 for(const type of Object.keys(habitatAssets)){const items=objects.filter(o=>o.type===type);if(!items.length)continue;if(type==='kelp'&&importedPlants.length){addImportedPlants(group,items);continue;}const [geo,mat]=habitatAssets[type],mesh=new THREE.InstancedMesh(geo,mat,items.length),obj=new THREE.Object3D();
 items.forEach((o,k)=>{obj.position.set(o.x,o.y+(type==='kelp'||type==='vent'?2.5*o.scale:.5),o.z);obj.scale.setScalar(o.scale);obj.rotation.set(0,k*2.4,type==='kelp'?.12:0);obj.updateMatrix();mesh.setMatrixAt(k,obj.matrix);});group.add(mesh);}
 addGravel(group,i,j);populateReef(group,i,j);addArches(group,i,j);addOutcrops(group,i,j);scene.add(group);habitatMeshes.set(key,group);
}

function stream(){const cx=Math.floor(pos.x/size),cz=Math.floor(pos.z/size);for(let i=cx-2;i<=cx+2;i++)for(let j=cz-2;j<=cz+2;j++){const key=i+':'+j;if(terrain.has(key))continue;
const geo=new THREE.PlaneGeometry(size,size,Math.abs(i)<2&&Math.abs(j)<2?192:64,Math.abs(i)<2&&Math.abs(j)<2?192:64).rotateX(-Math.PI/2),p=geo.attributes.position,colors=[];for(let k=0;k<p.count;k++){const x=p.getX(k)+(i+.5)*size,z=p.getZ(k)+(j+.5)*size,y=floorHeight(x,z,seed);p.setY(k,y);const slope=Math.hypot(floorHeight(x+4,z,seed)-floorHeight(x-4,z,seed),floorHeight(x,z+4,seed)-floorHeight(x,z-4,seed))/8;const grain=hash(Math.floor(x/8),Math.floor(z/8),seed);const c=new THREE.Color().setHSL(.10+.07*Math.min(1,slope),.12+.10*grain,.20+.12*grain-.07*Math.min(1,slope));colors.push(c.r,c.g,c.b);}geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.computeVertexNormals();const normals=geo.attributes.normal;for(let k=0;k<p.count;k++){const x=p.getX(k)+(i+.5)*size,z=p.getZ(k)+(j+.5)*size;const dx=(floorHeight(x+2,z,seed)-floorHeight(x-2,z,seed))/4,dz=(floorHeight(x,z+2,seed)-floorHeight(x,z-2,seed))/4,n=Math.hypot(dx,1,dz);normals.setXYZ(k,-dx/n,1/n,-dz/n);}normals.needsUpdate=true;const mesh=new THREE.Mesh(geo,rockMat);mesh.position.set((i+.5)*size,0,(j+.5)*size);scene.add(mesh);terrain.set(key,mesh);populateHabitat(key,i,j);
const f=discovery(i,j,seed);if(f){const m=new THREE.Mesh(featureGeo,featureMat);m.position.set(f.x,f.y,f.z);scene.add(m);features.set(key,{...f,mesh:m});}}
for(const [key,m] of terrain){const [i,j]=key.split(':').map(Number);if(Math.abs(i-cx)>2||Math.abs(j-cz)>2){scene.remove(m);m.geometry.dispose();terrain.delete(key);const hg=habitatMeshes.get(key);if(hg){scene.remove(hg);for(const m of hg.children)if(m.isInstancedMesh)m.dispose();habitatMeshes.delete(key);}const f=features.get(key);if(f){scene.remove(f.mesh);features.delete(key);}}}}
const keys=new Set(),aliases={arrowup:'w',arrowdown:'s',arrowleft:'a',arrowright:'d'};
addEventListener('keydown',e=>{if(e.target.tagName==='BUTTON')return;const k=aliases[e.key.toLowerCase()]||e.key.toLowerCase();if('wasdqe'.includes(k)&&k.length===1){e.preventDefault();keys.add(k);returning=false;}});
addEventListener('keyup',e=>keys.delete(aliases[e.key.toLowerCase()]||e.key.toLowerCase()));addEventListener('blur',()=>keys.clear());document.addEventListener('visibilitychange',()=>keys.clear());
for(const b of document.querySelectorAll('[data-key]')){const k=b.dataset.key;b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);keys.add(k);returning=false;};for(const ev of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(ev,()=>keys.delete(k));b.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter')keys.add(k);});b.addEventListener('keyup',()=>keys.delete(k));b.addEventListener('blur',()=>keys.delete(k));}
let pointer=null;canvas.onpointerdown=e=>{if(pointer)return;pointer={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);};canvas.onpointermove=e=>{if(pointer?.id!==e.pointerId)return;yaw+=(e.clientX-pointer.x)*.005;pitch=THREE.MathUtils.clamp(pitch-(e.clientY-pointer.y)*.005,-1.45,1.45);pointer.x=e.clientX;pointer.y=e.clientY;};for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,e=>{if(pointer?.id===e.pointerId)pointer=null;});
$('lamp').onclick=()=>{lights=!lights;$('lamp').textContent='Lights: '+(lights?'on':'off');};
const reefButton=document.createElement('button');reefButton.textContent='Return to reef';$('actions').prepend(reefButton);reefButton.onclick=()=>{pos.set(0,-4,0);velocity.set(0,0,0);yaw=0;pitch=-.32;returning=false;$('status').textContent='Starter reef';};const inspectButton=document.createElement('button');inspectButton.textContent='Inspect seabed';reefButton.after(inspectButton);inspectButton.onclick=()=>{pos.set(0,floorHeight(0,0,seed)+2.5,0);velocity.set(0,0,0);yaw=0;pitch=-.65;returning=false;$('status').textContent='Seabed inspection';};
$('home').onclick=()=>{returning=true;$('status').textContent='Ascending to surface';};
$('save').onclick=()=>{try{localStorage.setItem('endless-deep-v1',JSON.stringify({seed,x:pos.x,y:pos.y,z:pos.z,yaw,found:[...found]}));$('status').textContent='Expedition saved';}catch{$('status').textContent='Save unavailable';}};
$('scan').onclick=()=>{let best=null,range=Infinity;for(const f of features.values()){const d=Math.hypot(f.x-pos.x,f.y-pos.y,f.z-pos.z);if(d<range){range=d;best=f;}}if(!best||range>650){$('status').textContent='No returns within 650 m';return;}const bearing=(Math.atan2(best.x-pos.x,-(best.z-pos.z))*180/Math.PI+360)%360;if(range<25){found.add(best.id);$('status').textContent='Discovered: '+best.type;}else $('status').textContent='Return: '+Math.round(range)+' m · bearing '+Math.round(bearing)+'° · depth '+Math.round(-best.y)+' m';};

// Lightweight ambient life and regulator bubbles; pooled geometry.
// Tapered fusiform body with forked tail and dorsal fin in a single mesh.
function fishGeometry(){
 const p=[],idx=[],rings=12,sides=10;
 for(let i=0;i<=rings;i++){const t=i/rings,z=(t-.5)*2.5,r=Math.max(.025,Math.pow(Math.sin(Math.PI*t),.85)*(1-.55*t));for(let j=0;j<sides;j++){const a=j/sides*Math.PI*2;p.push(Math.cos(a)*r*.52,Math.sin(a)*r,z);}}
 for(let i=0;i<rings;i++)for(let j=0;j<sides;j++){const a=i*sides+j,b=i*sides+(j+1)%sides;idx.push(a,b,a+sides,b,b+sides,a+sides);}
 function fin(a,b,c){const n=p.length/3;p.push(...a,...b,...c);idx.push(n,n+1,n+2,n+2,n+1,n);}
 fin([0,0,1.05],[0,.75,1.95],[0,0,1.62]);fin([0,0,1.05],[0,0,1.62],[0,-.75,1.95]);fin([0,.35,-.45],[0,.85,.2],[0,.25,.65]);
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
const fishGeo=fishGeometry(),fishMat=new THREE.MeshStandardMaterial({color:0x739da8,roughness:.55});
const fish=new THREE.InstancedMesh(fishGeo,fishMat,72);fish.frustumCulled=false;scene.add(fish);
const bubble=new THREE.InstancedMesh(new THREE.SphereGeometry(1,8,6),new THREE.MeshBasicMaterial({color:0xb9e8ef,transparent:true,opacity:.35,depthWrite:false}),48);bubble.frustumCulled=false;scene.add(bubble);
const dummy=new THREE.Object3D(),bubbleState=Array.from({length:48},()=>({age:99,x:0,y:0,z:0}));let bubbleClock=0,bubbleIndex=0;
let audioCtx=null,breathGain=null,breathFilter=null,seaGain=null;
function enableBreath(){if(audioCtx)return audioCtx.resume();const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;audioCtx=new AC();const buffer=audioCtx.createBuffer(1,audioCtx.sampleRate*2,audioCtx.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;const source=audioCtx.createBufferSource();source.buffer=buffer;source.loop=true;breathFilter=audioCtx.createBiquadFilter();breathFilter.type='bandpass';breathFilter.frequency.value=550;breathGain=audioCtx.createGain();breathGain.gain.value=0;source.connect(breathFilter).connect(breathGain).connect(audioCtx.destination);const seaFilter=audioCtx.createBiquadFilter();seaFilter.type='lowpass';seaFilter.frequency.value=180;seaGain=audioCtx.createGain();seaGain.gain.value=0;source.connect(seaFilter).connect(seaGain).connect(audioCtx.destination);source.start();return audioCtx.resume();}
let soundEnabled=false;const soundButton=document.createElement('button');soundButton.textContent='Sound: off';document.getElementById('actions').prepend(soundButton);soundButton.onclick=async()=>{soundEnabled=!soundEnabled;try{if(soundEnabled){await enableBreath();if(!audioCtx||audioCtx.state!=='running')throw Error('Audio unavailable');}soundButton.textContent='Sound: '+(soundEnabled?'on':'off');}catch(e){soundEnabled=false;soundButton.textContent='Sound: retry';$('status').textContent=e.message;}};
const testButton=document.createElement('button');testButton.textContent='Test audio';soundButton.after(testButton);
testButton.onclick=async()=>{try{await enableBreath();if(!audioCtx||audioCtx.state!=='running')throw Error('Audio context not running');const tone=audioCtx.createOscillator(),g=audioCtx.createGain(),t=audioCtx.currentTime;tone.frequency.value=440;g.gain.setValueAtTime(.15,t);g.gain.exponentialRampToValueAtTime(.001,t+.6);tone.connect(g).connect(audioCtx.destination);tone.start(t);tone.stop(t+.65);soundEnabled=true;soundButton.textContent='Sound: on';$('status').textContent='Audio test · '+audioCtx.state;}catch(e){$('status').textContent='Audio error: '+e.message;}};
function atmosphere(dt,t,under,depth){
 fish.visible=under&&depth<900;bubble.visible=under;
 if(breathGain){const phase=(Math.sin(t*1.5)+1)*.5;breathGain.gain.setTargetAtTime(under&&soundEnabled&&!document.hidden ? .32*(.15+.85*phase) : 0,audioCtx.currentTime,.15);breathFilter.frequency.setTargetAtTime(350+phase*650,audioCtx.currentTime,.2);}
 if(seaGain)seaGain.gain.setTargetAtTime(soundEnabled&&!document.hidden?(under ? .12 : .30):0,audioCtx.currentTime,.2);
 if(!under){for(const b of bubbleState)b.age=99;return;}
 bubbleClock+=dt;if(bubbleClock>.11&&Math.sin(t*1.5)>0){bubbleClock=0;const b=bubbleState[bubbleIndex++%48];b.age=0;b.x=pos.x+forward.x*.35;b.y=pos.y-.25;b.z=pos.z+forward.z*.35;}
 for(let i=0;i<48;i++){const b=bubbleState[i];b.age+=dt;b.y+=dt*.65;dummy.position.set(b.x+Math.sin(b.age*3+i)*.07,b.y,b.z);dummy.rotation.set(0,0,0);dummy.scale.setScalar(b.age<5?.025+b.age*.012:0);dummy.updateMatrix();bubble.setMatrixAt(i,dummy.matrix);}bubble.instanceMatrix.needsUpdate=true;
 if(fish.visible){const cx=Math.floor(pos.x/100),cz=Math.floor(pos.z/100);for(let i=0;i<72;i++){const group=Math.floor(i/12),a=t*.22+group*1.7+i*.13,x=(cx+.5)*100+Math.cos(a)*22+Math.sin(i*7)*4,z=(cz+.5)*100+Math.sin(a)*22+Math.cos(i*9)*4,y=Math.max(floorHeight(x,z,seed)+3,-25-group*65+Math.sin(a+i)*3);dummy.position.set(x,y,z);dummy.rotation.set(0,Math.PI/2-a+Math.sin(t*8+i)*.09,0);dummy.scale.set(.32,.32,.32);dummy.updateMatrix();fish.setMatrixAt(i,dummy.matrix);}fish.instanceMatrix.needsUpdate=true;}
}


// Gentle spatially varying currents and a surface research platform.
const vessel=new THREE.Group(),deckMat=new THREE.MeshStandardMaterial({color:0xb4b8b5}),hullMat=new THREE.MeshStandardMaterial({color:0x263f50});
function block(w,h,d,x,y,z,m){const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);mesh.position.set(x,y,z);vessel.add(mesh);}
block(7,2,16,0,0,0,hullMat);block(7,.25,16,0,1.1,0,deckMat);block(5,2.5,5,0,2.5,-3,deckMat);block(4.8,.65,.15,0,3,-5.55,new THREE.MeshStandardMaterial({color:0x17445a}));block(2,.2,3,4,0.4,4,deckMat);scene.add(vessel);
const current=new THREE.Vector3();
const wrist=new THREE.Group();rig.add(wrist);wrist.position.set(-.39,-.32,-.82);wrist.rotation.x=-.25;
const wristCanvas=document.createElement('canvas');wristCanvas.width=256;wristCanvas.height=128;const wc=wristCanvas.getContext('2d'),wt=new THREE.CanvasTexture(wristCanvas);
const display=new THREE.Mesh(new THREE.PlaneGeometry(.17,.085),new THREE.MeshBasicMaterial({map:wt}));wrist.add(display);
let instrumentTime=0;
function instruments(dt,depth){instrumentTime+=dt;if(instrumentTime<.2)return;instrumentTime=0;wc.fillStyle='#09252c';wc.fillRect(0,0,256,128);wc.fillStyle='#8fffe0';wc.font='bold 44px monospace';wc.fillText(Math.round(depth)+' m',12,53);wc.font='24px monospace';wc.fillText(Math.round((yaw*180/Math.PI%360+360)%360)+'°  '+zone(depth),12,94);wt.needsUpdate=true;}


// Approximate single-scattering volume, additive and depth-tested.
const beamMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,uniforms:{strength:{value:.16}},vertexShader:`varying vec3 local;void main(){local=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`varying vec3 local;uniform float strength;void main(){float t=clamp((local.y+9.)/18.,0.,1.);float a=strength*pow(t,1.5)*(1.-smoothstep(.75,1.,t));gl_FragColor=vec4(.22,.55,.66,a);}`});
const beam=new THREE.Mesh(new THREE.ConeGeometry(9,18,40,1,true),beamMaterial);scene.add(beam);
const beamAxis=new THREE.Vector3(0,-1,0);

function resize(){renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();}addEventListener('resize',resize);resize();
let last=performance.now(),clock=0;const forward=new THREE.Vector3(),right=new THREE.Vector3(),velocity=new THREE.Vector3(),desired=new THREE.Vector3(),look=new THREE.Vector3(),waterColor=new THREE.Color();
function frame(now){requestAnimationFrame(frame);const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;clock+=dt;
forward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));right.set(Math.cos(yaw),0,Math.sin(yaw));desired.set(0,0,0).addScaledVector(forward,(+keys.has('w')-+keys.has('s'))*6).addScaledVector(right,(+keys.has('d')-+keys.has('a'))*4);desired.y+=returning?12:(+keys.has('q')-+keys.has('e'))*5;velocity.lerp(desired,1-Math.exp(-dt*1.8));pos.addScaledVector(velocity,dt);if(pos.y<-.5){current.set(Math.sin(pos.z*.006+clock*.025)*.35,0,Math.cos(pos.x*.005-clock*.02)*.3);pos.addScaledVector(current,dt);}
ocean.updateWaves(dt,pos.x,pos.z);const surface=ocean.getWaveHeight(pos.x,pos.z);const bottom=floorHeight(pos.x,pos.z,seed);pos.y=Math.max(bottom+1.5,Math.min(surface+.45,pos.y));if(returning&&pos.y>=surface+.35){returning=false;velocity.y=0;$('status').textContent='Surface reached';}
vessel.position.set(12,ocean.getWaveHeight(12,0),0);stream();camera.position.copy(pos);camera.position.y+=Math.sin(clock*1.5)*.025;look.copy(camera.position).add(forward);camera.lookAt(look);rig.position.y=Math.sin(clock*2.4)*.018;rig.rotation.z=Math.sin(clock*1.2)*.018;dust.position.set(Math.floor(pos.x/12)*12,Math.floor(pos.y/12)*12,Math.floor(pos.z/12)*12);
const depth=Math.max(0,surface-pos.y),cameraDepth=Math.max(0,ocean.getWaveHeight(camera.position.x,camera.position.z)-camera.position.y),under=cameraDepth>.1;
ocean.dome.visible=!under;scene.fog=under?fog:null;waterColor.setRGB(.012*Math.exp(-cameraDepth/18),.115*Math.exp(-cameraDepth/65)+.001,.19*Math.exp(-cameraDepth/110)+.003);scene.background=under?waterColor:null;fog.color.copy(waterColor);fog.density=.018+Math.min(.032,cameraDepth/12000);ambient.intensity=under?1.3*Math.exp(-cameraDepth/100)+.035:1.4;sun.intensity=under?2*Math.exp(-cameraDepth/65):2;rig.visible=under;dust.visible=under;lamp.visible=under&&lights;lamp.position.copy(pos).addScaledVector(right,.35).addScaledVector(forward,.35);lamp.target.position.copy(pos).addScaledVector(forward,30);
beam.visible=under&&lights;beam.position.copy(lamp.position).addScaledVector(forward,9);beam.quaternion.setFromUnitVectors(beamAxis,forward);beamMaterial.uniforms.strength.value=.10+Math.min(.09,cameraDepth*.0003);kelpTime.value=clock;plantSwayTime.value=clock;causticTime.value=clock;atmosphere(dt,clock,under,depth);instruments(dt,depth);
$('readout').textContent=Math.round(depth)+' m · '+zone(depth)+' · clearance '+Math.round(pos.y-bottom)+' m · heading '+Math.round((yaw*180/Math.PI%360+360)%360)+'° · '+found.size+' discoveries · '+habitat(pos.x,pos.z,seed);renderer.render(scene,camera);}
requestAnimationFrame(frame);
