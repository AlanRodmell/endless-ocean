import * as T from 'three';
// Adapted from the supplied underwater asset kit. Shared, instancing-friendly geometry.
export function starfishGeometry(){
 const p=[0,.11,0],idx=[],rings=8,segments=80;
 for(let j=1;j<=rings;j++)for(let i=0;i<segments;i++){const a=i/segments*Math.PI*2,r=(.29+.23*Math.pow(.5+.5*Math.cos(a*5),2))*j/rings;p.push(Math.cos(a)*r,.035+.075*Math.sqrt(1-(j/rings)**2)+.008*Math.sin(a*25)*Math.sin(j*2),Math.sin(a)*r);}
 for(let i=0;i<segments;i++)idx.push(0,1+(i+1)%segments,1+i);
 for(let j=1;j<rings;j++)for(let i=0;i<segments;i++){const a=1+(j-1)*segments+i,b=1+(j-1)*segments+(i+1)%segments;idx.push(a,b,a+segments,b,b+segments,a+segments);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
export function urchinGeometry(){
 const p=[],n=[],idx=[];const core=new T.SphereGeometry(.19,20,12);core.translate(0,.23,0);
 function append(g){const offset=p.length/3,a=g.attributes.position,b=g.attributes.normal;for(let i=0;i<a.count;i++){p.push(a.getX(i),a.getY(i),a.getZ(i));n.push(b.getX(i),b.getY(i),b.getZ(i));}if(g.index)for(let i=0;i<g.index.count;i++)idx.push(offset+g.index.getX(i));else for(let i=0;i<a.count;i++)idx.push(offset+i);g.dispose();}
 append(core);const up=new T.Vector3(0,1,0);
 for(let i=0;i<92;i++){const y=.96-1.7*i/91,a=i*2.399963,r=Math.sqrt(1-y*y),v=new T.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);const l=.12+.11*(.5+.5*Math.sin(i*7));const g=new T.ConeGeometry(.009,l,5);g.translate(0,.17+l/2,0);g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,v));g.translate(0,.23,0);append(g);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('normal',new T.Float32BufferAttribute(n,3));g.setIndex(idx);return g;
}

export function archGeometry(){
 const p=[],idx=[],rings=48,sides=24;
 for(let j=0;j<=rings;j++){const t=j/rings*Math.PI,x=2.4*Math.cos(t),y=2.8*Math.sin(t)-.35,z=.28*Math.sin(t*3);for(let k=0;k<=sides;k++){const a=k/sides*2*Math.PI,r=(.64+.22*Math.sin(t*4+.8))*(1+.12*Math.sin(a*3+t*5)+.06*Math.cos(a*7-t*9));p.push(x+Math.cos(t)*Math.cos(a)*r,y+Math.sin(t)*Math.cos(a)*r,z+Math.sin(a)*r);if(j&&k){const i=j*(sides+1)+k;idx.push(i-sides-2,i-1,i,i-sides-2,i,i-sides-1);}}}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
export function kelpBladeGeometry(){
 const p=[],idx=[];
 for(let b=0;b<9;b++){const a=b*2.39996,base=p.length/3,h=2.8+.22*b;for(let j=0;j<=30;j++){const t=j/30,w=.23*Math.pow(Math.sin(Math.PI*t),.7)*(1+.17*Math.sin(t*32+b)),r=.7*t*t;for(let k=0;k<=4;k++){const u=k/2-1;p.push(Math.cos(a)*r+Math.sin(a)*w*u,-2.5+h*t,Math.sin(a)*r-Math.cos(a)*w*u+.07*u*u*Math.sin(t*22+b));if(j&&k){const i=base+j*5+k;idx.push(i-6,i-5,i,i-6,i,i-1);}}}}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;
}

export function oarweedGeometry(seed=1){
 const p=[],uv=[],colors=[],idx=[];
 const rnd=i=>{const a=Math.sin(i*127.1+seed*311.7)*43758.5453;return a-Math.floor(a);};
 for(let b=0;b<12;b++){
 const a=b*2.39996+seed*.6,h=2.1+rnd(b)*2.1,base=p.length/3,rows=44,cols=10;
 for(let j=0;j<=rows;j++){const t=j/rows,blade=Math.max(0,(t-.22)/.78),width=t<.22?.025:.31*Math.pow(Math.sin(Math.PI*blade),.8)*(1+.19*Math.sin(t*44+b)+.07*Math.sin(t*91+b)),r=.12*t+(1.05+rnd(b+50)*.8)*t*t;
 for(let k=0;k<=cols;k++){const u=k/cols*2-1,edge=Math.pow(Math.abs(u),2),wave=.085*edge*Math.sin(t*35+b+u*3)+.035*Math.sin(t*15+b),x=Math.cos(a)*r+Math.sin(a)*width*u,z=Math.sin(a)*r-Math.cos(a)*width*u;
 p.push(x,-2.5+h*t-.5*t*t*t+wave*Math.min(1,t*8),z);uv.push(k/cols,t);
 const vein=Math.exp(-u*u*80),tone=.82+.1*Math.sin(t*23+b)+.14*vein-.12*edge;colors.push(tone*(.93+.12*rnd(b+10)),tone,tone*.83);
 if(j&&k){const q=base+j*(cols+1)+k;idx.push(q-cols-2,q-cols-1,q,q-cols-2,q,q-1);}
 }}
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
