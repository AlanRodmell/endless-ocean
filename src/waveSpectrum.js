// Fixed wavelengths preserve spatial phase continuity while energy migrates between modes.
export function groupAmplitudes(wavelengths,peak,width){
 const weights=wavelengths.map(L=>Math.exp(-0.5*(Math.log(L/peak)/width)**2));
 const norm=Math.sqrt(8*weights.reduce((s,w)=>s+w,0));
 return weights.map(w=>Math.sqrt(w)/norm);
}
export function periodToWavelength(period){return 9.81*period*period/(2*Math.PI);}

// Combine independent energy distributions, not amplitudes, preserving Hs.
export function mixedAmplitudes(wavelengths,peak,width,secondaryPeak,secondaryWidth,share){
 const a=groupAmplitudes(wavelengths,peak,width),b=groupAmplitudes(wavelengths,secondaryPeak,secondaryWidth);
 return a.map((v,i)=>Math.sqrt((1-share)*v*v+share*b[i]*b[i]));
}

// Dedicated local sea energy, blended by variance rather than amplitude.
export function localSeaAmplitudes(wavelengths,peak,localShare,localPeak=12){
 const a=mixedAmplitudes(wavelengths,peak,0.62,Math.min(48,peak*0.5),0.65,0.38);
 const b=groupAmplitudes(wavelengths,localPeak,0.48);
 return a.map((v,i)=>Math.sqrt((1-localShare)*v*v+localShare*b[i]*b[i]));
}

// Bound short-wave significant height to avoid storm amplification turning the
// near field into a rapidly oscillating surface. Keep total wind-sea variance.
export function splitWindEnergy(hs,share,cap=1.5){const local=Math.min(Math.max(0,cap),Math.max(0,hs)*Math.sqrt(Math.max(0,Math.min(1,share))));return [Math.sqrt(Math.max(0,hs*hs-local*local)),local];}

// Spatial sea-state diagnostics. Range is a snapshot, not a measured individual wave height.
export function surfaceStatistics(values){let min=Infinity,max=-Infinity,sum=0,sum2=0;for(const v of values){min=Math.min(min,v);max=Math.max(max,v);sum+=v;sum2+=v*v;}const n=values.length;if(!n)return {hs:0,range:0,min:0,max:0};return {hs:4*Math.sqrt(Math.max(0,sum2/n-(sum/n)**2)),range:max-min,min,max};}

export function crestShape(height,coefficient){return {height:height*(1+coefficient*height),derivative:1+2*coefficient*height};}

export function blendStormSpectrum(lengths,base,peak,width,blend){const storm=groupAmplitudes(lengths,peak,width),t=Math.max(0,Math.min(1,blend));return base.map((a,i)=>Math.sqrt((1-t)*a*a+t*storm[i]*storm[i]));}
export function stormChopBudget(waves,requested){const weights=waves.map(w=>Math.abs(w.amp)*Math.sqrt(w.L)),sum=weights.reduce((a,b)=>a+b,0)||1,budget=.78*Math.max(0,Math.min(1,requested));return waves.map((w,i)=>Math.min(Math.max(0,requested),budget*weights[i]/sum/Math.max(1e-8,w.k*Math.abs(w.amp))));}
