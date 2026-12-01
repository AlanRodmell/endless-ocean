import {noise} from './deepWorld.js?v=0.2.18';
export const SIZE=256;
export function terrainSample(x,z,seed){
 const n=(scale,offset)=>noise(x/scale,z/scale,seed+offset);
 const warp=18*(n(65,1)-.5),u=x*.82+z*.57+warp;
 const ridge=Math.pow(.5+.5*Math.cos(u*.085),3);
 const broad=n(95,3),erosion=n(12,4),fine=n(3,5);
 const height=8*broad+9*ridge+2.5*erosion+.65*fine;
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
 return {layers,field,res,originX,originZ};
}
export async function bakePhotos(a){
 const ids=['Ground061','Ground009','Ground014'];
 const images=await Promise.all(ids.map(id=>new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=new URL('../assets/terrain/ambientcg/'+id+'/diff.jpg',import.meta.url).href;})));
 const tex=images.map(img=>{const c=document.createElement('canvas');c.width=c.height=512;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,512,512);return ctx.getImageData(0,0,512,512).data;});
 const ctx=a.layers.colour.getContext('2d'),out=ctx.createImageData(a.res,a.res);
 for(let j=0;j<a.res;j++)for(let i=0;i<a.res;i++){
 const k=(j*a.res+i)*4,r=a.field[k+1],g=a.field[k+2],s=1-r-g;
 const weights=[s,g,r];for(let channel=0;channel<3;channel++){let v=0;for(let t=0;t<3;t++){const repeat=[96,64,40][t],x=Math.floor(i/a.res*repeat*512)%512,y=Math.floor(j/a.res*repeat*512)%512;v+=tex[t][(y*512+x)*4+channel]*weights[t];}out.data[k+channel]=v;}out.data[k+3]=255;
 }
 ctx.putImageData(out,0,0);return a;
}
