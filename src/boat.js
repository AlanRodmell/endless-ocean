import * as THREE from "three";
import {
  BOAT_DIMS,
  DECK_BOUNDS,
  buildTrawlerModel,
  createGlowTexture,
} from "./boatModel.js";
import { boxGeoWorldUV } from "./materials.js";
import { createFish, FISH_SPECIES } from "./fishModels.js";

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
    stations,
    coolerLidPivot,
    coolerFishContainer,
    storeboxLidPivot,
    storeboxPartMeshes,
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

  // Smooth lid open/close targets for Fish Cooler & Materials Storebox
  const storageLids = {
    coolerOpen: false,
    coolerPopTimer: 0,
    storeboxOpen: false,
    storeboxPopTimer: 0,
  };

  function syncStorageContents(fishItems, materialItems) {
    // Populate up to 6 newest real 3D species meshes lying flat on the crushed ice!
    coolerFishContainer.clear();
    const maxShow = Math.min(6, fishItems.length);
    for (let i = 0; i < maxShow; i++) {
      const item = fishItems[i];
      const key = FISH_SPECIES[item.speciesKey] ? item.speciesKey : "cod";
      const fm = createFish(key, { scale: 0.22 });
      // Lay fish flat on its side on the ice bed inside the 1.0m x 0.46m cooler tub
      fm.rotation.set(Math.PI * 0.5, (i * 0.65 - 0.5) * 0.35, 0);
      fm.position.set(
        -0.31 + (i % 3) * 0.31,
        Math.floor(i / 3) * 0.055,
        i % 2 === 0 ? -0.07 : 0.07,
      );
      coolerFishContainer.add(fm);
    }
    const totalMatTypes = materialItems.length;
    for (let i = 0; i < storeboxPartMeshes.length; i++) {
      storeboxPartMeshes[i].visible = i < totalMatTypes;
    }
  }

  root.add(hullGroup);
  scene.add(root);

  // ---- Bow Spray & Exhaust Smoke Particles (pool-based, zero GC) ----
  const SPRAY_N = 220;
  const sprayPos = new Float32Array(SPRAY_N * 3);
  const sprayVel = new Float32Array(SPRAY_N * 3);
  const sprayLife = new Float32Array(SPRAY_N);
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute("position", new THREE.BufferAttribute(sprayPos, 3));
  const sprayPoints = new THREE.Points(
    sprayGeo,
    new THREE.PointsMaterial({
      map: glowTex,
      color: 0xe6f6ff,
      size: 1.85,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }),
  );
  sprayPoints.frustumCulled = false;
  scene.add(sprayPoints);

  let sprayCursor = 0;
  function emitSpray(x, y, z, vx, vy, vz, life = 1.0) {
    const i = sprayCursor;
    sprayCursor = (sprayCursor + 1) % SPRAY_N;
    sprayPos[i * 3] = x;
    sprayPos[i * 3 + 1] = y;
    sprayPos[i * 3 + 2] = z;
    sprayVel[i * 3] = vx;
    sprayVel[i * 3 + 1] = vy;
    sprayVel[i * 3 + 2] = vz;
    sprayLife[i] = life;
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

  // ---- Drifting Salvage / Buoy Test Props (PBR textured crates, ribbed drums & buoys) ----
  const propsGroup = new THREE.Group();
  scene.add(propsGroup);
  const props = [];

  const propDefs = [
    { type: "crate", x: 18, z: -15, scale: 1.05 },
    { type: "barrel", x: -25, z: -20, scale: 0.95 },
    { type: "buoy", x: 32, z: 22, scale: 1.15 },
    { type: "crate", x: -18, z: 28, scale: 0.9 },
  ];

  for (const d of propDefs) {
    const m = new THREE.Group();
    if (d.type === "crate") {
      const body = new THREE.Mesh(boxGeoWorldUV(1.15, 0.78, 1.15, 0.9), mats.crateWood);
      body.castShadow = true;
      body.receiveShadow = true;
      m.add(body);
    } else if (d.type === "barrel") {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.4, 1.12, 14).rotateZ(Math.PI / 2),
        mats.barrelBlue,
      );
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      m.add(cyl);
      for (const rx of [-0.22, 0.22]) {
        const rib = new THREE.Mesh(
          new THREE.TorusGeometry(0.405, 0.018, 8, 16).rotateY(Math.PI / 2),
          mats.darkSteel,
        );
        rib.position.x = rx;
        m.add(rib);
      }
    } else {
      const sph = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 12), mats.safetyOrange);
      sph.castShadow = true;
      sph.receiveShadow = true;
      m.add(sph);
      const lug = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 8, 14), mats.galvanized);
      lug.position.y = 0.55;
      m.add(lug);
    }
    m.scale.setScalar(d.scale);
    propsGroup.add(m);
    props.push({
      mesh: m,
      x: d.x,
      z: d.z,
      y: 0,
      vy: 0,
      rotY: Math.random() * Math.PI * 2,
      rippleT: Math.random() * 2,
    });
  }

  // ---- Vessel Systems State (starts damaged & adrift) ----
  const systems = {
    engine: "dead", // 'dead' | 'sputter' | 'repaired'
    bilge: "flooded", // 'flooded' | 'patched' | 'repaired'
    lights: "flicker", // 'flicker' | 'warm' | 'full'
    radar: "broken", // 'broken' | 'working'
  };

  function applySystemsVisuals() {
    hullPatchGroup.visible = systems.bilge === "patched";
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
  };

  const wake = [];
  let wakeT = 0;
  let flickerT = 0;
  let bowRippleCooldown = 0;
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
    for (let i = 0; i < props.length; i++) {
      props[i].x -= dx;
      props[i].z -= dz;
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

    let frameSlam = 0;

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
      let pitchSlopeSum = 0,
        rollSlopeSum = 0,
        yawTorqueSum = 0;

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

        pitchSlopeSum += wf.h * (-lz / L);
        rollSlopeSum += wf.h * (lx / B);

        const localSway = wf.vx * rx + wf.vz * rz;
        yawTorqueSum += localSway * (-lz / L);
      }

      const invN = 1 / SAMPLE_PTS.length;
      const meanWaveH = hSum * invN;
      const meanFlowVy = wVySum * invN;
      const meanFlowVx = wVxSum * invN;
      const meanFlowVz = wVzSum * invN;

      const wnLen = Math.hypot(nXSum, nYSum, nZSum) || 1;
      const wnx = nXSum / wnLen;
      const wny = nYSum / wnLen;
      const wnz = nZSum / wnLen;

      const targetPitch = Math.max(
        -0.48,
        Math.min(
          0.48,
          Math.atan2(wnx * fx + wnz * fz, wny) +
            pitchSlopeSum * invN * 0.55 +
            s.spd * 0.008,
        ),
      );
      const targetRoll = Math.max(
        -0.58,
        Math.min(
          0.58,
          -Math.atan2(wnx * rx + wnz * rz, wny) +
            rollSlopeSum * invN * 0.65 +
            listBias,
        ),
      );

      // Natural crest -> drop -> splashdown buoyancy:
      // Follow mean wave elevation with gentle crest bias so the vessel heaves and plunges naturally
      const eqY = meanWaveH + draftOffset + Math.max(0, hMax - meanWaveH - 0.9) * 0.35;
      const submerge = eqY - s.y; // > 0 when pushed into water, < 0 when cresting above water

      let ay;
      if (submerge >= 0) {
        // Progressive nonlinear displacement buoyancy catches plunges with a weighty rebound
        const wnUp = 2.35;
        const zetaUp = 0.52; // underdamped for natural bounce & settle
        ay =
          wnUp * wnUp * (submerge + 0.35 * submerge * submerge) -
          2 * zetaUp * wnUp * (s.vy - meanFlowVy * 0.72);
      } else {
        // Above equilibrium (cresting): gravity pulls hull down into the trough for a real splashdown
        ay = -6.8 + submerge * 1.4 - (s.vy - meanFlowVy * 0.3) * 0.9;
      }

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

      // Underdamped, weighty pitch & roll inertia (eliminates stiff "on rails" feel)
      const wnP = 1.65,
        zetaP = 0.48;
      const ap = wnP * wnP * (targetPitch - s.pitch) - 2 * zetaP * wnP * s.vp;

      const wnR = 1.25,
        zetaR = 0.42;
      const ar =
        wnR * wnR * (targetRoll - s.roll) -
        2 * zetaR * wnR * s.vr -
        s.vh * Math.abs(s.spd) * 0.03;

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
        (waterSurge - surgeV) * 0.85 +
        windSurge +
        slopeSurge -
        surgeV * 0.06;
      const accelSway =
        (waterSway - swayV) * 2.5 + windSway + slopeSway - swayV * 0.18;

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
      // Generous safety floor keeps the deck from sinking while still allowing heavy plunges
      const minSurfaceY = meanWaveH - 0.55;
      if (s.y < minSurfaceY) {
        s.y = minSurfaceY;
        if (s.vy < -1.5) s.vy *= 0.4;
      }
      s.pitch += s.vp * hdt;
      s.roll += s.vr * hdt;

      if (s.pitch > 0.5) {
        s.pitch = 0.5;
        if (s.vp > 0) s.vp = 0;
      }
      if (s.pitch < -0.5) {
        s.pitch = -0.5;
        if (s.vp < 0) s.vp = 0;
      }
      if (s.roll > 0.58) {
        s.roll = 0.58;
        if (s.vr > 0) s.vr = 0;
      }
      if (s.roll < -0.58) {
        s.roll = -0.58;
        if (s.vr < 0) s.vr = 0;
      }
    }

    s.slam += (frameSlam - s.slam) * Math.min(1, dt * 8);
    root.position.set(s.x, s.y, s.z);
    root.rotation.set(s.pitch, s.h, s.roll, "YXZ");

    if (systems.radar === "working") {
      radarBar.rotation.y += dt * 2.6;
    }

    // Smoothly animate Fish Cooler & Materials Storebox hinged lids
    if (storageLids.coolerPopTimer > 0) storageLids.coolerPopTimer -= dt;
    if (storageLids.storeboxPopTimer > 0) storageLids.storeboxPopTimer -= dt;
    const tgtCoolerRot =
      storageLids.coolerOpen || storageLids.coolerPopTimer > 0 ? 1.15 : 0;
    const tgtStoreRot =
      storageLids.storeboxOpen || storageLids.storeboxPopTimer > 0 ? 1.18 : 0;
    coolerLidPivot.rotation.x +=
      (tgtCoolerRot - coolerLidPivot.rotation.x) * Math.min(1, dt * 9);
    storeboxLidPivot.rotation.z +=
      (tgtStoreRot - storeboxLidPivot.rotation.z) * Math.min(1, dt * 9);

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
    if (wakeT > 0.1 && netSpeed > 0.7) {
      wakeT = 0;
      wake.unshift({
        x: s.x + sn * (L * 0.48),
        z: s.z + cs * (L * 0.48),
        l: 1,
      });
    }
    for (let i = wake.length - 1; i >= 0; i--) {
      wake[i].l -= dt * 0.24;
      if (wake[i].l <= 0) wake.splice(i, 1);
    }
    if (wake.length > 24) wake.length = 24;
    for (let i = 0; i < 24; i++) {
      const w = wake[i];
      ocean.uniforms.uWake.value[i].set(w ? w.x : 0, w ? w.z : 0, w ? w.l : 0);
    }
    ocean.uniforms.uBoat.value.set(s.x, s.z, -s.h, s.slam);
    ocean.uniforms.uBoatHull.value.set(
      BOAT_DIMS.B * 0.5,
      BOAT_DIMS.L * 0.5,
      s.y,
      0.75,
    );

    // ---- Bow Splashdown Spray Plumes & Shock Ripples ----
    bowRippleCooldown -= dt;
    if (s.slam > 0.12) {
      const count = Math.ceil(s.slam * 14);
      const bowX = s.x - sn * (L * 0.43);
      const bowZ = s.z - cs * (L * 0.43);

      // Spawn expanding whitewater shock ripple at the bow on strong splashdown
      if (s.slam > 0.35 && bowRippleCooldown <= 0) {
        bowRippleCooldown = 0.65;
        ocean.spawnRipple(bowX, bowZ, 5.8 + s.slam * 3.0);
      }

      for (let i = 0; i < count; i++) {
        // Fan sheets outward from both port and starboard bow flares
        const side = i % 2 === 0 ? 1 : -1;
        const spread = 0.5 + Math.random() * 1.1;
        const along = (Math.random() - 0.35) * 3.8;
        emitSpray(
          bowX + cs * side * (1.2 + Math.random() * 0.8) + sn * along,
          s.y + 0.4 + Math.random() * 0.7,
          bowZ - sn * side * (1.2 + Math.random() * 0.8) + cs * along,
          s.vx * 0.35 + cs * side * (2.6 + Math.random() * 4.2 * s.slam) + windX * 1.2,
          2.8 + Math.random() * 5.2 * s.slam,
          s.vz * 0.35 - sn * side * (2.6 + Math.random() * 4.2 * s.slam) + windZ * 1.2,
          0.75 + Math.random() * 0.55,
        );
      }
    }

    for (let i = 0; i < SPRAY_N; i++) {
      if (sprayLife[i] > 0) {
        sprayLife[i] -= dt * 0.85;
        sprayVel[i * 3 + 1] -= 9.8 * dt;
        // Subtle air drag so spray billows & hangs briefly
        sprayVel[i * 3] *= 1 - dt * 0.65;
        sprayVel[i * 3 + 2] *= 1 - dt * 0.65;
        sprayPos[i * 3] += sprayVel[i * 3] * dt;
        sprayPos[i * 3 + 1] += sprayVel[i * 3 + 1] * dt;
        sprayPos[i * 3 + 2] += sprayVel[i * 3 + 2] * dt;
      } else {
        sprayPos[i * 3 + 1] = -999;
      }
    }
    sprayGeo.attributes.position.needsUpdate = true;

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

    // ---- Update Drifting Salvage Props ----
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      const wf = ocean.sampleWaveField(p.x, p.z, _wf, 2);
      p.x += (wf.vx * 0.45 + windX * 0.15) * dt;
      p.z += (wf.vz * 0.45 + windZ * 0.15) * dt;

      const dx = p.x - s.x;
      const dz = p.z - s.z;
      if (dx * dx + dz * dz > 120 * 120) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 32 + Math.random() * 52;
        p.x = s.x + Math.cos(ang) * rad;
        p.z = s.z + Math.sin(ang) * rad;
      }

      const targetPy = wf.h - 0.05;
      p.vy += ((targetPy - p.y) * 14 - p.vy * 4.5) * dt;
      p.y += p.vy * dt;
      p.rotY += dt * 0.15;

      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.rotation.set(wf.nz * 0.6, p.rotY, -wf.nx * 0.6);

      p.rippleT -= dt;
      if (p.rippleT <= 0) {
        p.rippleT = 2.2 + Math.random() * 2.5;
        ocean.spawnRipple(p.x, p.z, 2.4);
      }
    }
  }

  return {
    root,
    hullGroup,
    mats,
    state,
    systems,
    stations,
    props,
    storageLids,
    syncStorageContents,
    applySystemsVisuals,
    rebaseOrigin,
    step,
  };
}
