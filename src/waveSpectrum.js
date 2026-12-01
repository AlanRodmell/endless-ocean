// Fixed wavelengths preserve spatial phase continuity while energy migrates between modes.
export function groupAmplitudes(wavelengths,peak,width){
 const weights=wavelengths.map(L=>Math.exp(-0.5*(Math.log(L/peak)/width)**2));
 const norm=Math.sqrt(8*weights.reduce((s,w)=>s+w,0));
 return weights.map(w=>Math.sqrt(w)/norm);
}
export function periodToWavelength(period){return 9.81*period*period/(2*Math.PI);}
