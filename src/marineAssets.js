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
