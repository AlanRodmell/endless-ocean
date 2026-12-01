import {noise,hash} from './deepWorld.js?v=0.2.18';
export const SIZE=256;
export const landforms=['mixed','plain','shelf','canyon','boulder field','escarpment','volcanic'];
const clamp=v=>Math.max(0,Math.min(1,v));
const smooth=v=>{v=clamp(v);return v*v*(3-2*v);};
export function terrainSample(x,z,seed,mode='mixed'){
 const n=(scale,offset)=>noise(x/scale,z/scale,seed+offset);
 const u=x*.82+z*.57+18*(n(65,1)-.5),v=-x*.57+z*.82;
 const broad=n(95,3),fine=n(3,5),rough=n(12,4);
 const channel=Math.pow(clamp(1-Math.abs(2*noise(u/65,v/27,seed+13)-1)*3.5),2);
 const fault=smooth((noise(u/75,v/22,seed+21)-.43)*9);
 const pockets=Math.pow(n(17,22),4);
 const h=[
  2+2.4*broad+.25*rough+.13*fine,
  3+5*broad+7*floorTerrace(noise(u/52,v/38,seed+23))+1.1*rough,
  4+15*broad+12*(1-channel)+2*rough,
  3+4*broad+10*pockets+2.1*rough,
  3+4*broad+20*fault+2*rough,
  2+4*broad+24*Math.pow(n(48,24),5)+4*Math.pow(n(14,25),4)
 ];
 const rocks=[.06,.55,.72,.74,.82,.92];
 const region=n(180,30)*5,lo=Math.min(5,Math.floor(region)),hi=Math.min(5,lo+1),t=smooth(region-lo),k=landforms.indexOf(mode)-1;
 const height=k>=0?h[k]:h[lo]*(1-t)+h[hi]*t;
 const baseRock=k>=0?rocks[k]:rocks[lo]*(1-t)+rocks[hi]*t;
 const rock=clamp(baseRock+(rough-.5)*.65+(fine-.5)*.15-(mode==='canyon'?channel*.6:0));
 const gravel=clamp((n(26,6)-.25)*1.8)*(1-rock),sand=1-rock-gravel;
 const vegetation=clamp((n(18,7)-.47)*1.8)*rock;
 return {height,rock,gravel,sand,vegetation};
}
// Regional mineral palettes: preserve photographic luminance variation while changing substrate colour.
const palettes={
 plain:[[189,166,121],[111,103,88],[88,87,79]],
 shelf:[[172,151,110],[103,93,79],[69,82,74]],
 canyon:[[149,132,104],[100,86,72],[53,63,66]],
 'boulder field':[[164,145,114],[117,104,88],[76,82,76]],
 escarpment:[[158,137,103],[113,85,65],[67,54,48]],
 volcanic:[[103,94,81],[64,60,57],[34,38,41]]
};
export function substratePalette(x,z,seed,mode){
 const v=noise(x/180,z/180,seed+30)*5,lo=Math.min(5,Math.floor(v)),hi=Math.min(5,lo+1),t=smooth(v-lo);
 const list=landforms.slice(1);const a=palettes[mode]||palettes[list[lo]],b=palettes[mode]||palettes[list[hi]];
 return a.map((rgb,i)=>rgb.map((q,j)=>q+(b[i][j]-q)*t));
}
function floorTerrace(t){const v=t*4,k=Math.floor(v),f=v-k;return (k+smooth((f-.65)/.35))/4;}
export function atlas(seed,res=1024,originX=-128,originZ=-128,mode='mixed'){
 const canvas=()=>{const c=document.createElement('canvas');c.width=c.height=res;return c;};
 const layers={height:canvas(),geology:canvas(),vegetation:canvas(),colour:canvas()};
 const ctx=Object.fromEntries(Object.entries(layers).map(([k,c])=>[k,c.getContext('2d')]));
 const pixels=Object.fromEntries(Object.entries(ctx).map(([k,c])=>[k,c.createImageData(res,res)]));
 const field=new Float32Array(res*res*4);
 for(let j=0;j<res;j++)for(let i=0;i<res;i++){
 const x=originX+i/(res-1)*SIZE,z=originZ+j/(res-1)*SIZE,s=terrainSample(x,z,seed,mode),k=(j*res+i)*4;
 field.set([s.height,s.rock,s.gravel,s.vegetation],k);
 const h=Math.round(s.height/20*255);
 pixels.height.data.set([h,h,h,255],k);
 pixels.geology.data.set([Math.round(s.rock*255),Math.round(s.gravel*255),Math.round(s.sand*255),255],k);
 pixels.vegetation.data.set([20,Math.round(s.vegetation*255),30,255],k);
 pixels.colour.data.set([190*s.sand+128*s.gravel+78*s.rock,169*s.sand+117*s.gravel+87*s.rock,125*s.sand+100*s.gravel+81*s.rock,255],k);
 }
 for(const k in ctx)ctx[k].putImageData(pixels[k],0,0);
 const formations=planFormations(seed,originX,originZ,mode);
 const coral=planCoral(seed,originX,originZ,mode,formations);
 const objects=planObjects(seed,originX,originZ,mode).filter(o=>!formations.some(f=>Math.hypot(o.x-f.x,o.z-f.z)<f.size*.34));
 const overlay=canvas(),oc=overlay.getContext('2d');oc.drawImage(layers.colour,0,0);for(const o of objects){oc.fillStyle=o.type==='rock'?'#514c48':o.type==='kelp'?'#587c31':'#bfb197';oc.beginPath();oc.arc((o.x-originX)/SIZE*(res-1),(o.z-originZ)/SIZE*(res-1),Math.max(1,o.size/SIZE*res),0,Math.PI*2);oc.fill();}for(const f of formations){oc.save();oc.translate((f.x-originX)/SIZE*(res-1),(f.z-originZ)/SIZE*(res-1));oc.rotate(-f.angle);oc.fillStyle='#9b6745';oc.strokeStyle='#f3d5b1';oc.lineWidth=2;oc.fillRect(-f.size*.5/SIZE*res,-f.size*.24/SIZE*res,f.size/SIZE*res,f.size*.48/SIZE*res);oc.strokeRect(-f.size*.5/SIZE*res,-f.size*.24/SIZE*res,f.size/SIZE*res,f.size*.48/SIZE*res);oc.restore();}for(const p of coral){oc.fillStyle='#ce8e7c';oc.beginPath();oc.arc((p.x-originX)/SIZE*(res-1),(p.z-originZ)/SIZE*(res-1),Math.max(1,p.size/SIZE*res),0,Math.PI*2);oc.fill();}layers.objects=overlay;
 return {layers,field,res,originX,originZ,seed,objects,formations,coral,mode};
}
// Bake one map at a time to bound memory at high resolutions.
const materials=[['Ground061','Ground095A','Ground054','Ground029'],['Ground009','Ground083','Ground106'],['Ground014','Ground079S','Ground049C']];
const loadImage=url=>new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=url;});
async function loadMap(id,key){try{const img=await loadImage(new URL('../assets/terrain/ambientcg/'+id+'/'+key+'.jpg',import.meta.url).href),c=document.createElement('canvas');c.width=c.height=512;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,512,512);return ctx.getImageData(0,0,512,512).data;}catch{return null;}}
export async function bakePhotos(a,onProgress=()=>{}){
 const keys=[['diff','colour'],['nor_gl','normal'],['rough','roughness'],['disp','displacement']];
 const counts={};
 for(const [key,layer] of keys){
 const tex=await Promise.all(materials.flat().map(id=>loadMap(id,key)));
 counts[layer]=tex.filter(Boolean).length;if(!counts[layer])continue;
 const canvas=a.layers[layer]||document.createElement('canvas');canvas.width=canvas.height=a.res;a.layers[layer]=canvas;
 const ctx=canvas.getContext('2d'),out=ctx.createImageData(a.res,a.res),data=out.data;
 for(let j=0;j<a.res;j++){for(let i=0;i<a.res;i++){
 const k=(j*a.res+i)*4,r=a.field[k+1],g=a.field[k+2],s=Math.max(0,1-r-g),x=a.originX+i/(a.res-1)*SIZE,z=a.originZ+j/(a.res-1)*SIZE;
 const seed=a.seed||42,v=noise(x/29,z/29,seed+81),w=noise(x/17,z/17,seed+82);
 const chosen=[Math.min(3,Math.floor(v*4)),4+Math.min(2,Math.floor(w*3)),7+Math.min(2,Math.floor((v+w)*1.5))];
 const weights=[s,g,r],scales=[1.8,2.6,3.8];
 let R=0,G=0,B=0,total=0;
 for(let t=0;t<3;t++){const q=tex[chosen[t]]||tex.slice(t===0?0:t===1?4:7,t===0?4:t===1?7:10).find(Boolean);if(!q)continue;const ix=((Math.floor(x/scales[t]*512)%512)+512)%512,iz=((Math.floor(z/scales[t]*512)%512)+512)%512,h=(iz*512+ix)*4,f=weights[t];R+=q[h]*f;G+=q[h+1]*f;B+=q[h+2]*f;total+=f;}
 if(total>.0001){R/=total;G/=total;B/=total;}else{R=key==='nor_gl'?128:150;G=R;B=key==='nor_gl'?255:R;}
 if(key==='nor_gl'){const nx=R/127.5-1,ny=G/127.5-1,nz=B/127.5-1,l=Math.hypot(nx,ny,nz)||1;R=127.5*(1+nx/l);G=127.5*(1+ny/l);B=127.5*(1+nz/l);}
 if(key==='diff'){
 const p=substratePalette(x,z,seed,a.mode),sum=[0,0,0];
 for(let t=0;t<3;t++)for(let j=0;j<3;j++)sum[j]+=p[t][j]*weights[t];
 const lum=.2126*R+.7152*G+.0722*B,detail=.48+lum/190;
 const iron=smooth((noise(x/9,z/9,seed+311)-.61)*5)*r*.65;
 const algae=smooth((noise(x/5,z/5,seed+312)-.53)*4)*r*.72;
 const tint=[sum[0]*detail,sum[1]*detail,sum[2]*detail];
 const rust=[116,70,41],growth=[43,68,39];
 for(let j=0;j<3;j++){tint[j]=tint[j]*(1-iron)+rust[j]*detail*iron;tint[j]=tint[j]*(1-algae)+growth[j]*detail*algae;}
 R=tint[0]*.86+R*.14;G=tint[1]*.86+G*.14;B=tint[2]*.86+B*.14;
 }
 data[k]=R;data[k+1]=G;data[k+2]=B;data[k+3]=255;
 }if(j%128===0)await new Promise(requestAnimationFrame);}
 ctx.putImageData(out,0,0);onProgress(layer,counts[layer]);
 }
 return counts;
}

export function planObjects(seed,originX=-128,originZ=-128,mode='mixed'){
 const out=[],step=2;
 for(let j=0;j<SIZE/step;j++)for(let i=0;i<SIZE/step;i++){
 const gx=Math.floor(originX/step)+i,gz=Math.floor(originZ/step)+j,x=originX+(i+hash(gx,gz,seed+90))*step,z=originZ+(j+hash(gx,gz,seed+91))*step,s=terrainSample(x,z,seed,mode),v=hash(gx,gz,seed+92);
 const type=v<s.vegetation*.36?'kelp':v>.91&&s.rock>.35?'rock':v<.12&&s.gravel>.22?'pebble':null;
 if(type)out.push({x,z,type,size:type==='rock'?.45+2.4*hash(gx,gz,seed+93)**3:type==='kelp'?.6+hash(gx,gz,seed+94)*1.1:.06+hash(gx,gz,seed+95)*.23,angle:hash(gx,gz,seed+96)*Math.PI*2});
 }return out;
}

export function planFormations(seed,originX=-128,originZ=-128,mode='mixed'){
 const out=[],cell=48;
 if(mode==='plain')return out;
 const ids=mode==='canyon'||mode==='escarpment'?['rock_face_01','coastal_cliff_01','coastal_cliff_02','namaqualand_cliff_02']:mode==='shelf'?['coast_line_01','coast_line_02','coast_land_rocks_02']:['coast_rocks_02','coast_rocks_03','sand_rocks_small_01','namaqualand_cliff_01','coast_land_rocks_03','coast_land_rocks_04'];
 for(let gz=Math.floor(originZ/cell);gz<=Math.floor((originZ+SIZE)/cell);gz++)for(let gx=Math.floor(originX/cell);gx<=Math.floor((originX+SIZE)/cell);gx++){
 const x=(gx+.2+.6*hash(gx,gz,seed+181))*cell,z=(gz+.2+.6*hash(gx,gz,seed+182))*cell;
 if(x<originX+14||x>originX+SIZE-14||z<originZ+14||z>originZ+SIZE-14)continue;
 const s=terrainSample(x,z,seed,mode);if(s.rock<.38||hash(gx,gz,seed+183)>.48)continue;
 const dx=terrainSample(x+3,z,seed,mode).height-terrainSample(x-3,z,seed,mode).height,dz=terrainSample(x,z+3,seed,mode).height-terrainSample(x,z-3,seed,mode).height;
 const angle=Math.atan2(dx,dz)+Math.PI/2;
 out.push({x,z,size:12+hash(gx,gz,seed+184)*14,angle,id:ids[Math.floor(hash(gx,gz,seed+185)*ids.length)]});
 }
 return out.slice(0,12);
}

export function planCoral(seed,originX,originZ,mode,formations){
 if(!['mixed','shelf','boulder field'].includes(mode))return [];
 const out=[],ids=['acropora-cervicornis','acropora-palifera','acropora-prolifera','acropora-robusta'];
 for(let j=0;j<16;j++)for(let i=0;i<16;i++){
 const gx=Math.floor(originX/16)+i,gz=Math.floor(originZ/16)+j,x=originX+(i+hash(gx,gz,seed+201))*16,z=originZ+(j+hash(gx,gz,seed+202))*16;
 const s=terrainSample(x,z,seed,mode);if(s.rock<.4||hash(gx,gz,seed+203)>.22||formations.some(f=>Math.hypot(x-f.x,z-f.z)<f.size*.5))continue;
 const id=ids[Math.floor(hash(gx,gz,seed+204)*ids.length)];
 for(let n=0;n<3;n++){const angle=hash(gx+n*19,gz,seed+205)*6.283,r=1.8*hash(gx,gz+n*19,seed+206),px=x+Math.cos(angle)*r,pz=z+Math.sin(angle)*r;if(px<originX||px>=originX+SIZE||pz<originZ||pz>=originZ+SIZE)continue;out.push({x:px,z:pz,id,angle,size:.3+.65*hash(gx+n,gz,seed+207)});}
 }return out.slice(0,48);
}
