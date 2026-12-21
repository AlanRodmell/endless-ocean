import { runOptions, SCENARIOS } from "./runMode.js?v=0.16.0";
import * as THREE from "three";
import { createOceanSystem, SKY_GLSL } from "./ocean.js?v=0.16.0";
import { detectOceanCaps, resolveOceanMode } from "./gpuCaps.js?v=0.16.0";
import { createGpuTimer } from "./gpuTimer.js?v=0.16.0";
import { windSeaParams, beaufort, G as GRAVITY, TAU } from "./oceanSpectrum.js?v=0.16.0";
import { createBoatSystem, DECK_BOUNDS } from "./boat.js?v=0.16.0";
import { createAudioSystem } from "./audio.js?v=0.16.0";

const $ = (id) => document.getElementById(id);
const canvas = $("c");

// ---- Renderer ----
let renderer = null;
for (const opts of [
  { antialias: true, stencil: true },
  { antialias: false, stencil: true },
  { antialias: false, stencil: true, powerPreference: "low-power" },
]) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, ...opts });
    break;
  } catch {
    renderer = null;
  }
}
if (!renderer) {
  window.__showErr?.("WebGL is unavailable in this browser.");
  throw new Error("no webgl");
}

let maxPR = Math.min(window.devicePixelRatio || 1, 1.5);
let qualityMode='auto',activeQuality='medium',slowWindows=0,fastWindows=0;
let pr = maxPR;
renderer.setPixelRatio(pr);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// ---- GPU capabilities, ocean mode & timing ----
const gl = renderer.getContext();
const oceanCaps = detectOceanCaps(gl);
const oceanMode = resolveOceanMode(runOptions.ocean, oceanCaps);
const gpuTimer = createGpuTimer(gl);
const oceanStatus = { caps: oceanCaps, mode: oceanMode, frame: 0, captureDone: false, gpu: () => gpuTimer.stats() };
window.__ocean = oceanStatus;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, 1, 0.35, 2500);

// ---- Core Systems ----
const ocean = createOceanSystem();
scene.add(ocean.dome);
scene.add(ocean.mesh);
scene.add(ocean.rainMesh);

const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 4);
const boat = createBoatSystem(scene, ocean, maxAniso);
const audio = createAudioSystem();

// ---- Lighting & Tight Boat-Tracking Shadows ----
const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 10;
keyLight.shadow.camera.far = 160;
const SHADOW_EXT = 26;
keyLight.shadow.camera.left = -SHADOW_EXT;
keyLight.shadow.camera.right = SHADOW_EXT;
keyLight.shadow.camera.top = SHADOW_EXT;
keyLight.shadow.camera.bottom = -SHADOW_EXT;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.normalBias = 0.03;
scene.add(keyLight);
scene.add(keyLight.target);

const hemiLight = new THREE.HemisphereLight(0x8fb2e6, 0x1a2836, 0.75);
scene.add(hemiLight);

const sceneFog = new THREE.FogExp2(0x6c7c8c, 0.0025);
scene.fog = sceneFog;

// ---- Dynamic Sky PMREM Environment Map ----
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
const envScene = new THREE.Scene();
const envSkyMat = new THREE.ShaderMaterial({
  // The sun is a separate analytic light; keep its disk out of the environment.
  defines: { SKY_NO_SUN_DISK: "" },
  uniforms: {
    uTime: ocean.uniforms.uTime,
    uSun: ocean.uniforms.uSun,
    uMoon: ocean.uniforms.uMoon,
    uCloud: ocean.uniforms.uCloud,
    uFogK: ocean.uniforms.uFogK,
    uRain: ocean.uniforms.uRain,
    uFlash: ocean.uniforms.uFlash,
  },
  side: THREE.BackSide,
  depthWrite: false,
  vertexShader: `varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader:
    SKY_GLSL +
    `varying vec3 vD; void main() { gl_FragColor = vec4(skyColor(vD), 1.0); }`,
});
envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 16, 12), envSkyMat));

let envRT = null;
let envDirtyTimer = 0;
function refreshEnvironment() {
  const next = pmrem.fromScene(envScene, 0.035);
  if (envRT) envRT.dispose();
  envRT = next;
  scene.environment = envRT.texture;
  ocean.setEnvironment(envRT.texture);
}

// Local scene reflection. One bounded render pass, disabled at low quality.
const reflectionCamera=new THREE.PerspectiveCamera();
const reflectionTarget=new THREE.WebGLRenderTarget(512,288,{depthBuffer:true,stencilBuffer:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
const reflectionDir=new THREE.Vector3(),reflectionUp=new THREE.Vector3(),reflectionLook=new THREE.Vector3();
const reflectionClip=new THREE.Plane(new THREE.Vector3(0,1,0),0);
let reflectionFrame=0;
function renderWaterReflection(){
 const u=ocean.uniforms;
 if(activeQuality==="low"||!$("sceneReflections").checked||camera.position.y<0.6){u.uReflectionEnabled.value=0;return;}
 const plane=ocean.getWaveHeight(boat.state.x,boat.state.z);
 if(camera.position.y<plane+0.6){u.uReflectionEnabled.value=0;return;}
 // Keep reflection matrices and textures synchronized; half-rate on medium.
 if(activeQuality==="medium"&&reflectionFrame++%2===1&&u.uReflectionEnabled.value>0)return;
 const width=activeQuality==="high"?768:512,height=Math.min(768,Math.max(128,Math.round(width/camera.aspect)));
 if(reflectionTarget.width!==width||reflectionTarget.height!==height)reflectionTarget.setSize(width,height);
 reflectionCamera.copy(camera,false);
 camera.getWorldDirection(reflectionDir);reflectionDir.y*=-1;
 reflectionUp.set(0,1,0).applyQuaternion(camera.quaternion);reflectionUp.y*=-1;reflectionUp.negate();
 reflectionCamera.position.set(camera.position.x,2*plane-camera.position.y,camera.position.z);
 reflectionCamera.up.copy(reflectionUp);reflectionLook.copy(reflectionCamera.position).add(reflectionDir);reflectionCamera.lookAt(reflectionLook);reflectionCamera.updateMatrixWorld(true);
 const oldTarget=renderer.getRenderTarget(),oldClips=renderer.clippingPlanes,oldShadows=renderer.shadowMap.autoUpdate;
 const waterVisible=ocean.mesh.visible,rainVisible=ocean.rainMesh.visible,gaugeVisible=gauge.visible;
 const domePos=ocean.dome.position.clone(),oldClear=renderer.getClearColor(new THREE.Color()),oldAlpha=renderer.getClearAlpha();
 try{
  ocean.mesh.visible=false;ocean.rainMesh.visible=false;gauge.visible=false;ocean.dome.visible=false;
  reflectionClip.constant=-plane+0.25;renderer.clippingPlanes=[reflectionClip];renderer.shadowMap.autoUpdate=false;
  renderer.setRenderTarget(reflectionTarget);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(scene,reflectionCamera);
  u.uReflectionMatrix.value.multiplyMatrices(reflectionCamera.projectionMatrix,reflectionCamera.matrixWorldInverse);
  u.uReflectionPlane.value=plane;u.uReflectionTexel.value.set(1/width,1/height);u.uSceneReflection.value=reflectionTarget.texture;u.uReflectionEnabled.value=1;
 }finally{
  renderer.setRenderTarget(oldTarget);renderer.setClearColor(oldClear,oldAlpha);renderer.clippingPlanes=oldClips;renderer.shadowMap.autoUpdate=oldShadows;
  ocean.mesh.visible=waterVisible;ocean.rainMesh.visible=rainVisible;gauge.visible=gaugeVisible;ocean.dome.visible=true;ocean.dome.position.copy(domePos);
 }
}

// ---- Ocean observation cameras ----
const CAM_PRESETS = {rail:{dist:18.5,pitch:0.21,lookY:2.5},idle:{dist:42,pitch:0.24,lookY:2.2},sea:{dist:105,pitch:0.29,lookY:2},water:{dist:32,pitch:0.02,lookY:0.2}};
let camPreset="idle", onDeck=false, cinematic=false, yaw=0.68, pitch=0.24, targetPitch=pitch, dist=42, targetDist=dist, lookY=2.2;
const camTarget=new THREE.Vector3(), deckPos=new THREE.Vector3(), deckLook=new THREE.Vector3(), deckDir=new THREE.Vector3(), viewDir=new THREE.Vector3(), deckUp=new THREE.Vector3(), worldUp=new THREE.Vector3(0,1,0);
let cameraReset=true;
let deckYaw=0, deckPitch=0, pointer=null;
let waypoint=null;
function setOnDeck(active){cameraReset=true;onDeck=active; cinematic=false; $("toDeckBtn").classList.toggle("active",active); $("toDeckBtn").textContent=active?"Leave deck":"Onboard view"; $("cinematicBtn").classList.remove("active");}
function setCameraPreset(name){const p=CAM_PRESETS[name];if(!p)return;setOnDeck(false);camPreset=name;targetDist=p.dist;targetPitch=p.pitch;lookY=p.lookY;document.querySelectorAll("[data-cam]").forEach(el=>el.classList.toggle("active",el.dataset.cam===name));}
canvas.addEventListener("pointerdown",e=>{if(pointer)return;pointer={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);});
canvas.addEventListener("pointermove",e=>{if(!pointer||pointer.id!==e.pointerId)return;let dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;pointer.x=e.clientX;pointer.y=e.clientY;if(onDeck){deckYaw-=dx*0.005;deckPitch=THREE.MathUtils.clamp(deckPitch-dy*0.004,-0.65,0.65);}else{yaw-=dx*0.005;targetPitch=THREE.MathUtils.clamp(targetPitch+dy*0.004,-0.03,1.3);}});
for(const event of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(event,e=>{if(pointer?.id===e.pointerId)pointer=null;});
canvas.addEventListener("wheel",e=>{e.preventDefault();if(!onDeck)targetDist=THREE.MathUtils.clamp(targetDist*Math.exp(e.deltaY*0.001),15,160);},{passive:false});
const keys={};
window.addEventListener("keydown",e=>{if(/INPUT|SELECT|BUTTON|TEXTAREA/.test(e.target.tagName))return;if(["KeyW","KeyA","KeyS","KeyD","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.code)){e.preventDefault();keys[e.code]=true;}if(e.repeat)return;if(e.code==="KeyE")setOnDeck(!onDeck);if(e.code==="KeyH")toggleImmersion();if(e.code==="Digit1")setCameraPreset("rail");if(e.code==="Digit2")setCameraPreset("idle");if(e.code==="Digit3")setCameraPreset("sea");});
window.addEventListener("keyup",e=>{delete keys[e.code];});
window.addEventListener("blur",()=>{for(const k of Object.keys(keys))delete keys[k];});
function toggleImmersion(){const hidden=document.body.classList.toggle("immersive");$("restoreUi").hidden=!hidden;}
$("restoreUi").onclick=toggleImmersion;
$("immersiveBtn").onclick=toggleImmersion;
$("cinematicBtn").onclick=()=>{const next=!cinematic;setOnDeck(false);cinematic=next;$("cinematicBtn").classList.toggle("active",next);};
$("camWater").onclick=()=>setCameraPreset("water");
function applyQuality(level){
  activeQuality=level;ocean.setQuality(level);
  maxPR=Math.min(window.devicePixelRatio||1,level==="low"?1:level==="high"?2:1.5);
  pr=Math.min(pr,maxPR);renderer.setPixelRatio(pr);
  renderer.shadowMap.enabled=level!=="low";
  resize();
}
function applyWaveModel(){
  const select=$("waveModel");
  if(select.value==="fft"&&!ocean.fftReady)select.value="hybrid";
  ocean.setMode(select.value==="fft"?"fft":"legacy");
  ocean.setWaveModel(select.value==="gerstner"?"gerstner":"hybrid");
  $("swellDir").disabled=ocean.mode!=="fft";
  $("swellDir").title=ocean.mode==="fft"?"Direction the swell travels towards":"Available with the physical FFT ocean";
}
$("waveModel").onchange=applyWaveModel;
$("wetness").oninput=e=>ocean.uniforms.uWetness.value=+e.target.value;
$("microDetail").oninput=e=>ocean.uniforms.uMicroDetail.value=+e.target.value;
$("foamDetail").oninput=e=>ocean.uniforms.uFoamDetail.value=+e.target.value;
let headingRad=+$("windHeading").value*Math.PI/180;
$("windHeading").oninput=e=>{const a=+e.target.value*Math.PI/180;headingRad=a;ocean.uniforms.uWind.value.set(Math.cos(a),Math.sin(a));};
$("quality").onchange=e=>{qualityMode=e.target.value;slowWindows=fastWindows=0;applyQuality(qualityMode==="auto"?"medium":qualityMode);if(qualityMode!=="auto"){pr=maxPR;renderer.setPixelRatio(pr);resize();}};

// ---- Weather & Time-of-Day ----
const WEATHER = {
  sunny: [0.14, 0.0, 0.0, 0.95, 0.9, 0.0],
  cloudy: [0.68, 0.06, 0.0, 1.1, 1.0, 0.25],
  rain: [0.9, 0.24, 0.72, 1.25, 1.1, 0.65],
  storm: [1.0, 0.36, 1.0, 2.3, 1.15, 4.0],
  fog: [0.55, 0.85, 0.0, 0.75, 0.6, 0.0],
};

// Physical sea state: wind (U10, fetch) drives the wind sea; swell is set directly.
let u10Base = 9;
let fetchKm = 150;
let baseBig = 1.5; // swell Hs (m)
let swellTp = 11;
let swellDirDeg = 60;
let baseChop = 0.8;
let vari = 0.5;
let u10Eff = u10Base * 1.1;
let windSea = windSeaParams(u10Eff, fetchKm * 1000);
let baseAmp = windSea.hs; // derived wind-sea Hs (m)
let windSpeed = u10Eff / 9;
const swellWavelength = (tp) => (GRAVITY * tp * tp) / TAU;
let windPeakL = windSea.peakWavelength, swellPeakL = swellWavelength(swellTp);
let cycSpd = 0.05;
let driftT = 0;
let hour = 17.6;
const wxNow = WEATHER.cloudy.slice();
let wxTgt = WEATHER.cloudy;

function setHour(h) {
  hour = ((h % 24) + 24) % 24;
  const el = 0.95 * Math.sin(((hour - 6) / 12) * Math.PI);
  const az = -2.356 + ((hour - 12) / 6) * 0.9;
  const c = Math.cos(el);
  ocean.uniforms.uSun.value.set(Math.cos(az) * c, Math.sin(el), Math.sin(az) * c);
  ocean.uniforms.uMoon.value
    .copy(ocean.uniforms.uSun.value)
    .multiplyScalar(-1);
}
setHour(hour);

// ---- UI & Fishing HUD Wiring ----
$("toggleUi").onclick = () => {
  const ui = $("ui");
  const collapsed = ui.classList.toggle("collapsed");
  $("toggleUi").textContent = collapsed ? "Show" : "Hide";
};

$("audioBtn").onclick = () => {
  const next = !audio.isEnabled();
  audio.setEnabled(next);
  $("audioBtn").textContent = next ? "Audio: On" : "Audio: Off";
  $("audioBtn").classList.toggle("active", next);
};

$("toDeckBtn").onclick = () => setOnDeck(!onDeck);
$("camRail").onclick = () => setCameraPreset("rail");
$("camIdle").onclick = () => setCameraPreset("idle");
$("camSea").onclick = () => setCameraPreset("sea");
$("fov").oninput = (e) => {
  camera.fov = +e.target.value;
  camera.updateProjectionMatrix();
};

function updateSeaOutputs() {
  $("u10Out").textContent = `${u10Base.toFixed(1)} m/s`;
  $("fetchOut").textContent = `${fetchKm} km`;
  $("bigOut").textContent = `${baseBig.toFixed(1)} m`;
  $("swellPeriodOut").textContent = `${swellTp.toFixed(1)} s`;
  $("swellDirOut").textContent = `${swellDirDeg}°`;
}
function updateSeaReadout() {
  const bf = beaufort(u10Eff);
  $("seaReadout").textContent = `Wind ${u10Eff.toFixed(1)} m/s · Force ${bf.force} (${bf.name}) · wind sea Hs ${windSea.hs.toFixed(1)} m, Tp ${windSea.tp.toFixed(1)} s · combined Hs ${Math.hypot(windSea.hs, baseBig).toFixed(1)} m`;
}
$("u10").oninput = (e) => { u10Base = +e.target.value; updateSeaOutputs(); };
$("fetch").oninput = (e) => { fetchKm = +e.target.value; updateSeaOutputs(); };
$("swellPeriod").oninput = (e) => { swellTp = +e.target.value; updateSeaOutputs(); };
$("swellDir").oninput = (e) => { swellDirDeg = +e.target.value; updateSeaOutputs(); };
$("chop").oninput = (e) => (baseChop = +e.target.value);
$("big").oninput = (e) => { baseBig = +e.target.value; updateSeaOutputs(); };
$("var").oninput = (e) => (vari = +e.target.value);
$("freakWaves").onchange = (e) => ocean.setFreakWaves(e.target.checked);
updateSeaOutputs();
$("cyc").oninput = (e) => (cycSpd = +e.target.value);
$("sun").oninput = (e) => {
  setHour(+e.target.value);
  envDirtyTimer = 0;
};
let naturalWeather=false,weatherClock=0;
const weatherSequence=["sunny","cloudy","rain","storm","rain","cloudy","fog","sunny"];
let weatherIndex=1;
$("wx").onchange = (e) => {naturalWeather=e.target.value==="auto";weatherClock=0;wxTgt=naturalWeather?WEATHER[weatherSequence[weatherIndex]]:WEATHER[e.target.value];envDirtyTimer=0;};
// [U10 m/s, fetch km, swell Hs m, swell Tp s, crest sharpness, weather]
const seaPresets={calm:[3,20,0.4,9,0.65,"sunny"],moderate:[9,150,1.5,11,0.8,"cloudy"],rough:[15,300,2.5,12,0.9,"rain"],storm:[25,800,4,14,1,"storm"]};
$("seaPreset").onchange=e=>{const p=seaPresets[e.target.value];if(!p)return;[u10Base,fetchKm,baseBig,swellTp,baseChop]=p;naturalWeather=false;wxTgt=WEATHER[p[5]];$("wx").value=p[5];$("u10").value=u10Base;$("fetch").value=fetchKm;$("big").value=baseBig;$("swellPeriod").value=swellTp;$("chop").value=baseChop;updateSeaOutputs();if(calibration){baseAmp=windSeaParams(u10Base,fetchKm*1000).hs;seaAmp=baseAmp;seaSwell=baseBig;seaChop=baseChop;resetCalibration();}};
let calibration=false,calX=0,calZ=0;
const gauge=new THREE.Group();
const pole=new THREE.Mesh(new THREE.CylinderGeometry(.16,.16,40,12),new THREE.MeshBasicMaterial({color:0xf4f4f4,fog:false}));gauge.add(pole);
for(let y=-20;y<=20;y++){const mark=new THREE.Mesh(new THREE.BoxGeometry(y%5===0?2.5:1,.12,.3),new THREE.MeshBasicMaterial({color:y===0?0x00ffcc:y%5===0?0xffaa33:0xffffff,fog:false}));mark.position.y=y;gauge.add(mark);}
gauge.visible=false;scene.add(gauge);
function resetCalibration(){calX=boat.state.x;calZ=boat.state.z;gauge.position.set(calX+12,0,calZ);ocean.resetWavePhases(calX,calZ);largestRange=0;diagnosticClock=2;}
$("calibration").onchange=e=>{calibration=e.target.checked;gauge.visible=calibration;if(calibration){setOnDeck(false);seaAmp=baseAmp;seaSwell=baseBig;seaChop=baseChop;resetCalibration();}};
$("resetCalibration").onclick=()=>{if(calibration){resetCalibration();workshopTime=0;}};
let workshopOpen=false,workshopTime=0,workshopView="overview",labModes=null;
function applyLab(){const mode=$("labMode").value;const val=(id,min,max,fallback)=>{const el=$(id),n=el.value.trim()===""?fallback:Number(el.value),v=THREE.MathUtils.clamp(Number.isFinite(n)?n:fallback,min,max);el.value=v;return v;};const cfg=mode==="baseline"?null:{mode,length:val("labLength",10,250,60),amplitude:val("labAmplitude",.1,12,3),steepness:val("labSteepness",0,.85,.65),direction:val("labDirection",0,360,0)*Math.PI/180};if(cfg||labModes)labModes=ocean.setLab(cfg,calX,calZ);$("labControls").hidden=!cfg;$("labReadout").textContent=labModes?`Primary period ${labModes[0].period.toFixed(2)} s · phase speed ${labModes[0].speed.toFixed(2)} m/s · group speed ${labModes[0].groupSpeed.toFixed(2)} m/s · primary height ${(2*labModes[0].amp).toFixed(1)} m · total steepness ${labModes.reduce((a,w)=>a+w.S,0).toFixed(3)}`:"Original directional spectrum";workshopTime=0;largestRange=0;diagnosticClock=2;}
for(const id of ["labMode","labLength","labAmplitude","labSteepness","labDirection"]){$(id).onchange=()=>{if(workshopOpen)applyLab();};}
const movedControls=[];
function moveWorkshopControls(ids,destination){for(const id of ids){const label=$(id).closest("label");const marker=document.createComment("workshop:"+id);label.before(marker);$(destination).append(label);movedControls.push([label,marker]);}}
function setWorkshop(open){
 if(open===workshopOpen)return;
 workshopOpen=open;document.body.classList.toggle("workshop-active",open);$("workshop").hidden=!open;
 if(open){document.body.classList.remove("immersive");$("restoreUi").hidden=true;moveWorkshopControls(["waveModel","seaPreset","u10","fetch","big","swellPeriod","chop","quality"],"workshopWaveControls");moveWorkshopControls(["wx","sun","windHeading","lightning","wetness","sceneReflections","microDetail","foamDetail"],"workshopAtmosphere");$("calibration").checked=true;$("calibration").dispatchEvent(new Event("change"));workshopTime=0;$("workshopPause").checked=false;applyLab();gauge.visible=$("workshopGauge").checked; $("closeWorkshop").focus();}
 else{if(labModes){ocean.setLab(null,boat.state.x,boat.state.z);labModes=null;}for(const [label,marker] of movedControls)marker.replaceWith(label);movedControls.length=0;$("calibration").checked=false;$("calibration").dispatchEvent(new Event("change"));$("workshopPause").checked=false;$("openWorkshop").focus();}
}
$("openWorkshop").onclick=()=>setWorkshop(true);
$("closeWorkshop").onclick=()=>setWorkshop(false);
$("workshopGauge").onchange=e=>{if(workshopOpen)gauge.visible=e.target.checked;};
document.querySelectorAll("[data-workshop-view]").forEach(b=>b.onclick=()=>{workshopView=b.dataset.workshopView;document.querySelectorAll("[data-workshop-view]").forEach(x=>x.classList.toggle("active",x===b));});
window.addEventListener("keydown",e=>{if(e.key==="Escape"&&workshopOpen)setWorkshop(false);});

let diagnosticClock=0,measuredSea={hs:0,range:0},largestRange=0;
let seaAmp=baseAmp,seaSwell=baseBig+WEATHER.cloudy[5],seaChop=baseChop,stormSpectrumMix=0;

// ---- Physical FFT ocean (GPU cascades + matching CPU physics field) ----
let u10Sea=u10Eff;
const currentSea=()=>({u10:u10Sea,fetchKm,windDir:headingRad,swellHs:Math.max(0,seaSwell),swellTp,swellDir:swellDirDeg*Math.PI/180});
let fftActive=false;
if(oceanMode.mode==="fft"){
  fftActive=ocean.attachRenderer(renderer,oceanCaps,currentSea(),maxAniso);
  if(!fftActive)oceanStatus.mode={mode:"legacy",reason:"FFT ocean failed to start"};
}
$("waveModel").value=fftActive?"fft":"hybrid";
applyWaveModel();
oceanStatus.agreement=()=>ocean.debugAgreement();
oceanStatus.triggerFreakWave=(tau)=>ocean.triggerFreakWave(tau);
oceanStatus.rogue=()=>ocean.rogueStatus;
const oceanLabel=()=>ocean.mode==="fft"?"Ocean FFT":`Ocean legacy (${oceanStatus.mode.mode==="legacy"?oceanStatus.mode.reason:"selected"})`;

// ---- Resize ----
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  boat.setSprayPixelScale(window.innerHeight*pr);
  ocean.rainUniforms.uAspect.value = camera.aspect;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();
refreshEnvironment();

// ---- Main Loop ----
let flash=0, thunderDelay=-1, stormClock=8;
let last = performance.now();
let acc = 0;
let cnt = 0;

function frame(now) {
  const wallDt=Math.max(0.0001,(now-last)/1000);
  const dt = runOptions.deterministic ? 1 / 60 : Math.min(wallDt, 0.1);
  last = now;

  if (cycSpd > 0) {
    setHour(hour + dt * cycSpd * 0.35);
    $("sun").value = hour.toFixed(1);
  }

  if(naturalWeather&&(weatherClock+=dt)>95){weatherClock=0;weatherIndex=(weatherIndex+1)%weatherSequence.length;wxTgt=WEATHER[weatherSequence[weatherIndex]];}
  for (let i = 0; i < 6; i++) { const rate=i<3?0.35:(wxTgt[i]>wxNow[i]?0.055:0.018); wxNow[i]+=(wxTgt[i]-wxNow[i])*(1-Math.exp(-dt*rate)); }
  ocean.uniforms.uCloud.value = wxNow[0];
  ocean.uniforms.uFogK.value = wxNow[1];
  ocean.uniforms.uRain.value = wxNow[2];
  ocean.uniforms.uWindStrength.value=windSpeed*(0.6+wxNow[2]*0.6);
  flash*=Math.exp(-dt*13);
  if(!$('lightning').checked){flash=0;thunderDelay=-1;}
  if($('lightning').checked && wxNow[2]>0.85 && wxNow[0]>0.94){stormClock-=dt;if(stormClock<=0){flash=0.65+Math.random()*0.35;thunderDelay=1+Math.random()*5;stormClock=12+Math.random()*25;}}
  if(thunderDelay>=0){thunderDelay-=dt;if(thunderDelay<0)audio.thunder();}
  ocean.uniforms.uFlash.value=flash;

  const dayFactor = Math.min(
    1,
    Math.max(0, (ocean.uniforms.uSun.value.y + 0.08) / 0.38),
  );

  ocean.rainUniforms.uTint.value.set(
    0.08 + 0.6 * dayFactor,
    0.09 + 0.65 * dayFactor,
    0.11 + 0.7 * dayFactor,
  );
  ocean.rainMesh.visible = wxNow[2] > 0.01;

  envDirtyTimer -= dt;
  if (envDirtyTimer <= 0) {
    envDirtyTimer = activeQuality==='low'?6:activeQuality==='high'?1.5:3;
    gpuTimer.begin("environment");
    refreshEnvironment();
    gpuTimer.end("environment");
  }

  driftT += dt * windSpeed * 0.2;
  const wob = (a, b, c, p) =>
    (Math.sin(driftT * a + p) +
      Math.sin(driftT * b + p * 2.3) +
      Math.sin(driftT * c + p * 0.7)) /
    3;

  ocean.uniforms.uRot.value.set(1, 0); // fixed wave headings preserve phase continuity
  const explicitStorm=$("seaPreset").value==="storm";
  // Wind drives the sea: weather and gusts modulate U10, the growth laws give Hs and Tp.
  const steady=calibration||explicitStorm;
  u10Eff=steady?u10Base:u10Base*wxNow[3]*(1+wob(0.09,0.047,0.131,1.3)*0.15*vari);
  windSea=windSeaParams(u10Eff,fetchKm*1000);
  baseAmp=windSea.hs;
  windSpeed=Math.max(0.05,u10Eff/9);
  const stormTarget=THREE.MathUtils.smoothstep(u10Eff,14,24);
  stormSpectrumMix+=(stormTarget-stormSpectrumMix)*(1-Math.exp(-dt*.14));
  ocean.setStormMix(stormSpectrumMix,Math.min(1,Math.max(0,seaChop)));
  const targetAmp=Math.max(0.05,windSea.hs);
  const targetSwell=steady?baseBig:Math.max(0,baseBig+wxNow[5]);
  seaAmp+=(targetAmp-seaAmp)*(1-Math.exp(-dt*(explicitStorm?.24:.12)));
  seaSwell+=(targetSwell-seaSwell)*(1-Math.exp(-dt*(explicitStorm?.18:.06)));
  u10Sea+=(u10Eff-u10Sea)*(1-Math.exp(-dt*(explicitStorm?.24:.12)));
  ocean.setSea(currentSea());
  windPeakL+=(windSea.peakWavelength-windPeakL)*(1-Math.exp(-dt*.12));
  swellPeakL+=(swellWavelength(swellTp)-swellPeakL)*(1-Math.exp(-dt*.06));
  ocean.setLegacyPeaks(windPeakL,swellPeakL);
  seaChop+=((calibration?baseChop:baseChop*wxNow[4])-seaChop)*(1-Math.exp(-dt*0.2));
  ocean.uniforms.uAmp.value=seaAmp;
  ocean.uniforms.uBig.value=seaSwell;
  ocean.uniforms.uChop.value=ocean.limitChop(Math.min(1,Math.max(0,seaChop)),seaAmp,seaSwell);

  // Floating origin rebase when boat drifts > 400m from local origin
  if (Math.hypot(boat.state.x, boat.state.z) > 400) {
    const rx = boat.state.x;
    const rz = boat.state.z;
    if(calibration){calX-=rx;calZ-=rz;gauge.position.x-=rx;gauge.position.z-=rz;}
    boat.rebaseOrigin(rx, rz);
    ocean.rebaseOrigin(rx, rz);
    camTarget.x -= rx;
    camTarget.z -= rz;
    camera.position.x-=rx;camera.position.z-=rz;
    if (waypoint) {
      waypoint.x -= rx;
      waypoint.z -= rz;
    }
  }

  const waveDt=workshopOpen&&$("workshopPause").checked?0:dt;
  if(workshopOpen)workshopTime+=waveDt;
  gpuTimer.begin("waves");
  ocean.updateWaves(waveDt, calibration?calX:boat.state.x, calibration?calZ:boat.state.z);
  gpuTimer.end("waves");

  const fwdKey = keys.KeyW || keys.ArrowUp ? 1 : 0;
  const revKey = keys.KeyS || keys.ArrowDown ? 1 : 0;
  const leftKey = keys.KeyA || keys.ArrowLeft ? 1 : 0;
  const rightKey = keys.KeyD || keys.ArrowRight ? 1 : 0;
  if(!(workshopOpen&&$("workshopPause").checked))boat.step(dt,{throttle:fwdKey-revKey*0.55,steer:leftKey-rightKey,manual:!!(fwdKey||revKey||leftKey||rightKey),waypoint:null,towTarget:null},dayFactor,windSpeed*(1+wxNow[2]*0.8));
  if(onDeck){
    boat.root.updateMatrixWorld(true);
    deckPos.set(0,DECK_BOUNDS.floorY+1.65,9.3);
    const comfort=+$("comfort").value;
    deckDir.set(Math.sin(deckYaw)*Math.cos(deckPitch),Math.sin(deckPitch),Math.cos(deckYaw)*Math.cos(deckPitch));
    deckLook.copy(deckPos).addScaledVector(deckDir,20);
    boat.hullGroup.localToWorld(deckPos);boat.hullGroup.localToWorld(deckLook);
    deckDir.copy(deckLook).sub(deckPos).normalize();
    viewDir.set(Math.sin(deckYaw+boat.state.h)*Math.cos(deckPitch),Math.sin(deckPitch),Math.cos(deckYaw+boat.state.h)*Math.cos(deckPitch));
    deckDir.lerp(viewDir,comfort).normalize();
    deckUp.set(0,1,0).transformDirection(boat.hullGroup.matrixWorld).lerp(worldUp,comfort).normalize();
    camera.position.copy(deckPos);camera.up.copy(deckUp);camera.lookAt(deckLook.copy(deckPos).addScaledVector(deckDir,20));cameraReset=false;
  }else{
    if(cinematic)yaw+=dt*0.025;
    const k=1-Math.exp(-dt*4);
    dist+=(targetDist-dist)*k;pitch+=(targetPitch-pitch)*k;
    if($("fol").checked){camTarget.x+=(boat.state.x-camTarget.x)*k;camTarget.z+=(boat.state.z-camTarget.z)*k;camTarget.y+=(boat.state.y+lookY-camTarget.y)*k;}
    const x=camTarget.x+dist*Math.cos(pitch)*Math.sin(yaw),z=camTarget.z+dist*Math.cos(pitch)*Math.cos(yaw);
    camera.position.set(x,Math.max(ocean.getWaveHeight(x,z)+(camPreset==="water"?0.45:1.8),camTarget.y+dist*Math.sin(pitch)),z);camera.up.set(0,1,0);camera.lookAt(camTarget);
  }
  if(calibration){const view=workshopOpen?workshopView:"overview";const offsets=view==="side"?[80,12,0]:view==="water"?[38,2.5,25]:[65,23,75];camera.position.set(calX+offsets[0],offsets[1],calZ+offsets[2]);camera.up.set(0,1,0);camera.lookAt(calX,0,calZ);}
  ocean.dome.position.copy(camera.position);

  // Sync directional + hemisphere light + boat shadow camera + matched fog
  const sunY = ocean.uniforms.uSun.value.y;
  const dk = Math.min(1, Math.max(0, (sunY + 0.03) / 0.11));
  const ovc = Math.min(1, Math.max(0, (wxNow[0] - 0.4) / 0.6));
  const mUp = Math.min(1, Math.max(0, ocean.uniforms.uMoon.value.y / 0.15));
  const sw = Math.min(1, Math.max(0, sunY / 0.4));

  const lightDir = dk > 0.02 ? ocean.uniforms.uSun.value : ocean.uniforms.uMoon.value;
  keyLight.target.position.set(boat.state.x, boat.state.y, boat.state.z);
  keyLight.position
    .copy(lightDir)
    .multiplyScalar(65)
    .add(keyLight.target.position);

  keyLight.intensity =
    dk * 2.9 * (1 - 0.82 * ovc) * (1 - 0.78 * wxNow[1]) +
    (1 - dk) * mUp * 0.45 * (1 - 0.7 * ovc);
  if (dk > 0.02) {
    keyLight.color.setRGB(1, 0.52 + 0.43 * sw, 0.24 + 0.62 * sw);
  } else {
    keyLight.color.setRGB(0.55, 0.65, 1);
  }

  hemiLight.intensity = 0.1 + 0.8 * dayFactor * (1 - 0.28 * ovc)+flash*2.5;

  const fogLum = (0.06 + 0.94 * dayFactor) * (1 - 0.38 * wxNow[2]);
  sceneFog.color.setRGB(0.52 * fogLum, 0.58 * fogLum, 0.64 * fogLum);
  sceneFog.density = 1 / Math.max(32, 270 - 220 * wxNow[1]);

  audio.update(dt, {
    amp: Math.hypot(seaAmp,seaSwell),
    rain: wxNow[2],
    wind: windSpeed * (0.6 + wxNow[0] * 0.5 + wxNow[2] * 0.7),
    boatState: boat.state,
    engineMode: boat.systems.engine,
  });

  gpuTimer.begin("reflection");
  renderWaterReflection();
  gpuTimer.end("reflection");
  gpuTimer.begin("scene");
  renderer.render(scene, camera);
  gpuTimer.end("scene");
  gpuTimer.poll();
  oceanStatus.frame++;

  // HUD & Adaptive Resolution
  acc += wallDt;
  cnt++;
  diagnosticClock+=dt;if(diagnosticClock>=2){diagnosticClock=0;measuredSea=ocean.measureSea(calibration?calX:boat.state.x,calibration?calZ:boat.state.z);largestRange=Math.max(largestRange,measuredSea.range);}
  if (cnt % 6 === 0) {
    const kts = Math.hypot(boat.state.vx, boat.state.vz) * 1.944;
    const modeTag = Math.abs(boat.state.throttle)>0.08?"UNDERWAY":"ADRIFT";
    $("bt").textContent =
      `${modeTag} · ${kts.toFixed(1)} kn · pitch ${(boat.state.pitch * 57.3).toFixed(1)}° · roll ${(boat.state.roll * 57.3).toFixed(1)}°${boat.state.deckWash>0.12?" · deck awash":""}`;
    const wx = Math.round(boat.state.worldX + boat.state.x);
    const wz = Math.round(boat.state.worldZ + boat.state.z);
    if(workshopOpen){$("workshopTarget").textContent=(labModes?Math.sqrt(8*labModes.reduce((s,w)=>s+w.amp*w.amp,0)):Math.hypot(seaAmp,seaSwell)).toFixed(1)+" m";$("workshopHs").textContent=measuredSea.hs.toFixed(1)+" m";$("workshopRange").textContent=measuredSea.range.toFixed(1)+" m";$("workshopMax").textContent=largestRange.toFixed(1)+" m";$("workshopTime").textContent=Math.floor(workshopTime)+" s";}
    $("waveStats").textContent=`Sampled Hs ${measuredSea.hs.toFixed(1)} m · surface range ${measuredSea.range.toFixed(1)} m · session max ${largestRange.toFixed(1)} m`;
    $("pos").textContent = `Estimated Hs ${Math.hypot(seaAmp,seaSwell).toFixed(1)} m · drift ${wx} m, ${wz} m`;
    updateSeaReadout();
    const rogue = ocean.rogueStatus;
    if (rogue.active && rogue.crest > 0.3) $("bt").textContent += ` · ⚠ freak wave ${rogue.peakCrest.toFixed(1)} m crest ${rogue.tau < 0 ? `in ${(-rogue.tau).toFixed(0)} s` : "passing"} (${rogue.distance.toFixed(0)} m)`;
  }
  if (cnt === 45) {
    const avg = acc / cnt;
    if(qualityMode==="auto"){
      if(avg>0.027){slowWindows++;fastWindows=0;}else if(avg<0.015){fastWindows++;slowWindows=0;}else{slowWindows=fastWindows=0;}
      if(slowWindows>=3){slowWindows=0;if(pr>0.75){pr=Math.max(0.75,pr-0.15);renderer.setPixelRatio(pr);resize();}else if(activeQuality!=="low")applyQuality(activeQuality==="high"?"medium":"low");}
      if(fastWindows>=8){fastWindows=0;if(pr<maxPR){pr=Math.min(maxPR,pr+0.1);renderer.setPixelRatio(pr);resize();}else if(activeQuality==="low")applyQuality("medium");}
    }
    $("fps").textContent = `${Math.round(1 / avg)} fps · ${activeQuality} · res ${pr.toFixed(2)}×`;
    $("gpu").textContent = `${oceanLabel()} · ${gpuTimer.summary()}`;
    acc = 0;
    cnt = 0;
  }

  // Deterministic capture: hold the final frame on screen for screenshots.
  if (runOptions.frames && oceanStatus.frame >= runOptions.frames) {
    $("gpu").textContent = `${oceanLabel()} · capture ${runOptions.scenario || "default"} frame ${oceanStatus.frame}`;
    oceanStatus.captureDone = true;
    return;
  }
  requestAnimationFrame(frame);
}

// Fixed sea, weather and time of day with smoothed state snapped to target.
function applyScenario(name) {
  const sc = SCENARIOS[name];
  if (!sc) return;
  cycSpd = 0; $("cyc").value = 0;
  $("seaPreset").value = sc.sea; $("seaPreset").dispatchEvent(new Event("change"));
  $("wx").value = sc.wx; $("wx").dispatchEvent(new Event("change"));
  setHour(sc.hour); $("sun").value = sc.hour;
  wxNow.splice(0, 6, ...wxTgt);
  const storm = sc.sea === "storm";
  u10Eff = storm ? u10Base : u10Base * wxNow[3];
  windSea = windSeaParams(u10Eff, fetchKm * 1000);
  baseAmp = windSea.hs;
  stormSpectrumMix = THREE.MathUtils.smoothstep(u10Eff, 14, 24);
  seaAmp = Math.max(0.05, windSea.hs);
  seaSwell = storm ? baseBig : Math.max(0, baseBig + wxNow[5]);
  seaChop = baseChop * wxNow[4];
  windPeakL = windSea.peakWavelength; swellPeakL = swellWavelength(swellTp);
  ocean.setLegacyPeaks(windPeakL, swellPeakL);
  u10Sea = u10Eff;
  ocean.setSea(currentSea(), true);
  envDirtyTimer = 0;
}
if (runOptions.scenario) applyScenario(runOptions.scenario);
$("gpu").textContent = oceanLabel();

requestAnimationFrame(frame);
