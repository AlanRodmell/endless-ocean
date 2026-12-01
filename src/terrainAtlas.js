import {noise,hash} from './deepWorld.js?v=0.2.18';
export const SIZE=256;
export function terrainSample(x,z,seed){
 const n=(scale,offset)=>noise(x/scale,z/scale,seed+offset);
 const warp=18*(n(65,1)-.5),u=x*.82+z*.57+warp;
 const ridge=Math.pow(.5+.5*Math.cos(u*.085),3);
 const broad=n(95,3),erosion=n(12,4),fine=n(3,5);
 const channel=Math.pow(Math.max(0,1-Math.abs(2*n(37,13)-1)*2.5),3); const height=8*broad+9*ridge+2.5*erosion+.65*fine+1.2*n(6,14)-3.2*channel;
 const rock=Math.max(0,Math.min(1,(ridge*.65+erosion*.55-.42)*2.8));
 const gravel=Math.max(0,Math.min(1,(n(26,6)-.25)*1.8))*(1-rock);
 const sand=1-rock-gravel;
 const vegetation=Math.max(0,(n(18,7)-.47)*1.8)*rock;
 return {height,rock,gravel,sand,vegetation};
}
export function atlas(seed,res=1024,originX=-128,originZ=-128){
 const canvas=()=>{const c=document.createElement('canvas');c.width=c.height=res;return c;};
 const layers={height:canvas(),geology:canvas(),vegetation:canvas(),colour:canvas()};
 const ctx=Object.fromEntries(Object.entries(layers).map(([k,c])=>[k,c.getContext('2d')]));
 const pixels=Object.fromEntries(Object.entries(ctx).map(([k,c])=>[k,c.createImageData(res,res)]));
 const field=new Float32Array(res*res*4);
 for(let j=0;j<res;j++)for(let i=0;i<res;i++){
 const x=originX+i/(res-1)*SIZE,z=originZ+j/(res-1)*SIZE,s=terrainSample(x,z,seed),k=(j*res+i)*4;
 field.set([s.height,s.rock,s.gravel,s.vegetation],k);
 const h=Math.round(s.height/20*255);
 pixels.height.data.set([h,h,h,255],k);
 pixels.geology.data.set([Math.round(s.rock*255),Math.round(s.gravel*255),Math.round(s.sand*255),255],k);
 pixels.vegetation.data.set([20,Math.round(s.vegetation*255),30,255],k);
 pixels.colour.data.set([190*s.sand+128*s.gravel+78*s.rock,169*s.sand+117*s.gravel+87*s.rock,125*s.sand+100*s.gravel+81*s.rock,255],k);
 }
 for(const k in ctx)ctx[k].putImageData(pixels[k],0,0);
 const objects=planObjects(seed,originX,originZ);
 const overlay=canvas(),oc=overlay.getContext('2d');oc.drawImage(layers.colour,0,0);for(const o of objects){oc.fillStyle=o.type==='rock'?'#514c48':o.type==='kelp'?'#587c31':'#bfb197';oc.beginPath();oc.arc((o.x-originX)/SIZE*(res-1),(o.z-originZ)/SIZE*(res-1),Math.max(1,o.size/SIZE*res),0,Math.PI*2);oc.fill();}layers.objects=overlay;
 return {layers,field,res,originX,originZ,seed,objects};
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
 data[k]=R;data[k+1]=G;data[k+2]=B;data[k+3]=255;
 }if(j%128===0)await new Promise(requestAnimationFrame);}
 ctx.putImageData(out,0,0);onProgress(layer,counts[layer]);
 }
 return counts;
}

export function planObjects(seed,originX=-128,originZ=-128){
 const out=[],step=2;
 for(let j=0;j<SIZE/step;j++)for(let i=0;i<SIZE/step;i++){
 const gx=Math.floor(originX/step)+i,gz=Math.floor(originZ/step)+j,x=originX+(i+hash(gx,gz,seed+90))*step,z=originZ+(j+hash(gx,gz,seed+91))*step,s=terrainSample(x,z,seed),v=hash(gx,gz,seed+92);
 const type=v<s.vegetation*.36?'kelp':v>.91&&s.rock>.35?'rock':v<.12&&s.gravel>.22?'pebble':null;
 if(type)out.push({x,z,type,size:type==='rock'?.45+2.4*hash(gx,gz,seed+93)**3:type==='kelp'?.6+hash(gx,gz,seed+94)*1.1:.06+hash(gx,gz,seed+95)*.23,angle:hash(gx,gz,seed+96)*Math.PI*2});
 }return out;
}
