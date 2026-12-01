// Deterministic directional deep-water spectral height field.
// Each Fourier coefficient pair represents a traveling wave; inverse FFT
// yields height and vertical velocity on the same periodic grid.
const TAU=2*Math.PI,G=9.81;
export function fft1(re,im,inverse=true){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(let len=2;len<=n;len*=2){const a=(inverse?1:-1)*TAU/len,wr=Math.cos(a),wi=Math.sin(a);for(let i=0;i<n;i+=len){let ur=1,ui=0;for(let j=0;j<len/2;j++){const p=i+j,q=p+len/2,tr=re[q]*ur-im[q]*ui,ti=re[q]*ui+im[q]*ur;re[q]=re[p]-tr;im[q]=im[p]-ti;re[p]+=tr;im[p]+=ti;const nr=ur*wr-ui*wi;ui=ur*wi+ui*wr;ur=nr;}}}
  if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}
}
export function inverse2(re,im,n,rr=new Float64Array(n),ii=new Float64Array(n)){
  for(let z=0;z<n;z++){for(let x=0;x<n;x++){rr[x]=re[z*n+x];ii[x]=im[z*n+x];}fft1(rr,ii);for(let x=0;x<n;x++){re[z*n+x]=rr[x];im[z*n+x]=ii[x];}}
  for(let x=0;x<n;x++){for(let z=0;z<n;z++){rr[z]=re[z*n+x];ii[z]=im[z*n+x];}fft1(rr,ii);for(let z=0;z<n;z++){re[z*n+x]=rr[z];im[z*n+x]=ii[z];}}
}
export function createSpectralBand({n=64,length=256,peak=42,width=0.6,heading=0.5,seed=1}={}){
  if(n<4||(n&(n-1))!==0)throw Error("FFT size must be power of two");
  const count=n*n, re=new Float64Array(count),im=new Float64Array(count),vr=new Float64Array(count),vi=new Float64Array(count),rr=new Float64Array(n),ii=new Float64Array(n),data=new Float32Array(count*4),motion=new Float32Array(count*4),derivatives=new Float32Array(count*4),modes=[];
  const extra=Array.from({length:4},()=>[new Float64Array(count),new Float64Array(count)]);
  let maxGradient=0;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  let sum=0;
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const i=z*n+x,j=((n-z)%n)*n+(n-x)%n;if(i>=j||x===n/2||z===n/2)continue;
    let kx=TAU*(x<n/2?x:x-n)/length,kz=TAU*(z<n/2?z:z-n)/length,k=Math.hypot(kx,kz);if(k===0)continue;
    const L=TAU/k, align=(kx*Math.cos(heading)+kz*Math.sin(heading))/k;
    const weight=Math.exp(-0.5*(Math.log(L/peak)/width)**2)*Math.pow(Math.abs(align),4)/Math.max(k*k,0.000001);
    const dir=align>=0?1:-1;const phase=random()*TAU;
    modes.push({i,j,omega:Math.sqrt(G*k)*dir,phase,weight,dx:kx/k,dz:kz/k});sum+=weight;
  }
  // Hs=4*sqrt(variance), variance=sum(A^2/2); coefficients are A*N^2/2.
  for(const mode of modes)mode.a=count*0.5*Math.sqrt(mode.weight/(8*sum));
  function update(t,hs){
    re.fill(0);im.fill(0);vr.fill(0);vi.fill(0);for(const [r,i] of extra){r.fill(0);i.fill(0);}
    for(const q of modes){const f=q.phase-q.omega*t,a=q.a*hs,c=a*Math.cos(f),s=a*Math.sin(f);re[q.i]=re[q.j]=c;im[q.i]=s;im[q.j]=-s;vr[q.i]=vr[q.j]=q.omega*s;vi[q.i]=-q.omega*c;vi[q.j]=q.omega*c;
      // +i*kHat times height gives -sin displacement, compressing positive crests.
      for(let axis=0;axis<2;axis++){const d=axis===0?q.dx:q.dz;const [dr,di]=extra[axis];dr[q.i]=dr[q.j]=-s*d;di[q.i]=c*d;di[q.j]=-c*d;const [ur,ui]=extra[axis+2];ur[q.i]=ur[q.j]=q.omega*c*d;ui[q.i]=q.omega*s*d;ui[q.j]=-q.omega*s*d;}
    }
    inverse2(re,im,n,rr,ii);inverse2(vr,vi,n,rr,ii);for(const [r,i] of extra)inverse2(r,i,n,rr,ii);
    const scale=n/(2*length);maxGradient=0;
    for(let z=0;z<n;z++)for(let x=0;x<n;x++){const i=z*n+x,p=i*4;data[p]=re[i];data[p+1]=vr[i];data[p+2]=(re[z*n+(x+1)%n]-re[z*n+(x+n-1)%n])*scale;data[p+3]=(re[((z+1)%n)*n+x]-re[((z+n-1)%n)*n+x])*scale;
      for(let k=0;k<4;k++)motion[p+k]=extra[k][0][i];
      const xp=z*n+(x+1)%n,xm=z*n+(x+n-1)%n,zp=((z+1)%n)*n+x,zm=((z+n-1)%n)*n+x;
      for(let axis=0;axis<2;axis++){const r=extra[axis][0];derivatives[p+axis*2]=(r[xp]-r[xm])*scale;derivatives[p+axis*2+1]=(r[zp]-r[zm])*scale;}
      // Bound bilinear displacement derivatives using forward differences, not centered estimates.
      const cell=n/length;const rx=extra[0][0],rz=extra[1][0];const dx=Math.hypot(rx[xp]-rx[i],rz[xp]-rz[i])*cell,dz=Math.hypot(rx[zp]-rx[i],rz[zp]-rz[i])*cell;maxGradient=Math.max(maxGradient,dx,dz);
    }
  }
  function sample(x,z,out,field=data){let u=x/length*n,v=z/length*n;const ix=Math.floor(u),iz=Math.floor(v);u-=ix;v-=iz;const wrap=q=>((q%n)+n)%n;const a=(wrap(iz)*n+wrap(ix))*4,b=(wrap(iz)*n+wrap(ix+1))*4,c=(wrap(iz+1)*n+wrap(ix))*4,d=(wrap(iz+1)*n+wrap(ix+1))*4;for(let k=0;k<4;k++)out[k]=(field[a+k]*(1-u)+field[b+k]*u)*(1-v)+(field[c+k]*(1-u)+field[d+k]*u)*v;return out;}
  return {n,length,data,motion,derivatives,update,sample,get maxGradient(){return maxGradient;}};
}
