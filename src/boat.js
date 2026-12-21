import * as THREE from "three";
import { immersionForce, signedDrag, hullFroth } from "./hydrodynamics.js?v=0.16.0";
import {
  BOAT_DIMS,
  DECK_BOUNDS,
  buildTrawlerModel,
  createGlowTexture,
} from "./boatModel.js?v=0.16.0";

export { BOAT_DIMS, DECK_BOUNDS };

const SAMPLE_PTS = [
  [-0.36 * BOAT_DIMS.B, -0.42 * BOAT_DIMS.L],
  [0, -0.42 * BOAT_DIMS.L],
  [0.36 * BOAT_DIMS.B, -0.42 * BOAT_DIMS.L],
  [-0.45 * BOAT_DIMS.B, -0.15 * BOAT_DIMS.L],
  [0, -0.15 * BOAT_DIMS.L],
  [0.45 * BOAT_DIMS.B, -0.15 * BOAT_DIMS.L],
  [-0.45 * BOAT_DIMS.B, 0.15 * BOAT_DIMS.L],
  [0, 0.15 * BOAT_DIMS.L],
  [0.45 * BOAT_DIMS.B, 0.15 * BOAT_DIMS.L],
  [-0.32 * BOAT_DIMS.B, 0.42 * BOAT_DIMS.L],
  [0, 0.42 * BOAT_DIMS.L],
  [0.32 * BOAT_DIMS.B, 0.42 * BOAT_DIMS.L],
];

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createBoatSystem(scene, ocean, maxAnisotropy = 4) {
  const root = new THREE.Group();
  const glowTex = createGlowTexture();
  const model = buildTrawlerModel(glowTex, maxAnisotropy);
  const {
    hullGroup,
    mats,
    radarPivot,
    radarBar,
    glassMat,
    hullPatchGroup,
    navLights,
    deckLamp,
    deckLampGlow,
    searchlightCone,
    searchlightMat,
    stackExhaustLocal,
  } = model;

  root.add(hullGroup);
  scene.add(root);

  // ---- Bow Spray & Exhaust Smoke Particles (pool-based, zero GC) ----
  const SPRAY_N = 2200;
  const sprayPos = new Float32Array(SPRAY_N * 3);
  const sprayVel = new Float32Array(SPRAY_N * 3);
  const sprayLife = new Float32Array(SPRAY_N);
  const sprayMaxLife = new Float32Array(SPRAY_N);
  const sprayAlpha = new Float32Array(SPRAY_N);
  const spraySize = new Float32Array(SPRAY_N);
  const spraySeed = new Float32Array(SPRAY_N);
  const sprayKind = new Float32Array(SPRAY_N);
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute("position", new THREE.BufferAttribute(sprayPos, 3));
  sprayGeo.setAttribute("aAlpha", new THREE.BufferAttribute(sprayAlpha, 1));
  sprayGeo.setAttribute("aSize", new THREE.BufferAttribute(spraySize, 1));
  sprayGeo.setAttribute("aSeed", new THREE.BufferAttribute(spraySeed, 1));
  sprayGeo.setAttribute("aKind", new THREE.BufferAttribute(sprayKind, 1));
  const sprayPoints = new THREE.Points(
    sprayGeo,
    new THREE.ShaderMaterial({
      uniforms: {
        uTint: { value: new THREE.Color(0xdcf0f8) },
        uLight: { value: 1 },
        uPixelScale: { value: 350 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.7) },
        uSunCol: { value: new THREE.Color(1, 0.95, 0.88) },
        uLampPos: { value: new THREE.Vector3() },
        uLampCol: { value: new THREE.Vector3() },
        uFlash: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float aAlpha, aSize, aSeed, aKind;
        uniform float uPixelScale;
        varying float vAlpha, vSeed, vKind;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vec4 mv = viewMatrix * wp;
          gl_Position = projectionMatrix * mv;
          float maxPx = mix(11.0, 128.0, aKind);
          float minPx = mix(1.5, 2.5, aKind);
          gl_PointSize = clamp(aSize * uPixelScale / max(1.0, -mv.z), minPx, maxPx);
          vAlpha = aAlpha;
          vSeed = aSeed;
          vKind = aKind;
          vWorldPos = wp.xyz;
        }
      `,
      fragmentShader: `
        uniform vec3 uTint, uSunDir, uSunCol, uLampPos, uLampCol;
        uniform float uLight, uFlash;
        varying float vAlpha, vSeed, vKind;
        varying vec3 vWorldPos;

        float pHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float pNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(pHash(i), pHash(i + vec2(1.0, 0.0)), f.x),
            mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float pFbm(vec2 p) {
          return pNoise(p) * 0.62 + pNoise(p * 2.15 + 5.3) * 0.38;
        }

        void main() {
          if (vAlpha < 0.005) discard;
          vec2 q = gl_PointCoord - 0.5;
          float cs = cos(vSeed), sn = sin(vSeed);
          vec2 rq = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);

          float a = 0.0;
          float glint = 0.0;
          if (vKind < 0.5) {
            // Crisp ballistic water droplet with subtle vertical stretch and specular glint
            vec2 dq = vec2(rq.x * 1.18, rq.y * 0.88);
            float r = length(dq) * 2.0;
            a = (1.0 - smoothstep(0.45, 0.96, r)) * vAlpha;
            glint = pow(max(0.0, 1.0 - length(q + vec2(0.14, 0.16)) * 3.4), 3.0);
          } else {
            // Volumetric irregular wispy mist cloud (no circular Gaussian dot)
            vec2 off = vec2(vSeed * 3.1, vSeed * 1.7);
            float w1 = pFbm(rq * 3.6 + off);
            float w2 = pNoise(rq * 6.8 - off * 0.7);
            float r = length(rq * vec2(0.92, 1.12)) * 2.0;
            float warpedR = r + (w1 - 0.5) * 0.52;
            float cloud = (1.0 - smoothstep(0.18, 0.98, warpedR)) * (0.48 + 0.52 * w1) * (0.72 + 0.28 * w2);
            a = cloud * vAlpha * 0.46;
            glint = w1 * 0.18;
          }
          if (a < 0.006) discard;

          // Physical lighting: sky ambient + Mie forward sun backlighting + boat deck lamp
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fwd = pow(max(0.0, dot(-V, normalize(uSunDir))), 3.5);
          vec3 lit = uTint * uLight * (0.72 + 0.32 * glint)
                   + uSunCol * (fwd * mix(0.65, 0.48, vKind) + glint * 0.55 * mix(1.0, 0.2, vKind))
                   + vec3(0.18, 0.25, 0.38) * uFlash;

          vec3 toLamp = uLampPos - vWorldPos;
          float lDist = length(toLamp);
          if (lDist < 34.0 && dot(uLampCol, uLampCol) > 0.0001) {
            float atten = 1.0 / (1.0 + lDist * lDist * 0.055);
            lit += uLampCol * atten * mix(0.85, 0.65, vKind);
          }

          gl_FragColor = vec4(lit, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  sprayPoints.frustumCulled = false;
  scene.add(sprayPoints);

  let sprayCursor = 0;
  function emitSpray(x, y, z, vx, vy, vz, life = 1.0, kind = -1) {
    const i = sprayCursor;
    sprayCursor = (sprayCursor + 1) % SPRAY_N;
    const isMist = kind < 0 ? (Math.random() < 0.34 ? 1 : 0) : (kind > 0.5 ? 1 : 0);
    const totalLife = isMist ? life * (1.05 + Math.random() * 0.45) : life * (0.75 + Math.random() * 0.35);
    sprayPos[i * 3] = x;
    sprayPos[i * 3 + 1] = y;
    sprayPos[i * 3 + 2] = z;
    sprayVel[i * 3] = vx;
    sprayVel[i * 3 + 1] = vy;
    sprayVel[i * 3 + 2] = vz;
    sprayLife[i] = totalLife;
    sprayMaxLife[i] = totalLife;
    sprayKind[i] = isMist;
    spraySeed[i] = Math.random() * Math.PI * 2;
    spraySize[i] = isMist ? (0.58 + Math.random() * 0.72) : (0.045 + Math.random() * 0.11);
    sprayAlpha[i] = 0.01;
  }

  const SMOKE_N = 36;
  const smokePos = new Float32Array(SMOKE_N * 3);
  const smokeVel = new Float32Array(SMOKE_N * 3);
  const smokeLife = new Float32Array(SMOKE_N);
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute("position", new THREE.BufferAttribute(smokePos, 3));
  const smokeMat = new THREE.PointsMaterial({
    map: glowTex,
    color: 0x3b3e42,
    size: 1.9,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  scene.add(smokePoints);

  let smokeCursor = 0;
  let smokeTimer = 0;
  const _stackWorld = new THREE.Vector3();
  const _lampWorld = new THREE.Vector3();

  // Permanently operational vessel; condition switching removed.
  const systems = Object.freeze({engine:"repaired",bilge:"repaired",lights:"full",radar:"working"});

  function applySystemsVisuals() {
    hullPatchGroup.visible = systems.bilge === "patched";
    const worn=systems.bilge==='flooded'?1:systems.bilge==='patched'?0.55:0.15;
    mats.outerHull.color.setRGB(1-worn*0.25,1-worn*0.30,1-worn*0.35);
    mats.outerHull.roughness=0.65+worn*0.3;
    mats.cabinSteel.color.setRGB(1-worn*0.14,1-worn*0.18,1-worn*0.23);
    mats.deckPlanks.roughness=0.72+worn*0.25;
    radarPivot.rotation.z = systems.radar === "broken" ? 0.26 : 0;
    smokeMat.color.setHex(systems.engine === "sputter" ? 0x2a2d30 : 0x7b8690);
    smokeMat.opacity = systems.engine === "sputter" ? 0.55 : 0.22;
  }
  applySystemsVisuals();

  // ---- Physics State ----
  const state = {
    x: 0,
    z: 0,
    worldX: 0,
    worldZ: 0,
    vx: 0,
    vz: 0,
    h: 2.15,
    vh: 0,
    spd: 0,
    y: 0,
    vy: 0,
    pitch: 0,
    vp: 0,
    roll: 0,
    vr: 0,
    slam: 0,
    throttle: 0,
    deckWash:0,
  };

  const wake = [];
  let wakeT = 0;
  let flickerT = 0;
  let bowRippleCooldown = 0;
  let sprayBudget=0,spindriftBudget=0,deckClock=0;
  let frothClock=0;const frothSites=[...[-.43,-.32,-.19,-.04,.12,.26,.40].flatMap(t=>[[-1,t],[1,t]]),[0,-.51],[0,.51]];
  const frothSample={};
  const washPoint=new THREE.Vector3(),washSample={h:0,nx:0,ny:1,nz:0,vx:0,vy:0,vz:0,compression:0};
  const washSites=[[-2.55,3.0],[2.55,3.0],[-2.55,6.0],[2.55,6.0],[-2.25,9.4],[2.25,9.4]];
  const deckBaseRoughness=()=>systems.bilge==='flooded'?0.97:systems.bilge==='patched'?0.86:0.7575;
  let wasBowAirborne = false;
  const _wf = { h: 0, nx: 0, ny: 1, nz: 0, vx: 0, vy: 0, vz: 0 };

  function rebaseOrigin(dx, dz) {
    state.x -= dx;
    state.z -= dz;
    state.worldX += dx;
    state.worldZ += dz;
    for (let i = 0; i < wake.length; i++) {
      wake[i].x -= dx;
      wake[i].z -= dz;
    }
    for (let i = 0; i < SPRAY_N; i++) {
      if (sprayLife[i] > 0) {
        sprayPos[i * 3] -= dx;
        sprayPos[i * 3 + 2] -= dz;
      }
    }
    for (let i = 0; i < SMOKE_N; i++) {
      if (smokeLife[i] > 0) {
        smokePos[i * 3] -= dx;
        smokePos[i * 3 + 2] -= dz;
      }
    }
  }

  function step(dt, input, dayFactor, windStrength) {
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    const hdt = dt / steps;
    const s = state;
    const { L, B } = BOAT_DIMS;

    const engineCap =
      systems.engine === "repaired"
        ? 1.0
        : systems.engine === "sputter"
          ? 0.42
          : 0.0;

    let thr = input.throttle * engineCap;
    let st = input.steer;

    if (systems.engine === "sputter" && Math.abs(thr) > 0.05) {
      const sput =
        Math.sin(ocean.uniforms.uTime.value * 9.5) *
        Math.sin(ocean.uniforms.uTime.value * 3.7);
      if (sput > 0.45) thr *= 0.25;
    }

    if (input.waypoint && engineCap > 0 && !input.manual) {
      const dx = input.waypoint.x - s.x;
      const dz = input.waypoint.z - s.z;
      const distWp = Math.hypot(dx, dz);
      if (distWp < 4.5) {
        input.onWaypointReached?.();
      } else {
        const desiredH = Math.atan2(-dx, -dz);
        const errH = wrapAngle(desiredH - s.h);
        st = Math.max(-1, Math.min(1, errH * 2.2));
        const align = Math.max(0.2, Math.cos(errH));
        thr = Math.min(1, distWp / 22) * align * engineCap;
      }
    }

    if (input.towTarget) {
      const dx = input.towTarget.x - s.x;
      const dz = input.towTarget.z - s.z;
      const pullDist = Math.hypot(dx, dz);
      if (pullDist > 0.4) {
        const desiredH = Math.atan2(-dx, -dz);
        const errH = wrapAngle(desiredH - s.h);
        st = Math.max(-1, Math.min(1, errH * 2.8));
        thr = Math.min(1.4, pullDist / 12);
      }
    }

    s.throttle = thr;
    s.spd += (thr * 7.6 - s.spd) * Math.min(1, dt * 0.55);

    const listBias =
      systems.bilge === "flooded" ? 0.095 : systems.bilge === "patched" ? 0.032 : 0;
    const draftOffset =
      systems.bilge === "flooded" ? 0.26 : systems.bilge === "patched" ? 0.42 : 0.54;

    const windX = ocean.uniforms.uWind.value.x * windStrength;
    const windZ = ocean.uniforms.uWind.value.y * windStrength;

    // Reduced-order hydrostatics: normalized distributed displacement forces.
    // Added-mass/inertia parameters are approximate, pending hull calibration.
    const draft=systems.bilge==="flooded"?1.85:systems.bilge==="patched"?1.55:1.4;
    const inertiaPitch=BOAT_DIMS.L**2/12*1.35;
    const inertiaRoll=BOAT_DIMS.B**2/12*2.8;
    let frameSlam = 0;
    let localWaterSpeed=0;

    for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
      const cyh = Math.cos(s.h);
      const syh = Math.sin(s.h);
      const fx = -syh;
      const fz = -cyh;
      const rx = cyh;
      const rz = -syh;

      let hSum = 0,
        hMax = -1e9,
        bowWaveH = 0,
        bowWaveVy = 0,
        wVySum = 0,
        wVxSum = 0,
        wVzSum = 0,
        nXSum = 0,
        nYSum = 0,
        nZSum = 0;
      let forceY=0,pitchMoment=0,rollMoment=0,yawTorqueSum=0,wetFraction=0;

      for (let i = 0; i < SAMPLE_PTS.length; i++) {
        const [lx, lz] = SAMPLE_PTS[i];
        const wx = s.x + lx * rx - lz * fx;
        const wz = s.z + lx * rz - lz * fz;
        const wf = ocean.sampleWaveField(wx, wz, _wf, 3);

        hSum += wf.h;
        if (wf.h > hMax) hMax = wf.h;
        if (i < 3) {
          bowWaveH += wf.h / 3;
          bowWaveVy += wf.vy / 3;
        }
        wVySum += wf.vy;
        wVxSum += wf.vx;
        wVzSum += wf.vz;
        nXSum += wf.nx;
        nYSum += wf.ny;
        nZSum += wf.nz;

        const pointY=s.y-Math.sin(s.pitch)*lz+Math.sin(s.roll)*lx;
        const pointVy=s.vy-Math.cos(s.pitch)*s.vp*lz+Math.cos(s.roll)*s.vr*lx;
        const depth=draft+draftOffset+wf.h-pointY;
        const ratio=Math.max(0,Math.min(2.6,depth/draft));
        wetFraction+=Math.min(1,ratio)/SAMPLE_PTS.length;
        const force=immersionForce(depth,draft,wf.vy-pointVy)/SAMPLE_PTS.length;
        forceY+=force;pitchMoment-=lz*force;rollMoment+=lx*force;

        const localSway = wf.vx * rx + wf.vz * rz;
        yawTorqueSum += localSway * (-lz / L);
      }

      const invN = 1 / SAMPLE_PTS.length;
      const meanWaveH = hSum * invN;
      const meanFlowVy = wVySum * invN;
      const meanFlowVx = wVxSum * invN;
      const meanFlowVz = wVzSum * invN;
      localWaterSpeed=Math.hypot(s.vx-meanFlowVx,s.vz-meanFlowVz);

      const wnLen = Math.hypot(nXSum, nYSum, nZSum) || 1;
      const wnx = nXSum / wnLen;
      const wny = nYSum / wnLen;
      const wnz = nZSum / wnLen;

      const ay=forceY-9.81;
      // Track bow height & downward impact velocity for authentic bow splashdowns
      const bowY = s.y + Math.sin(s.pitch) * (L * 0.42);
      const bowVy = s.vy + Math.cos(s.pitch) * s.vp * (L * 0.42);
      const bowClearance = bowY - bowWaveH;
      const bowRelImpact = bowWaveVy - bowVy; // > 0 when bow slams down into rising wave face

      if (bowClearance > 0.55) {
        wasBowAirborne = true;
      } else if (bowClearance < 0.25 && bowRelImpact > 0.75) {
        const bonus = wasBowAirborne ? 1.45 : 1.0;
        const impact = Math.min(1, ((bowRelImpact - 0.75) / 2.8) * bonus);
        frameSlam = Math.max(frameSlam, impact);
        if (bowClearance < 0.05) wasBowAirborne = false;
      }

      const ap=pitchMoment/inertiaPitch-s.vp*0.3;
      const ar=rollMoment/inertiaRoll-s.vr*(0.35+0.28*Math.abs(s.vr))+listBias*0.9-s.vh*Math.abs(s.spd)*0.03;

      s.vy += ay * hdt;
      s.vp += ap * hdt;
      s.vr += ar * hdt;

      const surgeV = s.vx * fx + s.vz * fz;
      const swayV = s.vx * rx + s.vz * rz;
      const waterSurge = meanFlowVx * fx + meanFlowVz * fz;
      const waterSway = meanFlowVx * rx + meanFlowVz * rz;

      const windSurge = (windX * fx + windZ * fz) * 0.2;
      const windSway = (windX * rx + windZ * rz) * 0.3;

      const slopeSurge = (wnx * fx + wnz * fz) * 9.81 * 0.55;
      const slopeSway = (wnx * rx + wnz * rz) * 9.81 * 0.55;

      const accelSurge =
        (s.spd - surgeV) * (engineCap > 0 || input.towTarget ? 1.25 : 0.26) +
        signedDrag(waterSurge-surgeV,0.55,0.08)*wetFraction +
        windSurge +
        slopeSurge*wetFraction -
        surgeV * 0.06;
      const accelSway =
        signedDrag(waterSway-swayV,1.5,0.22)*wetFraction + windSway + slopeSway*wetFraction - swayV * 0.18;

      const newSurge = surgeV + accelSurge * hdt;
      const newSway = swayV + accelSway * hdt;
      s.vx = newSurge * fx + newSway * rx;
      s.vz = newSurge * fz + newSway * rz;

      const canSteer = engineCap > 0 || !!input.towTarget;
      const speedFactor = input.towTarget
        ? 1
        : Math.max(0.35, Math.min(1, Math.abs(surgeV) / 2.5));
      const revSign = !input.towTarget && surgeV < -0.35 ? -1 : 1;
      const weathervane = (windX * rx + windZ * rz) * 0.05;
      const targetYawRate =
        (canSteer ? st * 0.38 * speedFactor * revSign : 0) +
        yawTorqueSum * invN * 0.12 +
        weathervane;
      s.vh += (targetYawRate - s.vh) * Math.min(1, hdt * 2.3);

      s.x += s.vx * hdt;
      s.z += s.vz * hdt;
      s.h += s.vh * hdt;
      s.y += s.vy * hdt;
      // Emergency numerical guard only, well below the normal displacement range.
      if(s.y<meanWaveH-6){s.y=meanWaveH-6;s.vy=Math.max(0,s.vy);}
      s.pitch += s.vp * hdt;
      s.roll += s.vr * hdt;

      if (s.pitch > 0.85) {
        s.pitch = 0.85;
        if (s.vp > 0) s.vp = 0;
      }
      if (s.pitch < -0.85) {
        s.pitch = -0.85;
        if (s.vp < 0) s.vp = 0;
      }
      if (s.roll > 1.05) {
        s.roll = 1.05;
        if (s.vr > 0) s.vr = 0;
      }
      if (s.roll < -1.05) {
        s.roll = -1.05;
        if (s.vr < 0) s.vr = 0;
      }
    }

    s.slam += (frameSlam - s.slam) * Math.min(1, dt * 8);
    root.position.set(s.x, s.y, s.z);
    root.rotation.set(s.pitch, s.h, s.roll, "YXZ");

    if (systems.radar === "working") {
      radarBar.rotation.y += dt * 2.6;
    }

    // ---- Lighting & Atmosphere on Boat ----
    flickerT += dt;
    const nightAmt = 1 - dayFactor;
    let lampMul = 1.0;
    if (systems.lights === "flicker") {
      const f =
        Math.sin(flickerT * 19.3) * Math.sin(flickerT * 7.1) +
        Math.sin(flickerT * 31.7) * 0.4;
      lampMul = f > 0.65 ? 0.18 : 0.72;
    } else if (systems.lights === "warm") {
      lampMul = 1.0;
    } else {
      lampMul = 1.35;
    }

    const activeGlow = (0.18 + 0.82 * nightAmt) * lampMul;
    deckLamp.intensity = activeGlow * 18.0;
    deckLampGlow.material.opacity = Math.min(0.95, activeGlow * 0.9);
    glassMat.emissiveIntensity = activeGlow * 0.85;
    for (const n of navLights) {
      n.glow.material.opacity = 0.25 + 0.75 * nightAmt;
    }
    searchlightCone.visible = systems.lights === "full" && nightAmt > 0.2;
    if (searchlightCone.visible) {
      searchlightMat.uniforms.uOpacity.value = 0.06 + 0.14 * nightAmt;
    }

    deckLamp.getWorldPosition(_lampWorld);
    ocean.uniforms.uLampPos.value.copy(_lampWorld);
    const waterLampStr = activeGlow * 1.5;
    ocean.uniforms.uLampCol.value.set(
      1.0 * waterLampStr,
      0.66 * waterLampStr,
      0.34 * waterLampStr,
    );

    // ---- Wake & Ocean Uniforms ----
    const sn = Math.sin(s.h);
    const cs = Math.cos(s.h);
    const netSpeed = Math.hypot(s.vx, s.vz);
    wakeT += dt;
    if (wakeT > 0.1 && netSpeed > 0.7 && Math.abs(s.throttle)>0.08) {
      wakeT = 0;
      wake.unshift({
        x: s.x + sn * (L * 0.48),
        z: s.z + cs * (L * 0.48),
        l: 1,
      });
    }
    for (let i = wake.length - 1; i >= 0; i--) {
      wake[i].l -= dt * 0.15;
      wake[i].x+=windX*dt*0.08;wake[i].z+=windZ*dt*0.08;
      if (wake[i].l <= 0) wake.splice(i, 1);
    }
    if (wake.length > 24) wake.length = 24;
    for (let i = 0; i < 24; i++) {
      const w = wake[i];
      ocean.uniforms.uWake.value[i].set(w ? w.x : 0, w ? w.z : 0, w ? w.l : 0);
    }
    ocean.uniforms.uBoat.value.set(s.x, s.z, -s.h, s.slam);
    ocean.uniforms.uBoatMotion.value.set(Math.min(1,localWaterSpeed/3),Math.min(1,Math.abs(s.throttle)*netSpeed/3),s.pitch,s.roll);
    ocean.uniforms.uBoatHull.value.set(
      BOAT_DIMS.B * 0.5,
      BOAT_DIMS.L * 0.5,
      s.y,
      0.75,
    );

    // Sample incoming orbital flow along the hull, even with a dead engine.
    frothClock+=dt;
    if(frothClock>=0.10){const elapsed=frothClock;frothClock=0;
      for(let i=0;i<frothSites.length;i++){
        const [side,t]=frothSites[i],lz=t*L,half=BOAT_DIMS.B*.5,along=(t+.5);
        const taper=along<.34?Math.pow(Math.max(along/.34,0),.72):along<.86?1:1-.28*Math.pow((along-.86)/.14,2);
        const lx=side*(half*taper+.16);
        const x=s.x+cs*lx+sn*lz,z=s.z-sn*lx+cs*lz;
        const nx=side?cs*side:sn*Math.sign(t),nz=side?-sn*side:cs*Math.sign(t);
        const f=ocean.sampleWaveField(x,z,frothSample,3);
        const pointY=s.y-Math.sin(s.pitch)*lz+Math.sin(s.roll)*lx;
        const pointVy=s.vy-Math.cos(s.pitch)*s.vp*lz+Math.cos(s.roll)*s.vr*lx;
        const pointVx=s.vx+s.vh*(cs*lz-sn*lx),pointVz=s.vz-s.vh*(sn*lz+cs*lx);
        const rvx=f.vx-pointVx,rvz=f.vz-pointVz;
        const incoming=-(rvx*nx+rvz*nz);
        const contact=THREE.MathUtils.smoothstep(f.h-pointY,-1.65,-.85)*(1-THREE.MathUtils.smoothstep(f.h-pointY,1.8,3.8));
        const strength=hullFroth(incoming,Math.abs(f.vy-pointVy),contact);
        const spot=ocean.uniforms.uHullFroth.value[i];
        spot.set(x+nx*.22,z+nz*.22,1.05+strength*1.85,THREE.MathUtils.lerp(spot.w,strength,1-Math.exp(-elapsed*(strength>spot.w?13:2.5))));
        if(strength>.06)ocean.spawnHullFoam(x+nx*.65,z+nz*.65,strength);
        if(strength>.14){const storm=ocean.uniforms.uStormMix.value;const count=Math.min(22,Math.floor(strength*(10+storm*19)+Math.random()));for(let j=0;j<count;j++)emitSpray(x+nx*(.25+Math.random()*.45)+(Math.random()-.5)*.55,f.h+.12+Math.random()*.3,z+nz*(.25+Math.random()*.45)+(Math.random()-.5)*.55,f.vx+nx*(.8+strength*3.1),.8+Math.random()*strength*(4.8+ocean.uniforms.uStormMix.value*5),f.vz+nz*(.8+strength*3.1),.6+strength*.65);}
      }
    }

    // ---- Bow Splashdown Spray Plumes & Shock Ripples ----
    bowRippleCooldown -= dt;
    if (s.slam > 0.12) {
      sprayBudget+=s.slam*(300+ocean.uniforms.uStormMix.value*350)*dt;
      const count=Math.min(65,Math.floor(sprayBudget));sprayBudget-=count;
      const bowX = s.x - sn * (L * 0.43);
      const bowZ = s.z - cs * (L * 0.43);

      // Spawn expanding whitewater shock ripple at the bow on strong splashdown
      if (s.slam > 0.35 && bowRippleCooldown <= 0) {
        bowRippleCooldown = 0.65;
        ocean.spawnRipple(bowX, bowZ, 5.8 + s.slam * 3.0);
      }

      const bowSurface=ocean.getWaveHeight(bowX,bowZ);
      for (let i = 0; i < count; i++) {
        // Fan sheets outward from both port and starboard bow flares:
        // mix coherent mist sheets (kind=1) with faster ballistic droplet arcs (kind=0)
        const side = i % 2 === 0 ? 1 : -1;
        const isMist = i % 3 === 0 ? 1 : 0;
        const along = (Math.random() - 0.35) * 3.8;
        const outSpd = isMist
          ? (1.9 + Math.random() * 2.8 * s.slam)
          : (2.8 + Math.random() * 4.6 * s.slam);
        const upSpd = isMist
          ? (1.8 + Math.random() * 3.4 * s.slam)
          : (3.2 + Math.random() * 5.6 * s.slam);
        emitSpray(
          bowX + cs * side * (1.2 + Math.random() * 0.8) + sn * along,
          bowSurface + 0.15 + Math.random() * 0.35,
          bowZ - sn * side * (1.2 + Math.random() * 0.8) + cs * along,
          s.vx * 0.35 + cs * side * outSpd + windX * (isMist ? 1.6 : 1.1),
          upSpd,
          s.vz * 0.35 - sn * side * outSpd + windZ * (isMist ? 1.6 : 1.1),
          isMist ? (0.95 + Math.random() * 0.65) : (0.7 + Math.random() * 0.5),
          isMist,
        );
      }
    }

    // Wind tears droplets & mist spindrift from compressed wave crests near the vessel.
    const stormSpray=ocean.uniforms.uStormMix.value;
    spindriftBudget=Math.min(24,spindriftBudget+Math.max(0,windStrength-1.1)*dt*(25+stormSpray*65));
    while(spindriftBudget>=1){spindriftBudget--;const angle=Math.random()*Math.PI*2,r=6+Math.random()*32,x=s.x+Math.cos(angle)*r,z=s.z+Math.sin(angle)*r;const f=ocean.sampleWaveField(x,z,washSample,2);
      if(f.compression>(.22-stormSpray*.12)){const count=1+Math.floor(stormSpray*4);for(let j=0;j<count;j++){const isMist=j===0&&Math.random()<0.55?1:0;emitSpray(x+(Math.random()-.5)*1.4,f.h+.12,z+(Math.random()-.5)*1.4,f.vx+windX*(2.2+stormSpray*2.2),.7+Math.random()*(1.5+stormSpray*2.5),f.vz+windZ*(2.2+stormSpray*2.2),.65+Math.random()*.95,isMist);}}}
    // Sample the actual outside waterline against the tilted aft deck.
    deckClock+=dt;
    if(deckClock>=0.12){const elapsed=deckClock;deckClock=0;let wash=0;
      root.updateMatrixWorld(true);
      for(const [x,z] of washSites){washPoint.set(x,DECK_BOUNDS.floorY+0.32,z);hullGroup.localToWorld(washPoint);
        const f=ocean.sampleWaveField(washPoint.x,washPoint.z,washSample,3),depth=f.h-washPoint.y;
        if(depth>0.05){wash=Math.max(wash,Math.min(1,depth/1.3));const count=Math.min(24,Math.ceil(depth*(8+ocean.uniforms.uStormMix.value*8)));
          for(let j=0;j<count;j++)emitSpray(washPoint.x+(Math.random()-0.5)*0.4,washPoint.y+0.2,washPoint.z+(Math.random()-0.5)*0.6,-Math.sign(x)*cs*(1+Math.random()*2)+windX,0.5+Math.random()*1.8,Math.sign(x)*sn*(1+Math.random()*2)+windZ,0.6+Math.random()*0.5);
        }}
      s.deckWash+=(wash-s.deckWash)*(1-Math.exp(-elapsed*(wash>s.deckWash?5:0.45)));
      mats.deckPlanks.roughness=Math.max(0.35,deckBaseRoughness()-s.deckWash*0.45);
    }

    // Update spray lighting uniforms (sun/moon backlighting, sky ambient, boat deck lamp, lightning)
    const spU = sprayPoints.material.uniforms;
    const cloudDim = 1 - 0.35 * THREE.MathUtils.smoothstep(ocean.uniforms.uCloud.value, 0.4, 1.0);
    spU.uLight.value = (0.14 + dayFactor * 0.86) * cloudDim;
    const sunUp = ocean.uniforms.uSun.value.y > -0.04;
    spU.uSunDir.value.copy(sunUp ? ocean.uniforms.uSun.value : ocean.uniforms.uMoon.value).normalize();
    if (sunUp) {
      const warm = THREE.MathUtils.smoothstep(ocean.uniforms.uSun.value.y, 0.0, 0.25);
      spU.uSunCol.value.setRGB(
        THREE.MathUtils.lerp(1.15, 0.95, warm) * dayFactor * cloudDim,
        THREE.MathUtils.lerp(0.62, 0.92, warm) * dayFactor * cloudDim,
        THREE.MathUtils.lerp(0.32, 0.88, warm) * dayFactor * cloudDim,
      );
    } else {
      spU.uSunCol.value.setRGB(0.16, 0.22, 0.34);
    }
    spU.uLampPos.value.copy(_lampWorld);
    spU.uLampCol.value.copy(ocean.uniforms.uLampCol.value);
    spU.uFlash.value = ocean.uniforms.uFlash.value;

    const cullFloor = s.y - 4.5;
    for (let i = 0; i < SPRAY_N; i++) {
      if (sprayLife[i] > 0) {
        const isMist = sprayKind[i] > 0.5;
        sprayLife[i] -= dt * (isMist ? 0.68 : 0.92);
        const maxL = sprayMaxLife[i] || 1;
        const lifeFrac = Math.max(0, sprayLife[i] / maxL);
        const ageFrac = 1 - lifeFrac;
        const fadeIn = Math.min(1, ageFrac / 0.10);
        if (isMist) {
          sprayAlpha[i] = fadeIn * Math.pow(lifeFrac, 1.35) * 0.68;
          sprayVel[i * 3 + 1] -= 1.85 * dt;
          spraySize[i] += dt * 0.92;
          // Strong wind shear billows mist downwind
          sprayVel[i * 3] += (windX * 2.4 - sprayVel[i * 3]) * dt * 1.65;
          sprayVel[i * 3 + 2] += (windZ * 2.4 - sprayVel[i * 3 + 2]) * dt * 1.65;
        } else {
          sprayAlpha[i] = fadeIn * Math.pow(lifeFrac, 0.75) * 0.85;
          sprayVel[i * 3 + 1] -= 9.8 * dt;
          sprayVel[i * 3] += (windX * 1.6 - sprayVel[i * 3]) * dt * 0.55;
          sprayVel[i * 3 + 2] += (windZ * 1.6 - sprayVel[i * 3 + 2]) * dt * 0.55;
        }
        sprayPos[i * 3] += sprayVel[i * 3] * dt;
        sprayPos[i * 3 + 1] += sprayVel[i * 3 + 1] * dt;
        sprayPos[i * 3 + 2] += sprayVel[i * 3 + 2] * dt;
        if (sprayPos[i * 3 + 1] < cullFloor) {
          sprayLife[i] = 0;
          sprayPos[i * 3 + 1] = -999;
          sprayAlpha[i] = 0;
        }
      } else {
        sprayPos[i * 3 + 1] = -999;
        sprayAlpha[i] = 0;
      }
    }
    sprayGeo.attributes.position.needsUpdate = true;
    sprayGeo.attributes.aAlpha.needsUpdate = true;
    sprayGeo.attributes.aSize.needsUpdate = true;
    sprayGeo.attributes.aSeed.needsUpdate = true;
    sprayGeo.attributes.aKind.needsUpdate = true;

    // ---- Engine Exhaust Puffs ----
    if (systems.engine !== "dead") {
      smokeTimer += dt;
      const interval = systems.engine === "sputter" ? 0.18 : 0.28;
      if (smokeTimer > interval) {
        smokeTimer = 0;
        _stackWorld.copy(stackExhaustLocal);
        hullGroup.localToWorld(_stackWorld);
        const i = smokeCursor;
        smokeCursor = (smokeCursor + 1) % SMOKE_N;
        smokePos[i * 3] = _stackWorld.x;
        smokePos[i * 3 + 1] = _stackWorld.y;
        smokePos[i * 3 + 2] = _stackWorld.z;
        smokeVel[i * 3] = windX * 1.4 + (Math.random() - 0.5) * 0.4;
        smokeVel[i * 3 + 1] = 1.5 + Math.random() * 0.7;
        smokeVel[i * 3 + 2] = windZ * 1.4 + (Math.random() - 0.5) * 0.4;
        smokeLife[i] = 1.0;
      }
    }
    for (let i = 0; i < SMOKE_N; i++) {
      if (smokeLife[i] > 0) {
        smokeLife[i] -= dt * 0.42;
        smokePos[i * 3] += smokeVel[i * 3] * dt;
        smokePos[i * 3 + 1] += smokeVel[i * 3 + 1] * dt;
        smokePos[i * 3 + 2] += smokeVel[i * 3 + 2] * dt;
      } else {
        smokePos[i * 3 + 1] = -999;
      }
    }
    smokeGeo.attributes.position.needsUpdate = true;

  }

  return {
    root,
    hullGroup,
    mats,
    state,
    systems,
    applySystemsVisuals,
    setSprayPixelScale:(height)=>{sprayPoints.material.uniforms.uPixelScale.value=height*0.8;},
    rebaseOrigin,
    step,
  };
}
