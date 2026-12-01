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
// JONSWAP angular-frequency shape; absolute energy is normalized per band.
export function jonswapWeight(k,peak,gamma=3.3){
  const w=Math.sqrt(G*k),wp=Math.sqrt(G*TAU/peak),sigma=w<=wp?0.07:0.09,r=w/wp;
  const enhancement=Math.exp(-0.5*((r-1)/sigma)**2);
  return Math.pow(r,-5)*Math.exp(-1.25*Math.pow(r,-4))*Math.pow(gamma,enhancement)*w/(2*k*k);
}
export function createSpectralBand({n=64,length=256,peak=42,width=0.6,heading=0.5,seed=1,spectrum="jonswap",minL=0,maxL=Infinity,gamma=3.3}={}){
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
    if(L<minL||L>maxL)continue;
    const weight=(spectrum==="jonswap"?jonswapWeight(k,peak,gamma):Math.exp(-0.5*(Math.log(L/peak)/width)**2)/Math.max(k*k,0.000001))*Math.pow(Math.abs(align),4);
    const dir=align>=0?1:-1;const phase=random()*TAU;
    modes.push({i,j,omega:Math.sqrt(G*k)*dir,phase,weight,k,directionWeight:Math.pow(Math.abs(align),4),dx:kx/k,dz:kz/k});sum+=weight;
  }
  // Hs=4*sqrt(variance), variance=sum(A^2/2); coefficients are A*N^2/2.
  if(!(sum>0))throw Error('Empty spectral band');
  for(const mode of modes)mode.a=count*0.5*Math.sqrt(mode.weight/(8*sum));
  let currentPeak=peak;
  function setPeak(next){
    if(spectrum!=="jonswap"||Math.abs(next-currentPeak)<0.5)return;
    currentPeak=next;let total=0;
    for(const q of modes){q.weight=jonswapWeight(q.k,next,gamma)*q.directionWeight;total+=q.weight;}
    if(total>0)for(const q of modes)q.a=count*0.5*Math.sqrt(q.weight/(8*total));
  }
  function update(t,hs){
    re.fill(0);im.fill(0);vr.fill(0);vi.fill(0);for(const [r,i] of extra){r.fill(0);i.fill(0);}
    for(const q of modes){const f=q.phase-q.omega*t,a=q.a*hs,c=a*Math.cos(f),s=a*Math.sin(f);re[q.i]=re[q.j]=c;im[q.i]=s;im[q.j]=-s;vr[q.i]=vr[q.j]=q.omega*s;vi[q.i]=-q.omega*c;vi[q.j]=q.omega*c;
      // +i*kHat times height gives -sin displacement, compressing positive crests.
      for(let axis=0;axis<2;axis++){const d=axis===0?q.dx:q.dz;const [dr,di]=extra[axis];dr[q.i]=dr[q.j]=-s*d;di[q.i]=c*d;di[q.j]=-c*d;const [ur,ui]=extra[axis+2];ur[q.i]=ur[q.j]=q.omega*c*d;ui[q.i]=q.omega*s*d;ui[q.j]=-q.omega*s*d;}
    }
    // Pack two Hermitian spectra into one complex transform: real and imaginary
    // output channels are independent real spatial fields.
    function packed(r1,i1,r2,i2){
      for(let k=0;k<count;k++){const a=r1[k],b=i1[k],c=r2[k],d=i2[k];r1[k]=a-d;i1[k]=b+c;}
      inverse2(r1,i1,n,rr,ii);r2.set(i1);
    }
    packed(re,im,vr,vi);packed(extra[0][0],extra[0][1],extra[1][0],extra[1][1]);packed(extra[2][0],extra[2][1],extra[3][0],extra[3][1]);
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
  return {n,length,data,motion,derivatives,update,sample,setPeak,get maxGradient(){return maxGradient;}};
}
