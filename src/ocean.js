import * as THREE from "three";
import {createSpectralBand} from "./spectral.js?v=0.16.0";
import {groupAmplitudes,surfaceStatistics,blendStormSpectrum,stormChopBudget} from "./waveSpectrum.js?v=0.16.0";
import {makeLabWaves} from "./waveLab.js?v=0.16.0";
import {createOceanField} from "./oceanField.js?v=0.16.0";
import {createOceanGpu} from "./oceanGpu.js?v=0.16.0";
import {buildSeaSet,CASCADE_LENGTHS,REPEAT_PERIOD,slopeVarianceTable} from "./oceanSpectrum.js?v=0.16.0";
import {createInteractionFoam} from "./interactionFoam.js?v=0.16.0";
import {foamCascadeParams,positiveMod,FOAM_DECAY_ACTIVE,FOAM_DECAY_RESIDUAL,FOAM_RESIDUAL_RATE,FOAM_WIND_DRIFT} from "./foamMath.js?v=0.16.0";
const INTERACT_SIZE = 256, INTERACT_EXTENT = 128;
import {createRogueEvent,rogueAccumulate,nextRogueDelay,ROGUE_COMPONENTS} from "./rogueWave.js?v=0.16.0";

// Freak-wave group evaluated in both ocean shaders (mirrors rogueWave.js).
const ROGUE_GLSL = `
uniform vec4 uRogueComp[${ROGUE_COMPONENTS}]; // (kx, kz, omega, amplitude)
uniform vec4 uRogueA; // (focus x, focus z, tau, active)
uniform vec4 uRogueB; // (dir x, dir z, group speed, 1/sigmaTime^2)
uniform vec2 uRogueC; // (1/sigmaAlong^2, 1/sigmaAcross^2)
void rogueAdd(vec2 x0, inout vec3 disp, inout vec4 der, inout float dxz, inout float crest) {
  if (uRogueA.w < 0.5) return;
  vec2 e = x0 - uRogueA.xy;
  float tau = uRogueA.z;
  float du = dot(e, uRogueB.xy) - uRogueB.z * tau, dv = -e.x * uRogueB.y + e.y * uRogueB.x;
  float W = exp(-0.5 * (du * du * uRogueC.x + dv * dv * uRogueC.y + tau * tau * uRogueB.w));
  if (W < 1e-4) return;
  float dx = 0.0, dz = 0.0, sc = 0.0, sxs = 0.0, szs = 0.0, dxx = 0.0, dzz = 0.0, dxzS = 0.0;
  for (int j = 0; j < ${ROGUE_COMPONENTS}; j++) {
    vec4 c = uRogueComp[j];
    float k = max(length(c.xy), 1e-6);
    vec2 u = c.xy / k;
    float ph = dot(c.xy, e) - c.z * tau;
    float cs = cos(ph) * c.w, sn = sin(ph) * c.w;
    dx -= u.x * sn; dz -= u.y * sn; sc += cs;
    sxs -= c.x * sn; szs -= c.y * sn;
    dxx -= c.x * u.x * cs; dzz -= c.y * u.y * cs; dxzS -= c.x * u.y * cs;
  }
  vec2 Wg = W * vec2(-uRogueC.x * du * uRogueB.x + uRogueC.y * dv * uRogueB.y, -uRogueC.x * du * uRogueB.y - uRogueC.y * dv * uRogueB.x);
  disp += vec3(W * dx, W * sc, W * dz);
  der += vec4(W * sxs + Wg.x * sc, W * szs + Wg.y * sc, W * dxx, W * dzz);
  dxz += W * dxzS;
  crest = max(crest, W * sc);
}`;

const FFT_SEED = 7;
const FFT_SIZE = 256;
const SEA_BLEND_SECONDS = 1.2;
// Camera-distance fade per cascade (visual only; avoids distant aliasing).
const CASCADE_FADE = [[1e6, 2e6], [2500, 5000], [900, 1800], [220, 520]];


// ---- Shared Gerstner wave spectrum ----
export const WIND_ANGLE = 0.5;
// Directional, discrete deep-water spectrum: local wind sea and independent swell.
const WIND_WAVES = 18;
const WAVELENGTHS = [5,7,9,12,15,19,24,30,38,48,61,76,95,120,150,44,67,105,120,155,190,235,290,360];
const DIR_OFFSETS = [-1.1,0.85,-0.65,0.45,-0.3,0.15,0,-0.42,0.55,-0.16,0.28,-0.8,0.7,-0.25,0.35,1.15,-1.2,0.95,0.9,0.72,0.55,0.85,1.1,0.6];
const TWO_PI = Math.PI * 2;
const GRAVITY = 9.81;
export const WAVE_COUNT = WAVELENGTHS.length;
// Discrete energy weights inspired by a peaked deep-water spectrum, normalized
// so each group has Hs = 4 sqrt(sum(a^2/2)). Not an FFT or full JONSWAP model.
const WIND_LENGTHS=WAVELENGTHS.slice(0,WIND_WAVES),SWELL_LENGTHS=WAVELENGTHS.slice(WIND_WAVES);
const BASE_AMPLITUDES=[...groupAmplitudes(WIND_LENGTHS,42,0.75),...groupAmplitudes(SWELL_LENGTHS,210,0.42)];

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// Common GLSL sky + lighting + fog functions shared by Ocean & Sky Dome
export const SKY_GLSL = `
uniform float uTime, uCloud, uFogK, uRain, uFlash;
uniform vec3 uSun, uMoon;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float dayFactor() {
  return smoothstep(-0.08, 0.3, uSun.y);
}

vec3 sunCol() {
  return mix(vec3(1.0, 0.5, 0.22), vec3(1.0, 0.95, 0.86), smoothstep(0.0, 0.4, uSun.y))
    * smoothstep(-0.03, 0.08, uSun.y)
    * 3.2
    * (1.0 - 0.85 * smoothstep(0.4, 1.0, uCloud))
    * (1.0 - 0.8 * uFogK);
}

vec3 moonCol() {
  return vec3(0.45, 0.55, 0.85)
    * 0.5
    * smoothstep(0.0, 0.15, uMoon.y)
    * (1.0 - smoothstep(-0.03, 0.08, uSun.y))
    * (1.0 - 0.7 * smoothstep(0.4, 1.0, uCloud));
}

float clouds(vec3 rd) {
  vec2 uv = rd.xz / (abs(rd.y) + 0.15) * 0.6 + vec2(uTime * 0.006, uTime * 0.002);
  float broad=noise(uv*0.45+12.0);
  float f = noise(uv) * 0.48 + noise(uv * 2.3 + 3.0) * 0.28 + noise(uv * 5.1 + 8.0) * 0.15+noise(uv*10.0-4.0)*0.09;
  float lo = 0.8 - 0.55 * uCloud - (broad-0.5)*0.16;
  return smoothstep(lo, lo + 0.25, f) * smoothstep(0.0, 0.085, rd.y);
}

vec3 skyColor(vec3 rd) {
  rd = normalize(rd);
  float dy = dayFactor();
  float warm = 1.0 - smoothstep(0.0, 0.4, uSun.y);
  vec3 zen = mix(vec3(0.003, 0.006, 0.02), mix(vec3(0.04, 0.14, 0.42), vec3(0.05, 0.1, 0.3), warm), dy);
  vec3 hor = mix(vec3(0.01, 0.015, 0.03), mix(vec3(0.42, 0.58, 0.78), vec3(0.9, 0.45, 0.25), warm), dy);

  float sg = max(dot(rd, normalize(uSun)), 0.0);
  vec3 col = mix(hor, zen, pow(max(rd.y, 0.0), 0.5));
  col += sunCol() * (pow(sg, 6.0) * 0.04 + pow(sg, 64.0) * 0.12);
#ifndef SKY_NO_SUN_DISK
  col += sunCol() * smoothstep(0.9996, 0.9998, sg) * 2.0;
#endif

  vec3 cc = mix(vec3(0.8), vec3(1.0, 0.6, 0.45), warm) * (0.03 + 0.97 * dy);
  float ov = smoothstep(0.5, 1.0, uCloud);
  cc *= (1.0 - 0.5 * ov) * (1.0 - 0.55 * uRain);

  vec3 md = normalize(uMoon);
  float mg = max(dot(rd, md), 0.0);
  float night = (1.0 - dy) * (1.0 - smoothstep(0.3, 0.8, uCloud));
  col += vec3(0.5, 0.6, 0.9) * night * (smoothstep(0.9993, 0.9996, mg) * 1.2 + pow(mg, 60.0) * 0.03) * step(0.0, rd.y + 0.05);

  vec2 sp = floor(rd.xz / (rd.y + 0.25) * 55.0);
  col += vec3(0.8, 0.85, 1.0) * step(0.9965, hash(sp)) * (0.5 + 0.5 * sin(uTime * 3.0 + hash(sp + 9.0) * 30.0)) * night * 0.6 * smoothstep(0.0, 0.1, rd.y);

  col = mix(col, vec3(0.35, 0.38, 0.42) * (0.04 + 0.96 * dy) * (1.0 - 0.4 * uRain), ov * 0.8);
  float cloud=clouds(rd);
  float shadow=clouds(normalize(rd+normalize(uSun)*0.045));
  float cloudLayer=clouds(normalize(rd+vec3(.045,.035,-.025)));
  shadow=mix(shadow,cloudLayer,.25);
  float silver=clamp((cloud-shadow)*3.0,0.0,1.0);
  vec3 cloudShade=cc*mix(0.29,1.0,clamp(1.0-shadow*0.78+silver*0.6,0.0,1.0));
  cloudShade+=sunCol()*silver*0.24;
  col = mix(col,cloudShade,cloud*0.94);
  float rainCurtain=smoothstep(0.48,0.75,noise(rd.xz*4.0+vec2(uTime*0.002,0.0)))*uRain*(1.0-smoothstep(0.02,0.24,rd.y))*smoothstep(-0.03,0.025,rd.y);
  col=mix(col,vec3(0.17,0.20,0.24)*(0.08+0.92*dy),rainCurtain*0.65);

  vec3 fc = vec3(0.55, 0.6, 0.65) * (0.06 + 0.94 * dy) * (1.0 - 0.4 * uRain);
  return mix(col, fc, uFogK * (1.0 - smoothstep(0.0, 0.6, rd.y) * (1.0 - 0.45 * uFogK))) + vec3(0.52,0.65,0.95)*uFlash*(0.25+0.75*cloud);
}

float fogFactor(float dist) {
  return 1.0 - exp(-pow(dist / max(28.0, 260.0 - 210.0 * uFogK), 1.55));
}
`;

export function createOceanSystem() {
  // Base wave definitions: [dirX, dirZ, k, baseAmp]
  const uW = WAVELENGTHS.map((L, i) => {
    const a = WIND_ANGLE + DIR_OFFSETS[i];
    return new THREE.Vector4(
      Math.cos(a),
      Math.sin(a),
      TWO_PI / L,
      BASE_AMPLITUDES[i],
    );
  });

  // Precomputed wave constants & per-frame wrapped phases for infinite runtime precision
  const waves = WAVELENGTHS.map((L, i) => {
    const k = TWO_PI / L;
    const omega = Math.sqrt(GRAVITY * k);
    return {
      L,
      k,
      omega,
      baseAmp: uW[i].w,
      baseDx: uW[i].x,
      baseDz: uW[i].y,
      dx: uW[i].x,
      dz: uW[i].y,
      amp: 0,
      phase: ((i * 2.399963229728653 + 0.7) % TWO_PI),
      isBig: i >= WIND_WAVES,
    };
  });

  // Wrapped phases passed to GPU (vec4/float array)
  const uPhase = new Float32Array(WAVE_COUNT),uLabQ=new Float32Array(WAVE_COUNT),uStormQ=new Float32Array(WAVE_COUNT);
  let stormMix=0,lastStormMix=-1,stormChop=1;
  function setStormMix(value,chop){stormMix=Math.max(0,Math.min(1,value));stormChop=chop;}
  // Physical sea state: peak wavelengths (m) of wind sea and swell drive the
  // legacy spectrum shape instead of the storm blend.
  let legacyPeaks=null;const appliedPeaks=[1,1];
  function setLegacyPeaks(windL,swellL){legacyPeaks=windL>0&&swellL>0?[windL,swellL]:null;if(!legacyPeaks){appliedPeaks[0]=appliedPeaks[1]=1;lastStormMix=-1;}}

  // ---- FFT ocean: GPU cascades for rendering + matching CPU field for physics ----
  let requestedMode="legacy",effectiveMode="legacy",field=null,gpu=null,fftTime=0,glRenderer=null;
  let interact=null,foamStats=null;const foamQueue=[],splats=[];
  const seaSync={worker:null,pending:null,target:null,building:false,sinceBuild:1,blend:1,nextId:1,error:null};
  function applyMode(){
    const next=requestedMode==="fft"&&gpu&&!labModes?"fft":"legacy";
    if(next===effectiveMode)return;
    effectiveMode=next;
    if(next==="fft")waterMat.defines.OCEAN_FFT="";else delete waterMat.defines.OCEAN_FFT;
    waterMat.needsUpdate=true;
  }
  function setMode(mode){requestedMode=mode==="fft"?"fft":"legacy";applyMode();return effectiveMode;}
  function seaDiffers(a,b){
    if(!b)return true;
    const rel=(x,y,floor)=>Math.abs(x-y)>Math.max(floor,0.01*Math.max(Math.abs(x),Math.abs(y)));
    const ang=(x,y)=>Math.abs(Math.atan2(Math.sin(x-y),Math.cos(x-y)))>0.01;
    return rel(a.u10,b.u10,0.05)||rel(a.fetchKm,b.fetchKm,1)||rel(a.swellHs,b.swellHs,0.02)||rel(a.swellTp,b.swellTp,0.05)||ang(a.windDir,b.windDir)||ang(a.swellDir,b.swellDir);
  }
  function applySlopeTable(spec){const s=slopeVarianceTable(spec);uniforms.uSlopeVar.value.set(s.table);uniforms.uSlopeK.value.set(s.k0,s.stepsPerLn,s.kMax);uniforms.uCapVar.value=s.capVar;}
  // Roughness-prefiltered sky from the PMREM environment (CubeUV layout).
  function setEnvironment(texture){
    uniforms.uEnvMap.value=texture||null;
    const h=texture?.image?.height;if(!h)return;
    const maxMip=Math.log2(h)-2,texelHeight=1/h,texelWidth=1/(3*Math.max(Math.pow(2,maxMip),7*16));
    const d=waterMat.defines;
    if(d.CUBEUV_TEXEL_HEIGHT!==texelHeight||d.CUBEUV_TEXEL_WIDTH!==texelWidth){Object.assign(d,{ENVMAP_TYPE_CUBE_UV:"",CUBEUV_TEXEL_WIDTH:texelWidth,CUBEUV_TEXEL_HEIGHT:texelHeight,CUBEUV_MAX_MIP:maxMip+".0"});waterMat.needsUpdate=true;}
  }
  function onSeaBuilt(data){
    seaSync.building=false;
    if(data.error){seaSync.error=data.error;return;}
    field.blendTo(data.set.cpu,data.set.spec);gpu.blendTo(data.set.gpu);seaSync.blend=0;applySlopeTable(data.set.spec);foamStats=data.set.gpu.map(g=>({slopeVariance:g.slopeVariance,firstMoment:g.firstMoment}));
  }
  function requestSeaBuild(sea){
    seaSync.building=true;seaSync.sinceBuild=0;seaSync.target={...sea};
    const args={sea:seaSync.target,seed:FFT_SEED,gpuSize:FFT_SIZE};
    if(seaSync.worker){seaSync.worker.postMessage({id:seaSync.nextId++,args});return;}
    try{onSeaBuilt({set:buildSeaSet(args)});}catch(e){onSeaBuilt({error:String(e?.message||e)});}
  }
  // Creates the GPU pipeline and the physics field. Returns false if unavailable.
  function attachRenderer(renderer,caps,sea,anisotropy=4){
    try{
      glRenderer=renderer;
      field=createOceanField({seed:FFT_SEED});
      field.setExtra(rogueField);
      gpu=createOceanGpu(renderer,{lengths:CASCADE_LENGTHS,size:FFT_SIZE,floatLinear:caps.floatLinear,anisotropy});
      const set=buildSeaSet({sea,seed:FFT_SEED,gpuSize:FFT_SIZE});
      field.setModes(set.cpu,set.spec);gpu.setSet(set.gpu);seaSync.target={...sea};applySlopeTable(set.spec);
      foamStats=set.gpu.map(g=>({slopeVariance:g.slopeVariance,firstMoment:g.firstMoment}));
      interact=createInteractionFoam(renderer,{size:INTERACT_SIZE,extent:INTERACT_EXTENT,anisotropy});
      const disp=gpu.displacementTextures(),deriv=gpu.derivativeTextures();
      for(let i=0;i<4;i++){uniforms["uDisp"+i].value=disp[i];uniforms["uDeriv"+i].value=deriv[i];}
      try{
        seaSync.worker=new Worker(new URL("./seaWorker.js?v=0.16.0",import.meta.url),{type:"module"});
        seaSync.worker.onmessage=(e)=>onSeaBuilt(e.data);
        seaSync.worker.onerror=()=>{seaSync.worker=null;seaSync.building=false;};
      }catch{seaSync.worker=null;}
      return true;
    }catch(e){
      console.warn("FFT ocean unavailable:",e);
      gpu?.dispose();gpu=null;field=null;return false;
    }
  }
  // ---- Freak waves: rare by default, frequent when toggled ----
  const rogue={frequent:false,event:null,tau:0,tauEnd:0,wait:nextRogueDelay(Math.random,false)};
  function setFreakWaves(on){rogue.frequent=!!on;rogue.wait=on?Math.min(rogue.wait,8+Math.random()*7):Math.max(rogue.wait,nextRogueDelay(Math.random,false));}
  function startRogue(startTau){
    if(!field?.spectrum||effectiveMode!=="fft")return false;
    const spec=field.spectrum,b=uniforms.uBoat.value,ox=uniforms.uOrigin.value.x,oz=uniforms.uOrigin.value.y;
    const useWind=spec.wind.hs>=spec.swell.hs,ux=useWind?spec.windCos:spec.swellCos,uz=useWind?spec.windSin:spec.swellSin;
    // Focus close to the boat so the crest passes through the scene.
    const along=(Math.random()-0.3)*40,across=(Math.random()-0.5)*50;
    const ev=createRogueEvent({spec,hs:field.hs,focusX:b.x+ux*along-uz*across+ox,focusZ:b.y+uz*along+ux*across+oz,crestFactor:1.35+Math.random()*0.35,seed:(Math.random()*4294967296)>>>0});
    for(let j=0;j<ROGUE_COMPONENTS;j++)uniforms.uRogueComp.value[j].set(ev.comps[j*4],ev.comps[j*4+1],ev.comps[j*4+2],ev.comps[j*4+3]);
    rogue.event=ev;rogue.tau=Number.isFinite(startTau)?startTau:-3*ev.sigmaTime;rogue.tauEnd=3*ev.sigmaTime;
    return true;
  }
  function updateRogue(dt){
    const u=uniforms;
    if(rogue.event){rogue.tau+=dt;if(rogue.tau>rogue.tauEnd){rogue.event=null;rogue.wait=nextRogueDelay(Math.random,rogue.frequent);}}
    else if(effectiveMode==="fft"&&field.hs>0.3){rogue.wait-=dt;if(rogue.wait<=0&&!startRogue())rogue.wait=5;}
    const ev=rogue.event;
    if(!ev||effectiveMode!=="fft"){u.uRogueA.value.w=0;return;}
    u.uRogueA.value.set(ev.focusX-u.uOrigin.value.x,ev.focusZ-u.uOrigin.value.y,rogue.tau,1);
    u.uRogueB.value.set(ev.ux,ev.uz,ev.cg,1/(ev.sigmaTime*ev.sigmaTime));
    u.uRogueC.value.set(1/(ev.sigmaAlong*ev.sigmaAlong),1/(ev.sigmaAcross*ev.sigmaAcross));
  }
  function rogueField(x,z,acc,dispOnly){
    const ev=rogue.event;if(!ev)return;
    rogueAccumulate(ev,x,z,ev.focusX-uniforms.uOrigin.value.x,ev.focusZ-uniforms.uOrigin.value.y,rogue.tau,acc,dispOnly);
  }
  function rogueStatus(){
    const ev=rogue.event;if(!ev)return{active:false,frequent:rogue.frequent,nextIn:rogue.wait};
    const b=uniforms.uBoat.value,dx=ev.focusX-uniforms.uOrigin.value.x-b.x,dz=ev.focusZ-uniforms.uOrigin.value.y-b.y;
    return{active:true,frequent:rogue.frequent,tau:rogue.tau,crest:ev.crest*Math.exp(-0.5*rogue.tau*rogue.tau/(ev.sigmaTime*ev.sigmaTime)),peakCrest:ev.crest,distance:Math.hypot(dx,dz)};
  }

  function setSea(sea,immediate=false){
    seaSync.pending=sea;
    if(immediate&&gpu){const set=buildSeaSet({sea,seed:FFT_SEED,gpuSize:FFT_SIZE});field.setModes(set.cpu,set.spec);gpu.setSet(set.gpu);seaSync.target={...sea};seaSync.blend=1;applySlopeTable(set.spec);foamStats=set.gpu.map(g=>({slopeVariance:g.slopeVariance,firstMoment:g.firstMoment}));}
  }
  function updateFft(dtWave){
    if(!gpu)return;
    seaSync.sinceBuild+=dtWave;
    if(seaSync.pending&&!seaSync.building&&seaSync.blend>=1&&seaSync.sinceBuild>=0.5&&seaDiffers(seaSync.pending,seaSync.target))requestSeaBuild(seaSync.pending);
    if(seaSync.blend<1){seaSync.blend=Math.min(1,seaSync.blend+dtWave/SEA_BLEND_SECONDS);field.setBlend(seaSync.blend);gpu.setBlend(seaSync.blend);}
    if(effectiveMode!=="fft")return;
    fftTime=(fftTime+dtWave)%REPEAT_PERIOD;
    updateRogue(dtWave);
    field.setChop(uniforms.uChop.value);uniforms.uFftChop.value=uniforms.uChop.value;
    field.update(fftTime);
    uniforms.uSeaHs.value=Math.max(0.05,field.hs);
    gpu.update(fftTime);
    updateFoamMaps(dtWave);
    field.cascades.forEach((c,i)=>uniforms.uCascade.value[i].set(1/c.L,c.offX/c.L+0.5/FFT_SIZE,c.offZ/c.L+0.5/FFT_SIZE,FFT_SIZE/c.L));
  }
  // Whitecap foam per cascade plus boat interaction foam.
  function updateFoamMaps(dt){
    const u10=field.spectrum?.wind?.u10||0,chop=uniforms.uChop.value;
    const wx=uniforms.uWind.value.x,wz=uniforms.uWind.value.y,drift=FOAM_WIND_DRIFT*u10;
    if(foamStats){
      gpu.updateFoam(dt,{cascadeParams:foamCascadeParams({cascades:foamStats,chop,u10}),chop,decayActive:FOAM_DECAY_ACTIVE,decayResidual:FOAM_DECAY_RESIDUAL,residualRate:FOAM_RESIDUAL_RATE,driftX:wx*drift,driftZ:wz*drift});
      const ft=gpu.foamTextures();for(let i=0;i<4;i++)uniforms["uFoam"+i].value=ft[i];
    }
    if(!interact)return;
    const ox=uniforms.uOrigin.value.x,oz=uniforms.uOrigin.value.y;
    splats.length=0;
    for(const f of uniforms.uHullFroth.value)if(f.w>0.02)splats.push({x:f.x+ox,z:f.y+oz,r:f.z*0.8,s:f.w});
    while(foamQueue.length){const q=foamQueue.shift();splats.push({x:q.x+ox,z:q.z+oz,r:q.r,s:q.s});}
    const b=uniforms.uBoat.value,motion=uniforms.uBoatMotion.value,halfLen=uniforms.uBoatHull.value.y;
    const sn=Math.sin(-b.z),cs=Math.cos(-b.z);
    // Stern turbulence trail and bow impact froth.
    if(motion.y>0.02)splats.push({x:b.x+sn*halfLen*0.96+ox,z:b.y+cs*halfLen*0.96+oz,r:1.5+motion.y*0.8,s:Math.min(1,0.35+motion.y*0.75)});
    if(b.w>0.2)splats.push({x:b.x-sn*halfLen*0.86+ox,z:b.y-cs*halfLen*0.86+oz,r:2.2+b.w*1.6,s:Math.min(1,b.w*1.2)});
    interact.update(dt,b.x+ox,b.y+oz,splats,{decaySeconds:7,driftX:wx*drift,driftZ:wz*drift});
    uniforms.uInteract.value=interact.texture;
    uniforms.uInteractOrigin.value.set(positiveMod(ox,INTERACT_EXTENT),positiveMod(oz,INTERACT_EXTENT));
  }

  // Compares GPU cascade heights with the CPU field at shared grid nodes.
  function debugAgreement(){
    if(!gpu||effectiveMode!=="fft")return null;
    const n=FFT_SIZE,cpuN=field.n,step=n/cpuN,result=[];
    field.cascades.forEach((c,ci)=>{
      const buf=gpu.readHeights(ci,0,0,n,n);if(!buf){result.push(null);return;}
      let maxErr=0,sumSq=0,count=0;
      for(let j=0;j<cpuN;j++)for(let i=0;i<cpuN;i++){
        const gpuH=buf[((j*step)*n+i*step)*4+2],cpuH=c.fields[(j*cpuN+i)*11];
        const e=gpuH-cpuH;maxErr=Math.max(maxErr,Math.abs(e));sumSq+=e*e;count++;
      }
      result.push({L:c.L,maxErr,rms:Math.sqrt(sumSq/count)});
    });
    return {cascades:result,hs:field.hs,time:fftTime};
  }
  let labModes=null,labOriginX=0,labOriginZ=0;
  const savedWaves=waves.map(w=>({...w}));
  function setLab(config,x=0,z=0){labModes=config?makeLabWaves(config):null;lastStormMix=-1;appliedPeaks[0]=appliedPeaks[1]=1;labOriginX=x;labOriginZ=z;uniforms.uLab.value=labModes?1:0;for(let i=0;i<WAVE_COUNT;i++){const w=waves[i],l=labModes?.[i];if(labModes){const v=l||{L:60,k:Math.PI/30,omega:0,amp:0,dx:1,dz:0,phase:0,Q:0};Object.assign(w,{L:v.L,k:v.k,omega:v.omega,baseAmp:v.amp,baseDx:v.dx,baseDz:v.dz,dx:v.dx,dz:v.dz,amp:v.amp,phase:v.phase+v.k*(v.dx*x+v.dz*z)});uLabQ[i]=v.Q;}else{Object.assign(w,savedWaves[i]);w.phase+=w.k*(w.dx*x+w.dz*z);uLabQ[i]=0;}uW[i].set(w.baseDx,w.baseDz,w.k,w.baseAmp);uPhase[i]=w.phase;}for(const fp of uniforms.uFoamPatches.value)fp.w=0;applyMode();return labModes;}
  const detailBand=createSpectralBand({n:64,length:64,peak:16,minL:5,maxL:28,heading:0.5,seed:121,gamma:2});
  const makeTexture=(b,field)=>{const t=new THREE.DataTexture(b[field],b.n,b.n,THREE.RGBAFormat,THREE.FloatType);t.minFilter=t.magFilter=THREE.NearestFilter;t.generateMipmaps=false;t.needsUpdate=true;return t;};
  const detailTexture=makeTexture(detailBand,'data');
  let hybridEnabled=true,spectralTime=0;
  const shortOffset=new THREE.Vector2();
  function setWaveModel(name){hybridEnabled=name!=="gerstner";uniforms.uHybrid.value=hybridEnabled?1:0;}


  // Surface ripples for bobber / fish / floating salvage: vec4(worldX, worldZ, radius/strength, age01)
  const RIPPLE_COUNT = 8;
  const uRipples = Array.from(
    { length: RIPPLE_COUNT },
    () => new THREE.Vector4(0, 0, 0, 1),
  );

  const uniforms = {
    uTime: { value: 0 },
    uSun: { value: new THREE.Vector3(0, 0.5, 0) },
    uMoon: { value: new THREE.Vector3(0, -1, 0) },
    uAmp: { value: 0.65 },
    uChop: { value: 0.75 },
    uBig: { value: 0.55 },
    uW: { value: uW },
    uWetness:{value:0.8},uOpticsQuality:{value:1},uMicroDetail:{value:1},uFoamDetail:{value:1},uReflectionTexel:{value:new THREE.Vector2(1/512,1/288)},uSceneReflection:{value:null},uReflectionMatrix:{value:new THREE.Matrix4()},uReflectionPlane:{value:0},uReflectionEnabled:{value:0},uHybrid:{value:1},uSpecC:{value:detailTexture},uShortOffset:{value:shortOffset},
    uPhase: { value: uPhase },uLab:{value:0},uLabQ:{value:uLabQ},uStormQ:{value:uStormQ},uStormMix:{value:0},
    uOff: { value: new THREE.Vector2() }, // Snapped grid origin in local world space
    uOrigin: { value: new THREE.Vector2() }, // Floating-origin world accumulator for texture/noise continuity
    uFocus: { value: new THREE.Vector2() }, // Boat XZ for camera-independent wave LOD
    uBoat: { value: new THREE.Vector4() }, // (x, z, -heading, slam)
    uBoatHull: { value: new THREE.Vector4(2.05, 6.75, 0.0, 0.55) }, // (halfBeam, halfLen, boatY, deckMaskY)
    uWake: { value: Array.from({ length: 24 }, () => new THREE.Vector3()) },
    uRipples: { value: uRipples },
    uCloud: { value: 0.7 },
    uFogK: { value: 0.05 },
    uRain: { value: 0 },
    uFlash: {value:0},
    uWindStrength:{value:1},
    uFoamPatches:{value:Array.from({length:32},()=>new THREE.Vector4(0,0,0,0))},
    uBoatMotion:{value:new THREE.Vector4()},
    uHullFroth:{value:Array.from({length:16},()=>new THREE.Vector4())},
    uHullFoam:{value:Array.from({length:48},()=>new THREE.Vector4())},
    uRot: { value: new THREE.Vector2(1, 0) },
    uWind: { value: new THREE.Vector2(Math.cos(WIND_ANGLE), Math.sin(WIND_ANGLE)) },
    uLampPos: { value: new THREE.Vector3() },
    uLampCol: { value: new THREE.Vector3() },
    // FFT ocean cascades
    uDisp0:{value:null},uDisp1:{value:null},uDisp2:{value:null},uDisp3:{value:null},
    uDeriv0:{value:null},uDeriv1:{value:null},uDeriv2:{value:null},uDeriv3:{value:null},
    uCascade:{value:CASCADE_LENGTHS.map(L=>new THREE.Vector4(1/L,0.5/FFT_SIZE,0.5/FFT_SIZE,FFT_SIZE/L))},
    uCascadeFade:{value:CASCADE_FADE.map(([a,b])=>new THREE.Vector2(a,b))},
    uFftChop:{value:1},
    uSlopeVar:{value:new Float32Array(16)},uSlopeK:{value:new THREE.Vector3(1,1,1)},uCapVar:{value:0.002},uSeaHs:{value:1},uEnvMap:{value:null},
    uFoam0:{value:null},uFoam1:{value:null},uFoam2:{value:null},uFoam3:{value:null},
    uInteract:{value:null},uInteractOrigin:{value:new THREE.Vector2()},uInteractExtent:{value:INTERACT_EXTENT},
    uRogueComp:{value:Array.from({length:ROGUE_COMPONENTS},()=>new THREE.Vector4())},uRogueA:{value:new THREE.Vector4()},uRogueB:{value:new THREE.Vector4(1,0,1,1)},uRogueC:{value:new THREE.Vector2(1,1)},
    uGrid:{value:new THREE.Vector3(700,0.16,280)},
  };

  // ---- Ocean ShaderMaterial (uses Three.js built-in tone mapping + colorspace) ----
  // Stencil test skips pixels marked 1 by the boat's interior deck-opening cap
  const waterMat = new THREE.ShaderMaterial({
    uniforms,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
    vertexShader: `
uniform float uAmp, uChop, uBig;
uniform vec4 uW[${WAVE_COUNT}];
uniform float uPhase[${WAVE_COUNT}];
uniform float uLab,uLabQ[${WAVE_COUNT}],uStormQ[${WAVE_COUNT}],uStormMix;
uniform vec2 uRot, uOff, uFocus;
uniform float uHybrid;
uniform sampler2D uSpecC;
uniform vec2 uShortOffset;
vec4 spectralSample(sampler2D tex,vec2 p,float L){
  vec2 q=fract(p/L)*64.0, i=floor(q),f=fract(q);
  vec2 a=(mod(i,64.0)+0.5)/64.0,b=(mod(i+vec2(1.0,0.0),64.0)+0.5)/64.0,c=(mod(i+vec2(0.0,1.0),64.0)+0.5)/64.0,d=(mod(i+1.0,64.0)+0.5)/64.0;
  return mix(mix(texture2D(tex,a),texture2D(tex,b),f.x),mix(texture2D(tex,c),texture2D(tex,d),f.x),f.y);
}
uniform vec4 uBoat, uBoatHull;
#ifdef OCEAN_FFT
uniform sampler2D uDisp0, uDisp1, uDisp2, uDisp3, uDeriv0, uDeriv1, uDeriv2, uDeriv3;
uniform vec4 uCascade[4];     // (1/L, u offset, v offset, texels per metre)
uniform vec2 uCascadeFade[4]; // camera-distance fade (start, end)
uniform float uFftChop;
uniform vec3 uGrid;           // (radius, centre fraction, segments) of the radial grid
${ROGUE_GLSL}
float gridSpacing(float a) {
  return 2.0 * uGrid.x / uGrid.z * sqrt(uGrid.y * uGrid.y + 4.0 * (1.0 - uGrid.y) * min(a, uGrid.x) / uGrid.x);
}
// Mip level filters waves shorter than about two vertex spacings.
#define CASCADE(I, DISP, DERIV) { \
  vec2 uv = p.xz * uCascade[I].x + uCascade[I].yz; \
  float lod = log2(max(spacing * uCascade[I].w, 1.0)); \
  float fade = 1.0 - smoothstep(uCascadeFade[I].x, uCascadeFade[I].y, camDist); \
  vec4 d = textureLod(DISP, uv, lod) * fade; \
  der += textureLod(DERIV, uv, lod) * fade; \
  disp += vec3(d.x, d.z, d.y); dxz += d.w; }
#endif

varying vec3 vN;
varying vec3 vWorld;
varying float vH, vJ, vTrailJ;
varying vec2 vUv0;

float hullHalfBeam(float t) {
  return uBoatHull.x * (
    t < 0.34
      ? pow(max(t / 0.34, 0.0), 0.72)
      : (t < 0.86 ? 1.0 : 1.0 - 0.28 * pow((t - 0.86) / 0.14, 2.0))
  );
}

void main() {
  vec3 p = position + vec3(uOff.x, 0.0, uOff.y);
  vec3 o = vec3(0.0);
  vec3 tx = vec3(1.0,0.0,0.0), tz = vec3(0.0,0.0,1.0);
  float J = 0.0;
  float trailJ = 0.0;
  float dist = length(p.xz - uFocus);

#ifdef OCEAN_FFT
  float spacing = max(gridSpacing(abs(position.x)), gridSpacing(abs(position.z)));
  float camDist = length(p.xz - cameraPosition.xz);
  vec3 disp = vec3(0.0); vec4 der = vec4(0.0); float dxz = 0.0;
  CASCADE(0, uDisp0, uDeriv0)
  CASCADE(1, uDisp1, uDeriv1)
  CASCADE(2, uDisp2, uDeriv2)
  CASCADE(3, uDisp3, uDeriv3)
  float rogueCrestV = 0.0;
  rogueAdd(p.xz, disp, der, dxz, rogueCrestV);
  o = vec3(uFftChop * disp.x, disp.y, uFftChop * disp.z);
  tx = vec3(1.0 + uFftChop * der.z, der.x, uFftChop * dxz);
  tz = vec3(uFftChop * dxz, der.y, 1.0 + uFftChop * der.w);
  J = 1.0 - (tx.x * tz.z - tx.z * tz.x);
  trailJ = J * 0.82;
#else
  for (int i = 0; i < ${WAVE_COUNT}; i++) {
    vec4 w = uW[i];
    vec2 d = vec2(uRot.x * w.x - uRot.y * w.y, uRot.y * w.x + uRot.x * w.y);
    float L = 6.2831853 / w.z;
    float a = w.w * (uLab>0.5?1.0:(i < ${WIND_WAVES} ? uAmp : uBig)) * (1.0 - smoothstep(L * 6.0, L * 14.0, dist));
    float q=uLab>0.5?uLabQ[i]:mix(uChop,uStormQ[i],uStormMix);
    float ka = w.z * a;
    float f = w.z * dot(d, p.xz) - uPhase[i];
    float s = sin(f), c = cos(f);
    o.xz += d * q * a * c;
    o.y += a * s;
    tx += vec3(-q*ka*s*d.x*d.x,ka*c*d.x,-q*ka*s*d.x*d.y);
    tz += vec3(-q*ka*s*d.x*d.y,ka*c*d.y,-q*ka*s*d.y*d.y);
    J += q * ka * s;
    // Slightly lagged phase behind crest for lingering whitecap foam
    trailJ += q * ka * sin(f + 0.65);
  }

  if(uHybrid>0.5){vec4 micro=spectralSample(uSpecC,p.xz+uShortOffset,64.0);tx.y+=micro.z;tz.y+=micro.w;}
#endif
  vec3 wp = p + o;

  // Hull displacement pocket: smoothly depress ocean vertices inside the hull planform
  // below the keel so storm crests hug the outer hull sides and never poke through the deck.
  vec2 bp = wp.xz - uBoat.xy;
  if (dot(bp, bp) < (uBoatHull.y + 4.0) * (uBoatHull.y + 4.0)) {
    float ch = cos(uBoat.z), sh = sin(uBoat.z);
    vec2 bl = vec2(ch * bp.x - sh * bp.y, sh * bp.x + ch * bp.y);
    float tHull = clamp((bl.y + uBoatHull.y) / (2.0 * uBoatHull.y), 0.0, 1.0);
    float hb = hullHalfBeam(tHull);
    float rx = abs(bl.x) / max(hb, 0.25);
    float rz = abs(bl.y) / uBoatHull.y;
    float inside = (1.0 - smoothstep(0.68, 1.0, rx)) * (1.0 - smoothstep(0.84, 1.0, rz));
    if (inside > 0.001) {
      float keelFloor = uBoatHull.z - 0.65;
      wp.y = mix(wp.y, min(wp.y, keelFloor), inside);
    }
  }

  vN = normalize(cross(tz,tx));
  vUv0 = p.xz;
  vWorld = wp;
  vH = o.y;
  vJ = J;
  vTrailJ = trailJ;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`,
    fragmentShader:
      SKY_GLSL +
      `
uniform float uAmp, uChop, uBig;
uniform vec2 uWind, uOrigin;
uniform float uWindStrength,uWetness,uReflectionPlane,uReflectionEnabled,uOpticsQuality,uMicroDetail,uFoamDetail,uStormMix;
uniform vec2 uReflectionTexel;
uniform sampler2D uSceneReflection;
uniform mat4 uReflectionMatrix;
uniform vec4 uBoatMotion;
uniform vec4 uHullFroth[16],uHullFoam[48];
uniform vec4 uFoamPatches[32];
uniform vec4 uBoat, uBoatHull;
uniform vec3 uWake[24];
uniform vec4 uRipples[${RIPPLE_COUNT}];
uniform vec3 uLampPos, uLampCol;
uniform float uSeaHs;
#ifdef OCEAN_FFT
uniform sampler2D uDisp0, uDisp1, uDisp2, uDisp3, uDeriv0, uDeriv1, uDeriv2, uDeriv3;
uniform vec4 uCascade[4];
uniform vec2 uCascadeFade[4];
uniform float uFftChop;
// Slope variance of waves shorter than a wavenumber (log-spaced table) plus
// capillary residual up to the Cox-Munk total; drives filtered roughness.
uniform float uSlopeVar[16];
uniform vec3 uSlopeK; // (k0, steps per ln-unit, kMax)
uniform float uCapVar;
${ROGUE_GLSL}
uniform sampler2D uFoam0, uFoam1, uFoam2, uFoam3, uInteract;
uniform vec2 uInteractOrigin;
uniform float uInteractExtent;
#define FFOAM(I, TEX) { \
  vec2 cuv = vUv0 * uCascade[I].x + uCascade[I].yz; \
  float cf = 1.0 - smoothstep(uCascadeFade[I].x, uCascadeFade[I].y, dist); \
  foamRG += texture2D(TEX, cuv).rg * cf; \
  foamBlur += texture2D(TEX, cuv, 2.5).rg * cf; }
float unresolvedSlopeVar(float footprint) {
  float kf = 3.14159265 / max(footprint, 1e-4);
  if (kf >= uSlopeK.z) return 0.0;
  float x = clamp(log(kf / uSlopeK.x) * uSlopeK.y, 0.0, 15.0);
  int i = int(floor(x));
  return mix(uSlopeVar[i], uSlopeVar[min(i + 1, 15)], x - float(i));
}
#define FCASCADE(I, DISP, DERIV, MACRO) { \
  vec2 cuv = vUv0 * uCascade[I].x + uCascade[I].yz; \
  float cf = 1.0 - smoothstep(uCascadeFade[I].x, uCascadeFade[I].y, dist); \
  vec4 cd = texture2D(DERIV, cuv) * cf; \
  float cx = texture2D(DISP, cuv).w * cf; \
  der += cd; dxz += cx; \
  if (MACRO) { derMacro += cd; dxzMacro += cx; } }
#endif
#ifdef ENVMAP_TYPE_CUBE_UV
uniform sampler2D uEnvMap;
#include <cube_uv_reflection_fragment>
#endif
varying vec2 vUv0;

varying vec3 vN;
varying vec3 vWorld;
varying float vH, vJ, vTrailJ;

float fbm2(vec2 p) {
  return noise(p) * 0.65 + noise(p * 2.3 + 7.0) * 0.35;
}

vec2 grad(vec2 p) {
  float e = 0.12, a = fbm2(p);
  return vec2(fbm2(p + vec2(e, 0.0)) - a, fbm2(p + vec2(0.0, e)) - a) / e;
}

// Smooth analytic capillary slopes: directional traveling waves rather than
// translating noise alone. Filter each octave by its screen-space footprint.
vec2 capillarySlope(vec2 p,vec2 d,float wavelength,float phase,float slope){
  float k=6.2831853/wavelength;
  // Domain-warped, spatially modulated packets avoid coherent parallel stripes.
  vec2 side=vec2(-d.y,d.x);
  float along=dot(d,p),across=dot(side,p);
  vec2 packet=vec2(along*.32,across*.67)/max(wavelength,.1);
  float warp=(noise(packet*.65+phase)-.5)*3.8+(noise(packet*.28+phase*2.1)-.5)*4.2;
  float f=k*along-sqrt(9.81*k+0.000073*k*k*k)*uTime+phase+warp;
  float filterWeight=1.0-smoothstep(.55,2.4,fwidth(f));
  float envelope=.28+.72*noise(packet*.42+vec2(-uTime*.12,phase));
  return d*(cos(f)*slope*filterWeight*envelope);
}
float waterFresnel(float cosI){
  // Unpolarized dielectric reflectance, air to seawater (IOR ~1.333).
  float c=clamp(cosI,0.001,1.0),n=1.333;
  float ct=sqrt(max(0.0,1.0-(1.0-c*c)/(n*n)));
  float rs=(c-n*ct)/(c+n*ct),rp=(n*c-ct)/(n*c+ct);
  return 0.5*(rs*rs+rp*rp);
}
vec3 reflectedSky(vec3 r){
  // Facets reflecting below the horizon receive dark ocean radiance,
  // not a mirrored copy of the bright sky.
  vec3 above=skyColor(normalize(vec3(r.x,max(0.005,r.y),r.z)));
  vec3 below=vec3(0.009,0.034,0.045)*(0.15+0.85*dayFactor());
  return mix(below,above,smoothstep(-0.075,0.035,r.y));
}
void main() {
  vec2 bp = vWorld.xz - uBoat.xy;
  float ch = cos(uBoat.z), sh = sin(uBoat.z);
  vec2 bl = vec2(ch * bp.x - sh * bp.y, sh * bp.x + ch * bp.y);

  // Match hull taper along Z (-halfLen = bow, +halfLen = stern) for waterline foam
  float tHull = clamp((bl.y + uBoatHull.y) / (2.0 * uBoatHull.y), 0.0, 1.0);
  float halfBeam = uBoatHull.x * (
    tHull < 0.34
      ? pow(max(tHull / 0.34, 0.0), 0.72)
      : (tHull < 0.86 ? 1.0 : 1.0 - 0.28 * pow((tHull - 0.86) / 0.14, 2.0))
  );

  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);

  // Continuous noise coords across floating-origin rebases
  vec2 p = vWorld.xz + uOrigin;
  float fade = 1.0 - smoothstep(45.0, 240.0, dist);

  vec2 crossWind=vec2(-uWind.y,uWind.x);
#ifdef OCEAN_FFT
  // Per-pixel normal from every cascade at the undisplaced surface position;
  // anisotropic mip filtering removes sub-pixel waves, whose slope variance
  // is restored below as microfacet roughness.
  vec4 der = vec4(0.0), derMacro = vec4(0.0);
  float dxz = 0.0, dxzMacro = 0.0;
  FCASCADE(0, uDisp0, uDeriv0, true)
  FCASCADE(1, uDisp1, uDeriv1, true)
  FCASCADE(2, uDisp2, uDeriv2, false)
  FCASCADE(3, uDisp3, uDeriv3, false)
  // Freak-wave group: large scale, so it shapes both macro and pixel normals.
  vec3 rogueDisp = vec3(0.0); vec4 rogueDer = vec4(0.0); float rogueDxz = 0.0, rogueCrest = 0.0;
  rogueAdd(vUv0, rogueDisp, rogueDer, rogueDxz, rogueCrest);
  der += rogueDer; derMacro += rogueDer; dxz += rogueDxz; dxzMacro += rogueDxz;
  vec3 ptx = vec3(1.0 + uFftChop * der.z, der.x, uFftChop * dxz);
  vec3 ptz = vec3(uFftChop * dxz, der.y, 1.0 + uFftChop * der.w);
  vec3 pixelN = normalize(cross(ptz, ptx));
  float pixelJ = 1.0 - (ptx.x * ptz.z - ptx.z * ptz.x);
  vec3 mtx = vec3(1.0 + uFftChop * derMacro.z, derMacro.x, uFftChop * dxzMacro);
  vec3 mtz = vec3(uFftChop * dxzMacro, derMacro.y, 1.0 + uFftChop * derMacro.w);
  vec3 macroN = normalize(cross(mtz, mtx));
  float waveJ = mix(vJ, pixelJ, 0.6);
  // Capillaries shorter than the finest cascade, near the camera only.
  vec2 slope = (capillarySlope(p, normalize(uWind - crossWind * 0.8), 0.16, 4.1, 0.018)
    + capillarySlope(p, normalize(uWind + crossWind * 0.5), 0.11, 1.9, 0.014)) * fade * uMicroDetail;
  vec3 N = normalize(pixelN + vec3(-slope.x, 0.0, -slope.y));
  float footprint = max(length(dFdx(vUv0)), length(dFdy(vUv0)));
  float sigma2 = unresolvedSlopeVar(footprint) + uCapVar;
#else
  vec2 g1 = grad(p * 0.55 + uWind * uTime * 0.48);
  vec2 g2 = grad(p * 1.85 - vec2(uWind.y, -uWind.x) * uTime * 0.34);
  vec2 g3=grad(p*5.2+uWind*uTime*0.73);
  float detail=mix(0.15,1.25,clamp(uWindStrength/2.0,0.0,1.0));
  vec2 cap=capillarySlope(p,uWind,0.85,0.7,0.031)
    +capillarySlope(p,normalize(uWind+crossWind*0.43),0.37,2.4,0.026)
    +capillarySlope(p,normalize(uWind-crossWind*0.8),0.16,4.1,0.018)
    +capillarySlope(p,normalize(uWind-crossWind*.35),1.37,5.3,.023);
  // Keep a continuous stochastic slope field under the wave packets.
  cap+=g2*.018;
  vec2 oldSlope=g1*0.1+g2*0.06+g3*0.025;
  vec2 wetSlope=g1*0.055+g2*0.035+cap;
  vec2 slope=mix(oldSlope,wetSlope,uWetness)*fade*detail*uMicroDetail;
  vec3 macroN=normalize(vN);
  vec3 N = normalize(macroN + vec3(-slope.x,0.0,-slope.y));
  float waveJ = vJ;
#endif

  // Raindrop rings
  if (uRain > 0.01) {
    vec2 rp = p * 1.6;
    vec2 id = floor(rp), f = fract(rp) - 0.5;
    float h0 = hash(id + 5.0);
    float ph = fract(uTime * 0.9 + h0 * 7.0);
    vec2 dv = f - (vec2(hash(id + 1.3), hash(id + 2.7)) - 0.5) * 0.5;
    float r = length(dv);
    float ring = (1.0-smoothstep(0.0, 0.07, abs(r - ph * 0.45))) * (1.0 - ph) * step(h0, uRain);
    N = normalize(N + vec3(dv.x, 0.0, dv.y) / max(r, 0.02) * ring * 0.6 * fade);
  }

  // Interactive surface ripples (bobber, floating salvage, fish cues)
  for (int i = 0; i < ${RIPPLE_COUNT}; i++) {
    vec4 rp = uRipples[i];
    if (rp.z > 0.001 && rp.w < 1.0) {
      vec2 dv = vWorld.xz - rp.xy;
      float r = length(dv);
      float rad = mix(0.25, rp.z, rp.w);
      float ring = (1.0-smoothstep(0.0, 0.28, abs(r - rad))) * (1.0 - rp.w);
      N = normalize(N + vec3(dv.x, 0.0, dv.y) / max(r, 0.05) * ring * 0.45);
    }
  }

#ifndef OCEAN_FFT
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(180.0, 560.0, dist) * 0.6));
#endif

  float dy = dayFactor() * (1.0 - 0.35 * smoothstep(0.4, 1.0, uCloud) - 0.15 * uRain);
  float sunUp = smoothstep(-0.06, 0.0, uSun.y);
  vec3 sc = sunCol() + moonCol();
  vec3 L = normalize(mix(normalize(uMoon), normalize(uSun), sunUp));

  float ndv = clamp(dot(N, V), 0.02, 1.0);
  float fres = mix(0.02+0.98*pow(1.0-ndv,5.0),waterFresnel(ndv),uWetness);
  vec3 R = reflect(-V, N);
  float rough=mix(0.035,0.22,clamp(uWindStrength/2.5,0.0,1.0));
  float wetRough=mix(0.045,0.115,clamp(uWindStrength/2.5,0.0,1.0));
  rough=mix(rough,wetRough,uWetness);
#ifdef OCEAN_FFT
  float specA2 = clamp(2.0 * sigma2, 0.0004, 0.5);
#else
  // Broaden subpixel glints to reduce flicker at distance.
  float normalVariance=dot(dFdx(N),dFdx(N))+dot(dFdy(N),dFdy(N));
  float specA2=clamp(rough*rough+min(normalVariance,.12)*0.12,0.0016,0.18);
#endif
#ifdef ENVMAP_TYPE_CUBE_UV
  // Sky (without the sun disk) prefiltered for the surface roughness.
  vec3 envSky = textureCubeUV(uEnvMap, normalize(vec3(R.x, max(0.005, R.y), R.z)), sqrt(sqrt(specA2))).rgb;
  vec3 refl = mix(vec3(0.009,0.034,0.045)*(0.15+0.85*dayFactor()), envSky, smoothstep(-0.075, 0.035, R.y));
#else
  vec3 refl = reflectedSky(R);
#endif
  // Keep brighter reflections at glancing angles without whitening the water body.
  refl *= mix(1.0,1.12,uWetness);
  // Local planar reflection of the actual vessel and surrounding sky.
  // Fade away from the vessel and from the reference plane to avoid
  // claiming exact reflections on steep, non-planar storm waves.
  if(uReflectionEnabled>0.5){
    vec4 projected=uReflectionMatrix*vec4(vWorld.x,uReflectionPlane,vWorld.z,1.0);
    vec2 uv=projected.xy/max(projected.w,0.001)*0.5+0.5;
    vec2 distortion=N.xz*0.035+vec2(slope.x,slope.y)*0.018;
    uv+=distortion;
    float edge=smoothstep(0.0,0.06,min(min(uv.x,uv.y),min(1.0-uv.x,1.0-uv.y)));
    float nearBoat=1.0-smoothstep(12.0,42.0,length(bp));
    float planeFit=1.0-smoothstep(0.7,4.0,abs(vWorld.y-uReflectionPlane));
    float weight=edge*nearBoat*planeFit*step(0.001,projected.w)*uWetness*0.85;
    vec2 uvSafe=clamp(uv,0.0,1.0);vec4 reflected=texture2D(uSceneReflection,uvSafe);
    if(uOpticsQuality>0.5){vec2 tap=uReflectionTexel*(1.0+2.0*length(slope));reflected=reflected*.5+(texture2D(uSceneReflection,clamp(uvSafe+tap,0.0,1.0))+texture2D(uSceneReflection,clamp(uvSafe-tap,0.0,1.0)))*.25;}
    refl=mix(refl,reflected.rgb,weight*reflected.a);
  }

  // Deeper pelagic water color with subtle clarity & subsurface scattering near crests
#ifdef OCEAN_FFT
  float hn = clamp(vH / (1.3 * uSeaHs + 0.001) + 0.5, 0.0, 1.0);
#else
  float hn = clamp(vH / (2.2 * uAmp + 3.2 * uBig + 0.001) + 0.5, 0.0, 1.0);
#endif
  vec3 deepCol = vec3(0.003, 0.025, 0.058);
  vec3 shallowTint = vec3(0.015, 0.17, 0.21);
  float opticalDepth=0.5+2.5*(1.0-hn)+1.8*(1.0-ndv);
  vec3 transmission=exp(-vec3(1.15,0.38,0.18)*opticalDepth);
  vec3 body = (deepCol + shallowTint*transmission*0.62) * (0.14 + 0.86 * dy);
  // Low-frequency optical variation from the actual wave normals.
  float skyExposure=clamp(normalize(vN).y,0.0,1.0);
  float facing=clamp(dot(normalize(vN),L)*0.5+0.5,0.0,1.0);
  vec3 wetBody=(vec3(0.003,0.019,0.029)+vec3(0.008,0.085,0.10)*transmission)*(0.14+0.86*dy);
  wetBody*=mix(0.72,1.22,skyExposure)*mix(0.88,1.12,facing);
  body=mix(body,wetBody,uWetness);

  float sss = pow(clamp(dot(V, -L + N * 0.35) * 0.5 + 0.5, 0.0, 1.0), 4.0) * smoothstep(0.5, 0.85, hn);
  float backlight=max(0.0,dot(V,-L));
  float thinCrest=smoothstep(0.08,0.40,waveJ)*pow(backlight,2.0);
  // Approximate local wave masking, not a ray-traced shadow. Use macro slopes
  // and compression so fine normals cannot create black stripe artifacts.
  float crestMask=smoothstep(.12,.58,waveJ);
  float leeward=1.0-smoothstep(-.18,.35,dot(macroN,L));
  float maskShadow=1.0-.32*leeward*crestMask*smoothstep(.04,.35,L.y)*(1.0-.75*uCloud);
  float pathLength=.18+1.6*(1.0-hn)+.65*(1.0-ndv);
  vec3 crestTransmission=exp(-vec3(1.8,.5,.25)*pathLength);
  body+=vec3(.012,.15,.12)*crestTransmission*thinCrest*dy*.9;
  body*=maskShadow;
  body += mix(vec3(0.03,0.28,0.24)*sss*1.65,vec3(0.022,0.20,0.15)*(sss*.85+thinCrest*.65),uWetness)*dy;

  vec3 col = mix(body, refl, fres);

  // Sun / Moon specular glitter
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float F2 = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float a2 = specA2;
  float denom=ndh*ndh*(a2-1.0)+1.0;
  float D=a2/max(0.0001,3.14159*denom*denom);
  float ndl=max(dot(N,L),0.0);
  float k=sqrt(a2)*0.5;
  float G=ndv/(ndv*(1.0-k)+k)*ndl/max(0.001,ndl*(1.0-k)+k);
  col += sc*min(18.0,D*G*F2/max(0.08,4.0*ndv))*mix(0.65,0.92,uWetness)*maskShadow;
  col += vec3(0.09,0.14,0.24)*uFlash;

  // Warm boat deck-lamp reflection on nearby water (huge at dusk/night)
  vec3 toLamp = uLampPos - vWorld;
  float lDist = length(toLamp);
  if (lDist < 42.0 && dot(uLampCol, uLampCol) > 0.0001) {
    vec3 lDir = toLamp / max(lDist, 0.01);
    vec3 lH = normalize(lDir + V);
    float lSpec = pow(max(dot(N, lH), 0.0), 42.0) * 1.6 + max(dot(N, lDir), 0.0) * 0.14;
    float atten = 1.0 / (1.0 + lDist * lDist * 0.045);
    col += uLampCol * lSpec * atten;
  }

  // ---- 3-Tier Lacy Ocean & Hull Foam ----
  float z = waveJ;
  float zTrail = vTrailJ;
  float fn = noise(p * 1.3 + vec2(3.0, uTime * 0.08)) * 0.6 + noise(p * 3.1 - uTime * 0.16) * 0.4;
  vec2 foamP = vec2(dot(p, uWind), dot(p, crossWind));
  vec2 foamWarp = vec2(noise(p * 0.45 + uTime * 0.03), noise(p * 0.53 + 13.0 - uTime * 0.025)) - 0.5;
  vec2 patchWarp = (vec2(noise(p * 0.85 + 4.1), noise(p * 0.92 + 19.7)) - 0.5) * 1.45;
  float streak = fbm2((foamP + foamWarp * 1.6) * vec2(0.55, 2.8) - vec2(uTime * 0.22, 0.0));

  // Multi-scale lacy web: macro Voronoi boundaries + fine anti-aliased bubble filaments
  float lace = fbm2(p * 2.8 - uWind * uTime * 0.14);
  vec2 cellP = p * 2.6 + foamWarp * 0.9 - uWind * uTime * 0.10;
  vec2 cell = floor(cellP), local = fract(cellP);
  float d1 = 10.0, d2 = 10.0;
  if (uOpticsQuality > 0.5 && uFoamDetail > 0.01 && dist < 100.0) {
    for (int iy = -1; iy <= 1; iy++) {
      for (int ix = -1; ix <= 1; ix++) {
        vec2 off = vec2(float(ix), float(iy));
        vec2 site = off + vec2(hash(cell + off), hash(cell + off + 17.3));
        float d = length(site - local);
        if (d < d1) { d2 = d1; d1 = d; } else { d2 = min(d2, d); }
      }
    }
  }
  float cellEdge = 1.0 - smoothstep(0.02, 0.15, d2 - d1);
  float cellFade = (1.0 - smoothstep(32.0, 96.0, dist)) * uFoamDetail * step(0.5, uOpticsQuality);
  float fineFade = (1.0 - smoothstep(16.0, 72.0, dist)) * uFoamDetail;
  float fineNoise = fbm2(p * 6.8 + foamWarp * 1.4 - uWind * uTime * 0.16);
  float fineRidge = 1.0 - abs(noise(p * 11.5 - uWind * uTime * 0.24) * 2.0 - 1.0);
  float fineWeb = mix(lace, clamp(fineNoise * 0.58 + fineRidge * fineRidge * 0.55, 0.0, 1.0), fineFade);
  float web = mix(fineWeb, clamp(fineWeb * 0.52 + cellEdge * 0.68, 0.0, 1.0), cellFade);

#ifdef OCEAN_FFT
  // Whitecaps accumulated on the GPU from surface compression (foamMath.js):
  // r = active breaking foam, g = residual foam that decays and drifts.
  float distFade = 1.0 - smoothstep(260.0, 650.0, dist) * 0.5;
  vec2 foamRG = vec2(0.0), foamBlur = vec2(0.0);
  FFOAM(0, uFoam0)
  FFOAM(1, uFoam1)
  FFOAM(2, uFoam2)
  FFOAM(3, uFoam3)
  float foamActive = clamp(foamRG.x, 0.0, 1.0), residual = clamp(foamRG.y, 0.0, 1.0);
  float crestFoam = foamActive * mix(0.78, 1.0, smoothstep(0.3, 0.7, fn));
  // A freak crest steep enough to compress the surface spills into whitewater.
  crestFoam = max(crestFoam, smoothstep(0.35, 0.75, pixelJ) * smoothstep(0.25, 0.6, rogueCrest / max(uSeaHs, 0.1)) * mix(0.7, 1.0, fn));
  // Residual foam opens into lace as it thins (cellular bubble rafts).
  float lacy = smoothstep(mix(0.80, 0.16, residual), mix(0.96, 0.50, residual), web);
  float windRowStrength = smoothstep(0.95, 2.2, uWindStrength + uStormMix * 0.85) * (1.0 - smoothstep(140.0, 420.0, dist));
  float windRowBand = smoothstep(0.55, 0.85, fbm2((foamP + foamWarp * 2.6) * vec2(0.085, 0.72) - vec2(uTime * 0.08, 0.0)));
  float residualFoam = residual * lacy * mix(1.0, 0.45 + 0.9 * windRowBand, windRowStrength);
  float surfFoam = max(crestFoam, residualFoam) * distFade;
  float subFoam = clamp((foamBlur.x + foamBlur.y) * 0.85 + foamActive * 0.35, 0.0, 1.0) * distFade;

  // Hull froth, stern wake and impacts accumulated in the boat-centred map.
  vec2 iuv = (vWorld.xz + uInteractOrigin) / uInteractExtent;
  float iWin = 1.0 - smoothstep(0.36, 0.47, max(abs(bp.x), abs(bp.y)) / uInteractExtent);
  float iF = clamp(texture2D(uInteract, iuv).r * iWin, 0.0, 1.0);
  float iB = clamp(texture2D(uInteract, iuv, 2.5).r * iWin, 0.0, 1.0);
  float hullSub = clamp(iB * 1.15, 0.0, 1.0);
  float hullSurf = iF * smoothstep(mix(0.72, 0.04, iF), mix(0.93, 0.42, iF), web);
  // Instantaneous contact froth glued to the waterline.
  if (dot(bp, bp) < 4200.0) {
    float m = length(vec2(bl.x / max(halfBeam + 0.25, 0.6), bl.y / (uBoatHull.y + 0.45)));
    float ringW = 1.32 + uBoat.w * 0.52;
    float contact = 1.0 - smoothstep(0.15, 1.55, abs(vWorld.y - uBoatHull.z));
    float ringEnv = smoothstep(0.76, 0.94, m) * (1.0 - smoothstep(1.02, ringW, m)) * contact * (0.20 + 0.52 * uBoatMotion.x + uBoat.w * 0.55);
    hullSub = max(hullSub, ringEnv * 0.85);
    hullSurf = max(hullSurf, ringEnv * (0.30 + 0.70 * web));
  }
#else
  // Breaking wave crests, lingering trails & wind-aligned Langmuir streaks
  float distFade = 1.0 - smoothstep(220.0, 580.0, dist) * 0.55;
  float crestFoam = smoothstep(0.21, 0.50, z + (fn - 0.5) * 0.09);
  crestFoam *= mix(1.0, mix(0.45, 1.0, smoothstep(0.26, 0.68, streak)), uWetness);
  float crestRidges = smoothstep(0.26, 0.48, z) * smoothstep(0.26, 0.64, fn);
  crestFoam = max(crestFoam, crestRidges * 0.92);

  float trailRaw = smoothstep(0.22, 0.55, zTrail + (fn - 0.5) * 0.08);
  float trailFoam = trailRaw * smoothstep(0.28, 0.70, web) * 0.48;

  // Langmuir windrows in stronger winds / storms
  float windRowStrength = smoothstep(0.95, 2.2, uWindStrength + uStormMix * 0.85) * (1.0 - smoothstep(140.0, 420.0, dist));
  float windRowBand = smoothstep(0.64, 0.88, fbm2((foamP + foamWarp * 2.6) * vec2(0.085, 0.72) - vec2(uTime * 0.08, 0.0)));
  float langmuir = windRowBand * smoothstep(0.32, 0.74, web) * windRowStrength * 0.34;

  // Submerged aeration veil (wider & softer than surface whitecaps)
  float subFoam = max(
    smoothstep(0.10, 0.44, z + (fn - 0.5) * 0.06) * 0.72,
    max(trailRaw * 0.52, windRowBand * windRowStrength * 0.28)
  ) * distFade;
  float surfFoam = max(crestFoam, max(trailFoam, langmuir)) * distFade;

  // Drifting breaking-crest foam patches (domain-warped + age-eroded lace, no circular discs)
  if (dist < 160.0) {
    for (int i = 0; i < 32; i++) {
      vec4 fp = uFoamPatches[i];
      if (fp.w > 0.0) {
        vec2 dv = (vWorld.xz - fp.xy) + patchWarp * (0.42 * fp.z);
        float d = length(dv);
        float radial = 1.0 - smoothstep(fp.z * 0.22, fp.z, d);
        float erode = smoothstep(mix(0.66, 0.16, fp.w), mix(0.88, 0.56, fp.w), web);
        subFoam = max(subFoam, radial * fp.w * 0.55);
        surfFoam = max(surfFoam, radial * fp.w * erode * 0.78);
      }
    }
  }

  // Hull waterline foam, Kelvin wake & detached frothy parcels
  float hullSub = 0.0;
  float hullSurf = 0.0;
  if (dot(bp, bp) < 4200.0) {
    float m = length(vec2(bl.x / max(halfBeam + 0.25, 0.6), bl.y / (uBoatHull.y + 0.45)));
    float ringW = 1.32 + uBoat.w * 0.52;
    float contact = 1.0 - smoothstep(0.15, 1.55, abs(vWorld.y - uBoatHull.z));
    float ringEnv = smoothstep(0.76, 0.94, m) * (1.0 - smoothstep(1.02, ringW, m)) * contact * (0.20 + 0.52 * uBoatMotion.x + uBoat.w * 0.55);
    hullSub = max(hullSub, ringEnv * 0.85);
    hullSurf = max(hullSurf, ringEnv * (0.30 + 0.70 * web));

    float aft = max(0.0, bl.y - uBoatHull.y);
    float wakeEdge = abs(abs(bl.x) - (uBoatHull.x * 0.5 + aft * 0.35));
    float wakeV = (1.0 - smoothstep(0.15, 1.55 + aft * 0.04, wakeEdge)) * smoothstep(0.0, 3.0, aft) * (1.0 - smoothstep(12.0, 58.0, aft)) * uBoatMotion.y;
    hullSub = max(hullSub, wakeV * 0.65);
    hullSurf = max(hullSurf, wakeV * smoothstep(0.24, 0.72, web) * 0.62);

    for (int i = 0; i < 24; i++) {
      vec3 w = uWake[i];
      if (w.z > 0.01) {
        float rad = 1.05 + (1.0 - w.z) * 4.0;
        vec2 dv = (vWorld.xz - w.xy) + patchWarp * (0.40 * rad);
        float dd = length(dv);
        float radial = (1.0 - smoothstep(rad * 0.30, rad, dd)) * w.z;
        float erode = smoothstep(mix(0.64, 0.14, w.z), mix(0.86, 0.52, w.z), web);
        hullSub = max(hullSub, radial * 0.75);
        hullSurf = max(hullSurf, radial * erode * 0.92);
      }
    }
  }
  if (dot(bp, bp) < 3600.0) {
    float bubbles = smoothstep(0.20, 0.74, web);
    for (int i = 0; i < 16; i++) {
      vec4 f = uHullFroth[i];
      if (f.w > 0.01) {
        vec2 dv = (vWorld.xz - f.xy) + patchWarp * (0.34 * f.z);
        float r = length(dv);
        float radial = (1.0 - smoothstep(f.z * 0.24, f.z, r)) * f.w;
        float core = smoothstep(f.z * 0.62, f.z * 0.18, r) * f.w;
        float aSurf = clamp(radial * (0.42 + 0.58 * bubbles) + core * 0.35, 0.0, 1.0);
        hullSub = 1.0 - (1.0 - hullSub) * (1.0 - clamp(radial * 0.85, 0.0, 1.0));
        hullSurf = 1.0 - (1.0 - hullSurf) * (1.0 - aSurf);
      }
    }
    for (int i = 0; i < 48; i++) {
      vec4 f = uHullFoam[i];
      if (f.w > 0.01) {
        vec2 dv = (vWorld.xz - f.xy) + patchWarp * (0.42 * f.z);
        float r = length(dv);
        float radial = (1.0 - smoothstep(f.z * 0.22, f.z, r)) * f.w;
        float erode = smoothstep(mix(0.66, 0.16, f.w), mix(0.88, 0.58, f.w), web);
        hullSub = 1.0 - (1.0 - hullSub) * (1.0 - clamp(radial * 0.62, 0.0, 1.0));
        hullSurf = 1.0 - (1.0 - hullSurf) * (1.0 - clamp(radial * erode * 0.95, 0.0, 1.0));
      }
    }
  }

#endif
  // Tier 1: Submerged turquoise bubble veil (sits beneath water Fresnel specular)
  float totalSub = clamp(max(subFoam, hullSub), 0.0, 1.0);
  vec3 subTint = vec3(0.055, 0.31, 0.35) * (0.14 + 0.86 * dy) * mix(0.65, 1.0, maskShadow);
  if (lDist < 42.0 && dot(uLampCol, uLampCol) > 0.0001) {
    float subAtten = 1.0 / (1.0 + lDist * lDist * 0.045);
    subTint += uLampCol * vec3(0.35, 0.62, 0.58) * subAtten * 0.32;
  }
  col = mix(col, subTint, totalSub * 0.52 * (1.0 - fres * 0.65));

  // Tier 2 & 3: Directionally lit lacy filaments & dense aerated whitecaps/froth
  float foamNdl = clamp(dot(macroN, L), 0.0, 1.0);
  float foamHemi = clamp(macroN.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 foamAmbient = mix(vec3(0.05, 0.08, 0.11), vec3(0.42, 0.50, 0.56), dy) * (0.65 + 0.35 * foamHemi);
  vec3 foamDirect = sc * (0.28 + 0.72 * foamNdl) * maskShadow * 0.62;
  vec3 foamLit = foamAmbient + foamDirect + vec3(0.20, 0.27, 0.40) * uFlash;
  if (lDist < 42.0 && dot(uLampCol, uLampCol) > 0.0001) {
    vec3 lDirF = toLamp / max(lDist, 0.01);
    float fAtten = 1.0 / (1.0 + lDist * lDist * 0.045);
    foamLit += uLampCol * (0.22 + 0.78 * max(dot(macroN, lDirF), 0.0)) * fAtten * 0.95;
  }
  // Subtle micro-relief contrast between airy bubble crests and thinner wet pores
  float thickness = clamp(max(surfFoam, hullSurf), 0.0, 1.0);
  vec3 foamAlbedo = mix(vec3(0.74, 0.86, 0.89), vec3(0.97, 0.99, 1.0), clamp(thickness * 0.65 + fineWeb * 0.35, 0.0, 1.0));
  vec3 foamCol = foamAlbedo * foamLit;

  // Open ocean foam: lacy coverage with glossy wet film on thin areas
  float oceanCov = clamp(surfFoam, 0.0, 1.0);
  oceanCov *= mix(1.0, 0.42 + 0.58 * web, cellFade * (1.0 - crestFoam * 0.65));
  float wetFilm = oceanCov * (1.0 - oceanCov) * uWetness;
  vec3 wetOceanFoam = mix(foamCol, col, wetFilm * 1.15);
  col = mix(col, wetOceanFoam, oceanCov * 0.92);

  // Hull froth & wake: denser bright aerated core with lacy edges
  float hullCov = clamp(hullSurf, 0.0, 1.0);
  vec3 hullFoamCol = mix(foamCol, foamAlbedo * (foamLit * 1.08 + vec3(0.04, 0.06, 0.07) * dy), 0.42);
  float hullWet = hullCov * (1.0 - hullCov) * uWetness * 0.7;
  col = mix(col, mix(hullFoamCol, col, hullWet), hullCov * 0.96 * mix(1.0, 0.76 + 0.24 * web, cellFade));

  // Horizon fog matching boat & sky
  vec3 rd = -V;
  float seaMist=(1.0-exp(-dist*.0035*max(0.0,uWindStrength-.85)))*exp(-max(0.0,vWorld.y)*.12)*.32;
  float haze=1.0-(1.0-fogFactor(dist))*(1.0-seaMist);
  col = mix(col, skyColor(vec3(rd.x, 0.012, rd.z)), haze);
  // Subtle screen-space dither before output conversion to reduce tonal bands.
  col+=vec3((hash(gl_FragCoord.xy)-.5)*.0015);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
  });

  // ---- Snapped non-uniform ocean mesh ----
  const R=700;
  const geometries=new Map();
  let GRID_SNAP=0.7;
  function geometryFor(quality){
    if(geometries.has(quality))return geometries.get(quality);
    const seg=quality==="low"?180:quality==="high"?380:280;
    const center=quality==="high"?0.11:quality==="low"?0.22:0.16;
    const geo=new THREE.PlaneGeometry(2,2,seg,seg).rotateX(-Math.PI/2);
    const pa=geo.attributes.position;
    for(let i=0;i<pa.count;i++){const u=pa.getX(i),v=pa.getZ(i);pa.setX(i,R*(center*u+(1-center)*u*Math.abs(u)));pa.setZ(i,R*(center*v+(1-center)*v*Math.abs(v)));}
    const item={geo,snap:2*center*R/seg,center,seg};geometries.set(quality,item);return item;
  }
  const initial=geometryFor("medium");GRID_SNAP=initial.snap;uniforms.uGrid.value.set(R,initial.center,initial.seg);
  const mesh=new THREE.Mesh(initial.geo,waterMat);
  mesh.frustumCulled=false;mesh.renderOrder=2;
  let quality="medium";
  function setQuality(next){if(!["low","medium","high"].includes(next))return;uniforms.uOpticsQuality.value=next==="low"?0:next==="high"?2:1;if(next===quality)return;const item=geometryFor(next);mesh.geometry=item.geo;GRID_SNAP=item.snap;uniforms.uGrid.value.set(R,item.center,item.seg);quality=next;if(next==="low")for(const fp of uniforms.uFoamPatches.value)fp.w=0;}
  let foamClock=0,foamCursor=0,foamSeed=123456;
  const foamRandom=()=>{foamSeed=(Math.imul(1664525,foamSeed)+1013904223)>>>0;return foamSeed/4294967296;};
  const foamSample={h:0,nx:0,ny:1,nz:0,vx:0,vy:0,vz:0,compression:0};
  // ---- Sky Dome ----
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uSun: uniforms.uSun,
      uMoon: uniforms.uMoon,
      uCloud: uniforms.uCloud,
      uFogK: uniforms.uFogK,
      uRain: uniforms.uRain,
      uFlash: uniforms.uFlash,
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
varying vec3 vD;
void main() {
  vD = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader:
      SKY_GLSL +
      `
varying vec3 vD;
void main() {
  gl_FragColor = vec4(skyColor(vD), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });

  const dome = new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 16), skyMat);
  dome.renderOrder = -1;
  dome.frustumCulled = false;

  // ---- Screen-space Rain Overlay ----
  const rainUniforms = {
    uTime: uniforms.uTime,
    uRain: uniforms.uRain,
    uAspect: { value: 1 },
    uTint: { value: new THREE.Vector3(0.7, 0.75, 0.8) },
  };
  const rainMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: rainUniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
uniform float uTime, uRain, uAspect;
uniform vec3 uTint;
varying vec2 vUv;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float layer(float sc, float sp, float seed) {
  vec2 uv = vec2(vUv.x * uAspect + vUv.y * 0.12, vUv.y);
  float cx = floor(uv.x * sc), fx = fract(uv.x * sc);
  float h = hash(vec2(cx, seed)), y = uv.y * 2.0 + uTime * sp * (0.8 + h * 0.4) + h * 20.0;
  float id = floor(y), fy = fract(y);
  float on = step(0.55, hash(vec2(cx + id * 7.1, seed + 3.0)));
  return (1.0 - smoothstep(0.0, 0.35, abs(fx - 0.5))) * (1.0 - smoothstep(0.0, 0.35, fy)) * on;
}
void main() {
  float a = (layer(55.0, 2.8, 1.0) * 0.5 + layer(95.0, 3.6, 2.0) * 0.4 + layer(160.0, 4.6, 3.0) * 0.3) * uRain * 0.55;
  gl_FragColor = vec4(uTint, clamp(a, 0.0, 1.0));
}`,
    }),
  );
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 10;
  rainMesh.visible = false;

  // ---- Per-frame wave state update (phase wrapping + precomputed directions/amps) ----
  let hullFoamCursor=0;
  function spawnHullFoam(x,z,strength){const slots=uniforms.uHullFoam.value;const slot=slots[hullFoamCursor];slot.set(x,z,.75+strength*1.15,strength*.94);hullFoamCursor=(hullFoamCursor+1)%slots.length;if(interact&&foamQueue.length<64)foamQueue.push({x,z,r:.75+strength*1.15,s:strength*.94});}
  function updateWaves(dtWave, focusX, focusZ) {
    const rx = uniforms.uRot.value.x;
    const ry = uniforms.uRot.value.y;
    const amp = uniforms.uAmp.value;
    const big = uniforms.uBig.value;

    if(!labModes&&legacyPeaks&&(Math.abs(legacyPeaks[0]/appliedPeaks[0]-1)>.01||Math.abs(legacyPeaks[1]/appliedPeaks[1]-1)>.01)){const weights=[...groupAmplitudes(WIND_LENGTHS,legacyPeaks[0],0.75),...groupAmplitudes(SWELL_LENGTHS,legacyPeaks[1],0.42)];for(let i=0;i<WAVE_COUNT;i++){waves[i].baseAmp=weights[i];uW[i].w=weights[i];}appliedPeaks[0]=legacyPeaks[0];appliedPeaks[1]=legacyPeaks[1];}
    else if(!labModes&&!legacyPeaks&&Math.abs(stormMix-lastStormMix)>.002){const weights=[...blendStormSpectrum(WIND_LENGTHS,BASE_AMPLITUDES.slice(0,WIND_WAVES),95,.29,stormMix),...blendStormSpectrum(SWELL_LENGTHS,BASE_AMPLITUDES.slice(WIND_WAVES),190,.27,stormMix)];for(let i=0;i<WAVE_COUNT;i++){waves[i].baseAmp=weights[i];uW[i].w=weights[i];}lastStormMix=stormMix;}
    uniforms.uStormMix.value=labModes?0:stormMix;
    // Keep uTime bounded for noise shaders while wrapping wave phases cleanly
    uniforms.uTime.value = (uniforms.uTime.value + dtWave) % 36000;
    uniforms.uFocus.value.set(focusX, focusZ);

    // Snap grid origin to prevent vertex swimming
    uniforms.uOff.value.set(
      Math.round(focusX / GRID_SNAP) * GRID_SNAP,
      Math.round(focusZ / GRID_SNAP) * GRID_SNAP,
    );

    for (let i = 0; i < WAVE_COUNT; i++) {
      const w = waves[i];
      w.dx = rx * w.baseDx - ry * w.baseDz;
      w.dz = ry * w.baseDx + rx * w.baseDz;
      w.amp = w.baseAmp * (labModes?1:(w.isBig ? big : amp));
      w.phase = (w.phase + w.omega * dtWave) % TWO_PI;
      if (w.phase < 0) w.phase += TWO_PI;
      uPhase[i] = w.phase;
    }

    if(!labModes&&stormMix>0){const qs=stormChopBudget(waves,stormChop);for(let i=0;i<WAVE_COUNT;i++)uStormQ[i]=qs[i];}
    spectralTime+=dtWave;
    updateFft(dtWave);
    if(hybridEnabled){detailBand.update(spectralTime,labModes?Math.min(.25,labModes[0].amp*.08):Math.min(0.65,amp*0.16));detailTexture.needsUpdate=true;}
    for(const f of uniforms.uHullFoam.value){if(f.w<=0)continue;const water=sampleWaveField(f.x,f.y,foamSample,2);f.x+=(water.vx+uniforms.uWind.value.x*.08)*dtWave;f.y+=(water.vz+uniforms.uWind.value.y*.08)*dtWave;f.z+=dtWave*.32;f.w=Math.max(0,f.w-dtWave*.14);}
    // Near-field foam parcels persist after formation and follow local flow.
    if(quality!=="low"&&effectiveMode!=="fft"){
      for(const fp of uniforms.uFoamPatches.value){if(fp.w<=0)continue;const f=sampleWaveField(fp.x,fp.y,foamSample,1);fp.x+=(f.vx*0.45+uniforms.uWind.value.x*0.15)*dtWave;fp.y+=(f.vz*0.45+uniforms.uWind.value.y*0.15)*dtWave;fp.z+=dtWave*0.28;fp.w=Math.max(0,fp.w-dtWave*0.14);}
      foamClock+=dtWave;
      if(foamClock>=0.12){foamClock=0;for(let i=0;i<8;i++){const angle=foamRandom()*TWO_PI,r=8+foamRandom()*65,x=focusX+Math.cos(angle)*r,z=focusZ+Math.sin(angle)*r;const f=sampleWaveField(x,z,foamSample,2);if(f.compression>0.24){uniforms.uFoamPatches.value[foamCursor].set(x,z,1+foamRandom()*2,Math.min(1,f.compression*1.8));foamCursor=(foamCursor+1)%32;}}}
    }
    // Advance active ripples
    for (let i = 0; i < RIPPLE_COUNT; i++) {
      const rp = uRipples[i];
      if (rp.w < 1.0) {
        rp.w = Math.min(1.0, rp.w + dtWave * 0.45);
      }
    }
  }

  // Shift wave phases when rebasing the floating origin by (dx, dz) so waves don't jump
  function rebaseOrigin(dx, dz) {
    field?.rebase(dx, dz);
    uniforms.uOrigin.value.x += dx;
    uniforms.uOrigin.value.y += dz;
    const mod=(v,L)=>((v%L)+L)%L;shortOffset.set(mod(shortOffset.x+dx,64),mod(shortOffset.y+dz,64));
    uniforms.uFocus.value.x-=dx;uniforms.uFocus.value.y-=dz;
    uniforms.uOff.value.x-=dx;uniforms.uOff.value.y-=dz;
    for(const fp of [...uniforms.uFoamPatches.value,...uniforms.uHullFroth.value,...uniforms.uHullFoam.value]){fp.x-=dx;fp.y-=dz;}
    for (let i = 0; i < WAVE_COUNT; i++) {
      const w = waves[i];
      // p_new = p_old - (dx, dz) => k*dot(d, p_old) - phase_old = k*dot(d, p_new) - (phase_old - k*dot(d, (dx, dz)))
      w.phase = (w.phase - w.k * (w.dx * dx + w.dz * dz)) % TWO_PI;
      if (w.phase < 0) w.phase += TWO_PI;
      uPhase[i] = w.phase;
    }
    for (let i = 0; i < RIPPLE_COUNT; i++) {
      if (uRipples[i].w < 1.0) {
        uRipples[i].x -= dx;
        uRipples[i].y -= dz;
      }
    }
  }

  let nextRipple = 0;
  function spawnRipple(x, z, maxRadius = 2.6) {
    const rp = uRipples[nextRipple];
    nextRipple = (nextRipple + 1) % RIPPLE_COUNT;
    rp.set(x, z, maxRadius, 0.0);
  }

  // ---- Fast, camera-independent CPU wave sampler (matches vertex shader) ----
  const _out = { h: 0, nx: 0, ny: 1, nz: 0, vx: 0, vy: 0, vz: 0 };

  function sampleWaveField(x, z, out = _out, iterations = 3) {
    return effectiveMode === "fft" ? field.sample(x, z, out, iterations) : sampleLegacy(x, z, out, iterations);
  }

  function sampleLegacy(x, z, out = _out, iterations = 3) {
    const ch = uniforms.uChop.value;
    const fx = uniforms.uFocus.value.x;
    const fz = uniforms.uFocus.value.y;

    let px = x;
    let pz = z;

    for (let it = 0; it < iterations; it++) {
      let ox = 0;
      let oz = 0;
      const dist = Math.hypot(px - fx, pz - fz);
      for (let i = 0; i < WAVE_COUNT; i++) {
        const w = waves[i];
        const a = w.amp * (1 - smoothstep(w.L * 6, w.L * 14, dist));
        const f = w.k * (w.dx * px + w.dz * pz) - w.phase;
        const c = Math.cos(f),q=labModes?uLabQ[i]:ch+(uStormQ[i]-ch)*stormMix;
        ox += w.dx * q * a * c;
        oz += w.dz * q * a * c;
      }
      px = x - ox;
      pz = z - oz;
    }

    let txX=1,txY=0,txZ=0,tzX=0,tzY=0,tzZ=1,compression=0;
    let h = 0,
      vx = 0,
      vy = 0,
      vz = 0;
    const dist = Math.hypot(px - fx, pz - fz);

    for (let i = 0; i < WAVE_COUNT; i++) {
      const w = waves[i];
      const a = w.amp * (1 - smoothstep(w.L * 6, w.L * 14, dist));
      const ka = w.k * a,q=labModes?uLabQ[i]:ch+(uStormQ[i]-ch)*stormMix;
      const f = w.k * (w.dx * px + w.dz * pz) - w.phase;
      const s = Math.sin(f);
      const c = Math.cos(f);
      h += a * s;
      compression+=q*ka*s;
      txX-=q*ka*s*w.dx*w.dx;txY+=ka*c*w.dx;txZ-=q*ka*s*w.dx*w.dz;
      tzX-=q*ka*s*w.dx*w.dz;tzY+=ka*c*w.dz;tzZ-=q*ka*s*w.dz*w.dz;
      vx += w.dx * q * a * w.omega * s;
      vy -= a * w.omega * c;
      vz += w.dz * q * a * w.omega * s;
    }

    const nx=tzY*txZ-tzZ*txY,ny=tzZ*txX-tzX*txZ,nz=tzX*txY-tzY*txX;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    out.h = h;
    out.nx = nx / nLen;
    out.ny = ny / nLen;
    out.nz = nz / nLen;
    out.vx = vx;
    out.vy = vy;
    out.vz = vz;
    out.compression=compression;
    return out;
  }

  function limitChop(requested,windHs,swellHs){
    if(effectiveMode==="fft")return Math.max(0,Math.min(1,requested))*field.chopLimit();
    let steep=0;for(const w of waves)steep+=w.k*w.baseAmp*(w.isBig?swellHs:windHs);
    return Math.min(requested,0.78/Math.max(steep,0.001));
  }
  function resetWavePhases(x,z){fftTime=0;if(labModes){for(let i=0;i<WAVE_COUNT;i++){const w=waves[i];w.phase=(labModes[i]?.phase||0)+w.k*(w.dx*x+w.dz*z);uPhase[i]=w.phase;}spectralTime=0;shortOffset.set(-x,-z);return;}for(let i=0;i<WAVE_COUNT;i++){const w=waves[i];w.phase=((i*2.399963229728653+0.7+w.k*(w.dx*x+w.dz*z))%TWO_PI+TWO_PI)%TWO_PI;uPhase[i]=w.phase;}spectralTime=0;shortOffset.set(-x,-z);}
  const diagnosticHeights=new Float64Array(256);
  function measureSea(x,z){for(let i=0;i<256;i++){const a=i*2.399963229728653,r=18+Math.sqrt((i+.5)/256)*380;diagnosticHeights[i]=sampleWaveField(x+Math.cos(a)*r,z+Math.sin(a)*r,_out,3).h;}return surfaceStatistics(diagnosticHeights);}
  function getWaveHeight(x, z) {
    return sampleWaveField(x, z, _out, 2).h;
  }

  return {
    mesh,
    dome,
    rainMesh,
    rainUniforms,
    uniforms,
    updateWaves,
    rebaseOrigin,
    spawnRipple,
    spawnHullFoam,
    sampleWaveField,
    getWaveHeight,
    measureSea,
    resetWavePhases,
    setLab,
    setStormMix,
    setLegacyPeaks,
    setMode,
    attachRenderer,
    setFreakWaves,
    triggerFreakWave: startRogue,
    get rogueStatus() { return rogueStatus(); },
    setEnvironment,
    setSea,
    debugAgreement,
    get mode() { return effectiveMode; },
    get fftReady() { return !!gpu; },
    get seaBlend() { return seaSync.blend; },
    limitChop,
    setQuality,
    setWaveModel,
  };
}
