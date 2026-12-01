// Deep-water directional Gerstner experiment. Amplitude is half wave height.
export const G=9.81,TAU=2*Math.PI;
export function waveProperties(wavelength){const k=TAU/wavelength,omega=Math.sqrt(G*k);return {k,omega,period:TAU/omega,speed:omega/k,groupSpeed:omega/(2*k)};}
export function makeLabWaves({mode="single",length=60,amplitude=3,steepness=.65,direction=0}={}){
 const patterns={single:[[1,1,0,0]],pair:[[1,1,0,0],[.72,.65,.4,1.2]],swell:[[1,1,0,0],[.87,.65,.06,1.7],[1.23,.48,-.09,3.2],[.72,.32,.12,4.7]],wind:[[1,1,0,0],[.7,.65,.25,1.2],[.45,.4,-.4,2.6],[1.3,.5,.16,3.8],[.3,.2,.6,5]],combined:[[1,1,0,0],[1.3,.55,.08,2],[.42,.5,.75,1],[.3,.35,.95,3],[.2,.2,.5,5]],storm:[[1,1,0,0],[1.2,.8,.08,1.4],[.82,.65,-.13,3.1],[.5,.55,.55,2.2],[.33,.35,.7,4.2],[.22,.2,.9,5.2]]};
 const rows=patterns[mode]||patterns.single;
 const modes=rows.map(([l,a,d,phase])=>{const L=length*l,amp=amplitude*a,props=waveProperties(L),angle=direction+d;return {L,amp,...props,dx:Math.cos(angle),dz:Math.sin(angle),phase};});
 // Allocate a conservative total compression budget, biased toward longer waves.
 const weights=modes.map(w=>w.amp*Math.sqrt(w.L));const total=weights.reduce((a,b)=>a+b,0)||1;
 const budget=Math.min(.85,Math.max(0,steepness));
 for(let i=0;i<modes.length;i++){const w=modes[i];w.S=Math.min(w.k*w.amp,budget*weights[i]/total);w.Q=w.amp>0?w.S/(w.k*w.amp):0;}
 return modes;
}
export function particleDisplacement(waves,x,z,time,depth=0){let dx=0,y=0,dz=0,vx=0,vy=0,vz=0;for(const w of waves){const f=w.k*(w.dx*x+w.dz*z)-w.omega*time-w.phase,decay=Math.exp(-w.k*Math.max(0,depth)),a=w.amp*decay,s=Math.sin(f),c=Math.cos(f);dx+=w.dx*w.Q*a*c;y+=a*s;dz+=w.dz*w.Q*a*c;vx+=w.dx*w.Q*a*w.omega*s;vy-=a*w.omega*c;vz+=w.dz*w.Q*a*w.omega*s;}return {dx,y,dz,vx,vy,vz};}
