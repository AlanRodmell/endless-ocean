import * as THREE from "three";
import {createSpectralBand} from "./spectral.js";
import {groupAmplitudes,periodToWavelength,mixedAmplitudes,localSeaAmplitudes,splitWindEnergy,surfaceStatistics} from "./waveSpectrum.js";

// ---- Shared Gerstner wave spectrum ----
export const WIND_ANGLE = 0.5;
// Directional, discrete deep-water spectrum: local wind sea and independent swell.
const WIND_WAVES = 18;
const WAVELENGTHS = [5,7,10,14,19,25,33,43,55,70,90,115,145,180,225,280,350,440,45,70,105,150,205,270,350,450,570];
const DIR_OFFSETS = [-1.1,0.85,-0.65,0.45,-0.3,0.15,0,-0.42,0.55,-0.16,0.28,-0.8,0.7,-0.25,0.35,-0.18,0.42,-0.5,0.9,0.72,0.55,0.85,1.1,0.6,0.82,0.65,0.95];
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
  col += sunCol() * (pow(sg, 6.0) * 0.04 + pow(sg, 64.0) * 0.12 + smoothstep(0.9996, 0.9998, sg) * 2.0);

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
  float silver=clamp((cloud-shadow)*3.0,0.0,1.0);
  vec3 cloudShade=cc*mix(0.36,1.0,clamp(1.0-shadow*0.72+silver*0.6,0.0,1.0));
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
  const uPhase = new Float32Array(WAVE_COUNT);
  const bands=[createSpectralBand({n:64,length:240,peak:36,minL:12,maxL:240,heading:0.5,seed:71}),createSpectralBand({n:64,length:960,peak:210,minL:90,heading:1.25,seed:93,gamma:2}),createSpectralBand({n:64,length:64,peak:16,minL:5,maxL:28,heading:0.5,seed:121,gamma:2})];
  const makeTexture=(b,field)=>{const t=new THREE.DataTexture(b[field],b.n,b.n,THREE.RGBAFormat,THREE.FloatType);t.minFilter=t.magFilter=THREE.NearestFilter;t.generateMipmaps=false;t.needsUpdate=true;return t;};
  const spectralTextures=bands.flatMap(b=>['data','motion','derivatives'].map(field=>makeTexture(b,field)));
  let spectralEnabled=false,hybridEnabled=false,spectralTime=0,windPeak=42,swellPeak=210,shortShare=0.06;
  let lastWindPeak=-1,lastSwellPeak=-1,lastLocalShare=-1;
  let localShare=0.14,localPeak=16,lastLocalPeak=-1;
  function setSeaPeriods(windPeriod,swellPeriod,shortEnergy,localLength=16,localHeight=1){windPeak=periodToWavelength(windPeriod);swellPeak=periodToWavelength(swellPeriod);shortShare=shortEnergy;localShare=Math.min(0.40,(0.08+shortEnergy*2.6)*localHeight*localHeight);localPeak=localLength;}
  function updateStandardSpectrum(){if(Math.abs(windPeak-lastWindPeak)<0.25&&Math.abs(swellPeak-lastSwellPeak)<0.25&&Math.abs(localShare-lastLocalShare)<0.002&&Math.abs(localPeak-lastLocalPeak)<0.15)return;lastWindPeak=windPeak;lastSwellPeak=swellPeak;lastLocalShare=localShare;lastLocalPeak=localPeak;const a=[...localSeaAmplitudes(WIND_LENGTHS,windPeak,localShare,localPeak),...mixedAmplitudes(SWELL_LENGTHS,swellPeak,0.40,Math.min(110,swellPeak*0.65),0.48,0.18)];for(let i=0;i<WAVE_COUNT;i++){waves[i].baseAmp=a[i];uW[i].w=a[i];}}
  const spectralOffset=new THREE.Vector4(),shortOffset=new THREE.Vector2();
  const spectralA=new Float32Array(4),spectralB=new Float32Array(4),motionA=new Float32Array(4),motionB=new Float32Array(4),derivA=new Float32Array(4),derivB=new Float32Array(4),spectralC=new Float32Array(4),motionC=new Float32Array(4),derivC=new Float32Array(4);
  function setWaveModel(name){spectralEnabled=name==="fft";hybridEnabled=name==="hybrid";uniforms.uSpectral.value=spectralEnabled?1:0;uniforms.uHybrid.value=hybridEnabled?1:0;}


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
    uSpectral:{value:0},uHybrid:{value:0},uSpecA:{value:spectralTextures[0]},uSpecB:{value:spectralTextures[3]},uMotionA:{value:spectralTextures[1]},uMotionB:{value:spectralTextures[4]},uDerivA:{value:spectralTextures[2]},uDerivB:{value:spectralTextures[5]},uSpecChop:{value:0},uSpecOffset:{value:spectralOffset},uSpecC:{value:spectralTextures[6]},uMotionC:{value:spectralTextures[7]},uDerivC:{value:spectralTextures[8]},uShortOffset:{value:shortOffset},
    uPhase: { value: uPhase },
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
    uRot: { value: new THREE.Vector2(1, 0) },
    uWind: { value: new THREE.Vector2(Math.cos(WIND_ANGLE), Math.sin(WIND_ANGLE)) },
    uLampPos: { value: new THREE.Vector3() },
    uLampCol: { value: new THREE.Vector3() },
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
uniform vec2 uRot, uOff, uFocus;
uniform float uSpectral,uHybrid;
uniform sampler2D uSpecA,uSpecB,uMotionA,uMotionB,uDerivA,uDerivB,uSpecC,uMotionC,uDerivC;
uniform vec2 uShortOffset;
uniform float uSpecChop;
uniform vec4 uSpecOffset;
vec4 spectralSample(sampler2D tex,vec2 p,float L){
  vec2 q=fract(p/L)*64.0, i=floor(q),f=fract(q);
  vec2 a=(mod(i,64.0)+0.5)/64.0,b=(mod(i+vec2(1.0,0.0),64.0)+0.5)/64.0,c=(mod(i+vec2(0.0,1.0),64.0)+0.5)/64.0,d=(mod(i+1.0,64.0)+0.5)/64.0;
  return mix(mix(texture2D(tex,a),texture2D(tex,b),f.x),mix(texture2D(tex,c),texture2D(tex,d),f.x),f.y);
}
uniform vec4 uBoat, uBoatHull;

varying vec3 vN;
varying vec3 vWorld;
varying float vH, vJ, vTrailJ;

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

  if(uSpectral<0.5){for (int i = 0; i < ${WAVE_COUNT}; i++) {
    vec4 w = uW[i];
    vec2 d = vec2(uRot.x * w.x - uRot.y * w.y, uRot.y * w.x + uRot.x * w.y);
    float L = 6.2831853 / w.z;
    float a = w.w * (i < ${WIND_WAVES} ? uAmp : uBig) * (1.0 - smoothstep(L * 6.0, L * 14.0, dist));
    float ka = w.z * a;
    float f = w.z * dot(d, p.xz) - uPhase[i];
    float s = sin(f), c = cos(f);
    o.xz += d * uChop * a * c;
    o.y += a * s;
    tx += vec3(-uChop*ka*s*d.x*d.x,ka*c*d.x,-uChop*ka*s*d.x*d.y);
    tz += vec3(-uChop*ka*s*d.x*d.y,ka*c*d.y,-uChop*ka*s*d.y*d.y);
    J += uChop * ka * s;
    // Slightly lagged phase behind crest for lingering whitecap foam
    trailJ += uChop * ka * sin(f + 0.65);
  }

  }else{
    vec4 a=spectralSample(uSpecA,p.xz+uSpecOffset.xy,240.0),b=spectralSample(uSpecB,p.xz+uSpecOffset.zw,960.0);
    vec4 f=a+b+spectralSample(uSpecC,p.xz+uShortOffset,64.0);
    vec4 motion=spectralSample(uMotionA,p.xz+uSpecOffset.xy,240.0)+spectralSample(uMotionB,p.xz+uSpecOffset.zw,960.0)+spectralSample(uMotionC,p.xz+uShortOffset,64.0);
    vec4 d=(spectralSample(uDerivA,p.xz+uSpecOffset.xy,240.0)+spectralSample(uDerivB,p.xz+uSpecOffset.zw,960.0)+spectralSample(uDerivC,p.xz+uShortOffset,64.0))*uSpecChop;
    o.y=f.x;o.xz=motion.xy*uSpecChop;
    tx=vec3(1.0+d.x,f.z,d.z);tz=vec3(d.y,f.w,1.0+d.w);
    J=max(0.0,1.0-((1.0+d.x)*(1.0+d.w)-d.y*d.z));trailJ=J*0.8;
  }
  if(uHybrid>0.5){vec4 micro=spectralSample(uSpecC,p.xz+uShortOffset,64.0);tx.y+=micro.z;tz.y+=micro.w;}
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
    float inside = (1.0 - smoothstep(0.74, 0.96, rx)) * (1.0 - smoothstep(0.88, 0.98, rz));
    if (inside > 0.001) {
      float keelFloor = uBoatHull.z - 0.65;
      wp.y = mix(wp.y, min(wp.y, keelFloor), inside);
    }
  }

  vN = normalize(cross(tz,tx));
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
uniform float uWindStrength;
uniform vec4 uBoatMotion;
uniform vec4 uFoamPatches[32];
uniform vec4 uBoat, uBoatHull;
uniform vec3 uWake[24];
uniform vec4 uRipples[${RIPPLE_COUNT}];
uniform vec3 uLampPos, uLampCol;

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

  vec2 g1 = grad(p * 0.55 + uWind * uTime * 0.48);
  vec2 g2 = grad(p * 1.85 - vec2(uWind.y, -uWind.x) * uTime * 0.34);
  vec2 g3=grad(p*5.2+uWind*uTime*0.73);
  float detail=mix(0.15,1.25,clamp(uWindStrength/2.0,0.0,1.0));
  vec3 N = normalize(vN + vec3(g1.x * 0.1 + g2.x * 0.06+g3.x*0.025, 0.0, g1.y * 0.1 + g2.y * 0.06+g3.y*0.025) * fade*detail);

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

  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(180.0, 560.0, dist) * 0.6));

  float dy = dayFactor() * (1.0 - 0.35 * smoothstep(0.4, 1.0, uCloud) - 0.15 * uRain);
  float sunUp = smoothstep(-0.06, 0.0, uSun.y);
  vec3 sc = sunCol() + moonCol();
  vec3 L = normalize(mix(normalize(uMoon), normalize(uSun), sunUp));

  float ndv = clamp(dot(N, V), 0.02, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = skyColor(R);

  // Deeper pelagic water color with subtle clarity & subsurface scattering near crests
  float hn = clamp(vH / (2.2 * uAmp + 3.2 * uBig + 0.001) + 0.5, 0.0, 1.0);
  vec3 deepCol = vec3(0.003, 0.025, 0.058);
  vec3 shallowTint = vec3(0.015, 0.17, 0.21);
  float opticalDepth=0.5+2.5*(1.0-hn)+1.8*(1.0-ndv);
  vec3 transmission=exp(-vec3(1.15,0.38,0.18)*opticalDepth);
  vec3 body = (deepCol + shallowTint*transmission*0.62) * (0.14 + 0.86 * dy);

  float sss = pow(clamp(dot(V, -L + N * 0.35) * 0.5 + 0.5, 0.0, 1.0), 4.0) * smoothstep(0.5, 0.85, hn);
  body += vec3(0.03, 0.28, 0.24) * sss * dy * 1.65;

  vec3 col = mix(body, refl, fres);

  // Sun / Moon specular glitter
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float F2 = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float rough=mix(0.035,0.22,clamp(uWindStrength/2.5,0.0,1.0));
  float a2=rough*rough;
  float denom=ndh*ndh*(a2-1.0)+1.0;
  float D=a2/max(0.0001,3.14159*denom*denom);
  float ndl=max(dot(N,L),0.0);
  float k=rough*0.5;
  float G=ndv/(ndv*(1.0-k)+k)*ndl/max(0.001,ndl*(1.0-k)+k);
  col += sc*min(18.0,D*G*F2/max(0.08,4.0*ndv))*0.65;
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

  // Whitecap foam + lingering trailing foam
  float z = vJ;
  float zTrail = vTrailJ;
  float fn = noise(p * 1.3 + vec2(3.0, uTime * 0.08)) * 0.6 + noise(p * 3.1 - uTime * 0.16) * 0.4;
  float crestFoam = smoothstep(0.22, 0.52, z + (fn - 0.5) * 0.08);
  float crestRidges=smoothstep(0.28,0.5,z)*smoothstep(0.28,0.62,fn);
  crestFoam=max(crestFoam,crestRidges*0.9);
  float trailFoam = smoothstep(0.26, 0.56, zTrail + (fn - 0.5) * 0.08) * 0.42;
  float lace=fbm2(p*2.8-uWind*uTime*0.14);
  float foam = max(crestFoam, trailFoam*mix(0.3,1.0,smoothstep(0.3,0.65,lace))) * (1.0 - smoothstep(220.0, 580.0, dist) * 0.55);
  if(dist<160.0){for(int i=0;i<32;i++){vec4 fp=uFoamPatches[i];if(fp.w>0.0){float d=length(vWorld.xz-fp.xy);float mask=(1.0-smoothstep(fp.z*0.25,fp.z,d))*fp.w;foam=max(foam,mask*smoothstep(0.32,0.68,lace)*0.65);}}}
  vec3 foamCol = mix(vec3(0.48,0.62,0.68),vec3(0.94,0.97,0.98),clamp(fn*0.65+crestFoam*0.5,0.0,1.0)) * (0.06 + 0.85 * dy * (0.5 + 0.5 * max(L.y, 0.0)))+vec3(0.2,0.27,0.4)*uFlash;
  col = mix(col, foamCol, foam * 0.9);

  // Hull waterline foam & wake
  float bfoam = 0.0;
  if (dot(bp, bp) < 4200.0) {
    float m = length(vec2(bl.x / max(halfBeam + 0.25, 0.6), bl.y / (uBoatHull.y + 0.45)));
    float ringW = 1.28 + uBoat.w * 0.48;
    float contact=1.0-smoothstep(0.15,1.5,abs(vWorld.y-uBoatHull.z));
    bfoam = smoothstep(0.78, 0.94, m) * (1.0 - smoothstep(1.02, ringW, m)) * (0.25 + 0.75 * fn) * contact * (0.18+0.5*uBoatMotion.x+uBoat.w*0.5);
    float aft=max(0.0,bl.y-uBoatHull.y);
    float wakeEdge=abs(abs(bl.x)-(uBoatHull.x*0.5+aft*0.35));
    float wakeV=(1.0-smoothstep(0.15,1.4+aft*0.035,wakeEdge))*smoothstep(0.0,3.0,aft)*(1.0-smoothstep(12.0,55.0,aft))*uBoatMotion.y;
    bfoam=max(bfoam,wakeV*fn*0.55);
    for (int i = 0; i < 24; i++) {
      vec3 w = uWake[i];
      if (w.z > 0.01) {
        float dd = length(vWorld.xz - w.xy);
        float rad = 1.0 + (1.0 - w.z) * 3.8;
        bfoam = max(bfoam, (1.0-smoothstep(rad * 0.42, rad, dd)) * w.z * (0.35 + 0.65 * fn) * 0.88);
      }
    }
  }
  col = mix(col, foamCol, clamp(bfoam, 0.0, 1.0) * 0.9);

  // Horizon fog matching boat & sky
  vec3 rd = -V;
  col = mix(col, skyColor(vec3(rd.x, 0.012, rd.z)), fogFactor(dist));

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
    const center=quality==="high"?0.055:quality==="low"?0.14:0.075;
    const geo=new THREE.PlaneGeometry(2,2,seg,seg).rotateX(-Math.PI/2);
    const pa=geo.attributes.position;
    for(let i=0;i<pa.count;i++){const u=pa.getX(i),v=pa.getZ(i);pa.setX(i,R*(center*u+(1-center)*u*Math.abs(u)));pa.setZ(i,R*(center*v+(1-center)*v*Math.abs(v)));}
    const item={geo,snap:2*center*R/seg};geometries.set(quality,item);return item;
  }
  const initial=geometryFor("medium");GRID_SNAP=initial.snap;
  const mesh=new THREE.Mesh(initial.geo,waterMat);
  mesh.frustumCulled=false;mesh.renderOrder=2;
  let quality="medium";
  function setQuality(next){if(next===quality||!["low","medium","high"].includes(next))return;const item=geometryFor(next);mesh.geometry=item.geo;GRID_SNAP=item.snap;quality=next;if(next==="low")for(const fp of uniforms.uFoamPatches.value)fp.w=0;}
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
  function updateWaves(dtWave, focusX, focusZ) {
    const rx = uniforms.uRot.value.x;
    const ry = uniforms.uRot.value.y;
    const amp = uniforms.uAmp.value;
    const big = uniforms.uBig.value;

    updateStandardSpectrum();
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
      w.amp = w.baseAmp * (w.isBig ? big : amp);
      w.phase = (w.phase + w.omega * dtWave) % TWO_PI;
      if (w.phase < 0) w.phase += TWO_PI;
      uPhase[i] = w.phase;
    }

    spectralTime+=dtWave;
    if(spectralEnabled){bands[0].setPeak(Math.min(82,windPeak*0.75));bands[1].setPeak(swellPeak);const [midHs,localHs]=splitWindEnergy(amp,localShare,1.6);bands[0].update(spectralTime,midHs);bands[1].update(spectralTime,big);bands[2].setPeak(localPeak);bands[2].update(spectralTime,localHs);uniforms.uSpecChop.value=Math.min(uniforms.uChop.value*1.8,0.80/Math.max(0.001,Math.SQRT2*(bands[0].maxGradient+bands[1].maxGradient+bands[2].maxGradient)));for(const t of spectralTextures)t.needsUpdate=true;}
    if(hybridEnabled){bands[2].setPeak(localPeak);bands[2].update(spectralTime,Math.min(0.65,amp*0.16));spectralTextures[6].needsUpdate=true;}
    // Near-field foam parcels persist after formation and follow local flow.
    if(quality!=="low"){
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
    uniforms.uOrigin.value.x += dx;
    uniforms.uOrigin.value.y += dz;
    const mod=(v,L)=>((v%L)+L)%L;spectralOffset.set(mod(spectralOffset.x+dx,240),mod(spectralOffset.y+dz,240),mod(spectralOffset.z+dx,960),mod(spectralOffset.w+dz,960));shortOffset.set(mod(shortOffset.x+dx,64),mod(shortOffset.y+dz,64));
    uniforms.uFocus.value.x-=dx;uniforms.uFocus.value.y-=dz;
    uniforms.uOff.value.x-=dx;uniforms.uOff.value.y-=dz;
    for(const fp of uniforms.uFoamPatches.value){fp.x-=dx;fp.y-=dz;}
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
    if(spectralEnabled){
      const ch=uniforms.uSpecChop.value;let px=x,pz=z;
      // Invert the horizontal map to find the actual surface under the world point.
      for(let i=0;i<Math.max(3,iterations+2);i++){
        bands[0].sample(px+spectralOffset.x,pz+spectralOffset.y,motionA,bands[0].motion);
        bands[1].sample(px+spectralOffset.z,pz+spectralOffset.w,motionB,bands[1].motion);
        bands[2].sample(px+shortOffset.x,pz+shortOffset.y,motionC,bands[2].motion);
        px=x-ch*(motionA[0]+motionB[0]+motionC[0]);pz=z-ch*(motionA[1]+motionB[1]+motionC[1]);
      }
      for(const [band,ox,oz,field,mo,de] of [[bands[0],spectralOffset.x,spectralOffset.y,spectralA,motionA,derivA],[bands[1],spectralOffset.z,spectralOffset.w,spectralB,motionB,derivB],[bands[2],shortOffset.x,shortOffset.y,spectralC,motionC,derivC]]){
        band.sample(px+ox,pz+oz,field);band.sample(px+ox,pz+oz,mo,band.motion);band.sample(px+ox,pz+oz,de,band.derivatives);
      }
      const gx=spectralA[2]+spectralB[2]+spectralC[2],gz=spectralA[3]+spectralB[3]+spectralC[3];
      const a=1+ch*(derivA[0]+derivB[0]+derivC[0]),b=ch*(derivA[1]+derivB[1]+derivC[1]),c=ch*(derivA[2]+derivB[2]+derivC[2]),d=1+ch*(derivA[3]+derivB[3]+derivC[3]);
      const nx=gz*c-d*gx,ny=a*d-b*c,nz=b*gx-a*gz,l=Math.hypot(nx,ny,nz)||1;
      out.h=spectralA[0]+spectralB[0]+spectralC[0];out.vy=spectralA[1]+spectralB[1]+spectralC[1];out.nx=nx/l;out.ny=ny/l;out.nz=nz/l;
      out.vx=ch*(motionA[2]+motionB[2]+motionC[2]);out.vz=ch*(motionA[3]+motionB[3]+motionC[3]);out.compression=Math.max(0,1-ny);return out;
    }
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
        const c = Math.cos(f);
        ox += w.dx * ch * a * c;
        oz += w.dz * ch * a * c;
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
      const ka = w.k * a;
      const f = w.k * (w.dx * px + w.dz * pz) - w.phase;
      const s = Math.sin(f);
      const c = Math.cos(f);
      h += a * s;
      compression+=ch*ka*s;
      txX-=ch*ka*s*w.dx*w.dx;txY+=ka*c*w.dx;txZ-=ch*ka*s*w.dx*w.dz;
      tzX-=ch*ka*s*w.dx*w.dz;tzY+=ka*c*w.dz;tzZ-=ch*ka*s*w.dz*w.dz;
      vx += w.dx * ch * a * w.omega * s;
      vy -= a * w.omega * c;
      vz += w.dz * ch * a * w.omega * s;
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
    updateStandardSpectrum();
    let steep=0;for(const w of waves)steep+=w.k*w.baseAmp*(w.isBig?swellHs:windHs);
    return Math.min(requested,0.85/Math.max(steep,0.001));
  }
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
    sampleWaveField,
    getWaveHeight,
    measureSea,
    limitChop,
    setQuality,
    setWaveModel,
    setSeaPeriods,
  };
}
