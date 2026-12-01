import * as THREE from "three";

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const SPECIES_LIST = [
  {
    key: "herring",
    name: "Atlantic Herring",
    minKg: 0.3,
    maxKg: 0.9,
    col: 0x536d70,
    belly: 0xe6e6dc,
    cruiseSpeed: 2.4,
    burstSpeed: 4.8,
    turnRate: 2.6,
    staminaMax: 12,
    power: 0.32,
    prefDepth: 0.45,
    stardew: { pattern: "smooth", difficulty: 0.28 },
  },
  {
    key: "mackerel",
    name: "Atlantic Mackerel",
    minKg: 0.6,
    maxKg: 1.8,
    col: 0x174f58,
    belly: 0xe0e2d5,
    cruiseSpeed: 2.35,
    burstSpeed: 5.2,
    turnRate: 2.5,
    staminaMax: 14,
    power: 0.4,
    prefDepth: 0.5,
    stardew: { pattern: "dart", difficulty: 0.35 },
  },
  {
    key: "plaice",
    name: "European Plaice",
    minKg: 0.9,
    maxKg: 3.1,
    col: 0x987044,
    belly: 0xe4d7bd,
    cruiseSpeed: 1.35,
    burstSpeed: 4.2,
    turnRate: 1.8,
    staminaMax: 16,
    power: 0.44,
    prefDepth: 1.35,
    stardew: { pattern: "sinker", difficulty: 0.4 },
  },
  {
    key: "haddock",
    name: "Haddock",
    minKg: 1.2,
    maxKg: 3.8,
    col: 0x555b56,
    belly: 0xe3d8c5,
    cruiseSpeed: 1.75,
    burstSpeed: 5.0,
    turnRate: 2.0,
    staminaMax: 18,
    power: 0.48,
    prefDepth: 0.95,
    stardew: { pattern: "smooth", difficulty: 0.44 },
  },
  {
    key: "pollock",
    name: "Pollock",
    minKg: 1.6,
    maxKg: 4.8,
    col: 0x59664d,
    belly: 0xd8d1b8,
    cruiseSpeed: 1.9,
    burstSpeed: 5.5,
    turnRate: 2.1,
    staminaMax: 20,
    power: 0.54,
    prefDepth: 0.85,
    stardew: { pattern: "smooth", difficulty: 0.48 },
  },
  {
    key: "seabass",
    name: "European Sea Bass",
    minKg: 1.5,
    maxKg: 5.2,
    col: 0x536b69,
    belly: 0xe0ded0,
    cruiseSpeed: 2.0,
    burstSpeed: 5.8,
    turnRate: 2.2,
    staminaMax: 22,
    power: 0.58,
    prefDepth: 0.65,
    stardew: { pattern: "floater", difficulty: 0.52 },
  },
  {
    key: "salmon",
    name: "Atlantic Salmon",
    minKg: 2.8,
    maxKg: 8.5,
    col: 0x425d5b,
    belly: 0xe4d8ca,
    cruiseSpeed: 2.15,
    burstSpeed: 6.2,
    turnRate: 2.1,
    staminaMax: 25,
    power: 0.65,
    prefDepth: 0.6,
    stardew: { pattern: "floater", difficulty: 0.58 },
  },
  {
    key: "cod",
    name: "Atlantic Cod",
    minKg: 3.0,
    maxKg: 9.8,
    col: 0x596b50,
    belly: 0xd9d1b6,
    cruiseSpeed: 1.5,
    burstSpeed: 5.8,
    turnRate: 1.55,
    staminaMax: 28,
    power: 0.72,
    prefDepth: 1.25,
    stardew: { pattern: "sinker", difficulty: 0.62 },
  },
  {
    key: "monkfish",
    name: "Monkfish",
    minKg: 4.5,
    maxKg: 14.0,
    col: 0x5d5147,
    belly: 0xbeb09a,
    cruiseSpeed: 1.15,
    burstSpeed: 5.4,
    turnRate: 1.25,
    staminaMax: 32,
    power: 0.82,
    prefDepth: 1.6,
    stardew: { pattern: "sinker", difficulty: 0.68 },
  },
  {
    key: "tuna",
    name: "Bluefin Tuna",
    minKg: 12.0,
    maxKg: 38.0,
    col: 0x17465c,
    belly: 0xcbd5d1,
    cruiseSpeed: 2.45,
    burstSpeed: 7.4,
    turnRate: 1.75,
    staminaMax: 38,
    power: 0.94,
    prefDepth: 0.9,
    stardew: { pattern: "mixed", difficulty: 0.78 },
  },
];

// Build a streamlined 3D fish silhouette geometry (+Z = nose, -Z = tail)
// Vertex attribute `position.z` drives undulating swim motion in the subsurface shader!
function buildSubsurfaceFishGeometry() {
  const geo = new THREE.SphereGeometry(0.5, 16, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i); // -0.5 (tail) .. +0.5 (nose)
    const t = z + 0.5; // 0 = tail, 1 = nose
    // Streamlined fusiform profile: wider near head/pectorals, narrow peduncle, flared tail fin
    const bodyWidth =
      t < 0.16
        ? 0.08 + (0.16 - t) * 0.35
        : Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.36;
    const bodyHeight =
      t < 0.16
        ? 0.12 + (0.16 - t) * 1.45 // vertical caudal fin flare!
        : Math.sin(Math.pow(t, 0.75) * Math.PI) * 0.44;
    pos.setXYZ(i, x * bodyWidth, y * bodyHeight, z * 1.05);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createFishSchoolSystem(scene, boat, ocean) {
  const FISH_COUNT = 10;
  const fishGeo = buildSubsurfaceFishGeometry();

  // Subsurface silhouette shader:
  // Projects cleanly onto/just within the live ocean surface with stencil deck masking & wave depth occlusion,
  // attenuating opacity and tint smoothly by actual water depth `uDepth` + undulating tail wave `uPhase`!
  const makeSubsurfaceMat = () =>
    new THREE.ShaderMaterial({
      uniforms: {
        uPhase: { value: 0 },
        uDepth: { value: 0.8 },
        uGlow: { value: 0.0 },
        uOpacity: { value: 0.65 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp,
      vertexShader: `
uniform float uPhase;
varying float vAlong;
void main() {
  vec3 p = position;
  // Smooth S-wave body undulation strongest toward tail (p.z < 0)
  float tailWeight = clamp(0.55 - p.z, 0.0, 1.1);
  p.x += sin(uPhase - p.z * 5.8) * 0.085 * tailWeight * tailWeight;
  vAlong = p.z + 0.5;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: `
uniform float uDepth, uGlow, uOpacity;
varying float vAlong;
void main() {
  // Deeper fish fade into pelagic teal-blue murk; shallow fish show crisp dark dorsal backs
  float clarity = exp(-uDepth * 1.15);
  vec3 shallowCol = mix(vec3(0.015, 0.065, 0.095), vec3(0.008, 0.035, 0.055), vAlong);
  vec3 murkCol = vec3(0.012, 0.09, 0.125);
  vec3 col = mix(murkCol, shallowCol, clarity);
  col += vec3(0.08, 0.55, 0.72) * uGlow * clarity * 0.85;
  float alpha = clamp(clarity * uOpacity, 0.0, 0.78);
  gl_FragColor = vec4(col, alpha);
}`,
    });

  const group = new THREE.Group();
  scene.add(group);

  const fishes = [];
  const _wf = { h: 0, nx: 0, ny: 1, nz: 0, vx: 0, vy: 0, vz: 0 };

  function spawnFishState(f, aroundX, aroundZ, dayFactor = 0.8, initial = false) {
    const isNight = dayFactor < 0.25;
    const pool = SPECIES_LIST.filter((s) => !s.nightOnly || isNight);
    // Weight distribution so Mackerel/Pollock/Bream are common and Cod/Halibut feel substantial
    const r = Math.pow(Math.random(), 1.35);
    const sp = pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
    const weightKg = +(sp.minKg + Math.random() * (sp.maxKg - sp.minKg)).toFixed(1);
    const lengthM = clamp(0.42 + Math.sqrt(weightKg) * 0.28, 0.45, 1.55);

    const ang = Math.random() * Math.PI * 2;
    const rad = initial ? 10 + Math.random() * 24 : 24 + Math.random() * 14;
    f.species = sp;
    f.weightKg = weightKg;
    f.lengthM = lengthM;
    f.x = aroundX + Math.cos(ang) * rad;
    f.z = aroundZ + Math.sin(ang) * rad;
    f.depth = sp.prefDepth + (Math.random() - 0.5) * 0.35;
    f.targetDepth = f.depth;
    f.heading = ang + Math.PI * 0.6 + (Math.random() - 0.5) * 0.8;
    f.targetHeading = f.heading;
    f.speed = sp.cruiseSpeed;
    f.targetSpeed = sp.cruiseSpeed;
    f.wanderTimer = 1.5 + Math.random() * 3.5;
    f.aiState = "cruise"; // 'cruise' | 'approach' | 'circle' | 'nibble' | 'commit' | 'spooked' | 'hooked'
    f.stateTimer = 0;
    f.nibblesLeft = 0;
    f.circleDir = Math.random() > 0.5 ? 1 : -1;
    f.stamina = sp.staminaMax;
    f.staminaMax = sp.staminaMax;
    // Hooked fight phase: 'run' | 'headshake' | 'glide'
    f.fightPhase = "run";
    f.fightTimer = 0;
    f.runHeading = f.heading;
    f.rippleTimer = Math.random();

    f.mesh.scale.set(lengthM * 0.95, 0.35, lengthM);
    f.mat.uniforms.uGlow.value = sp.glow ? 1.0 : 0.0;
    f.mesh.visible = true;
  }

  for (let i = 0; i < FISH_COUNT; i++) {
    const mat = makeSubsurfaceMat();
    const mesh = new THREE.Mesh(fishGeo, mat);
    mesh.renderOrder = 3; // renders cleanly right over ocean (2) with depth occlusion
    mesh.frustumCulled = false;
    group.add(mesh);

    const f = {
      id: i,
      mesh,
      mat,
      tailPhase: Math.random() * 10,
      x: 0,
      z: 0,
      depth: 1,
      targetDepth: 1,
      heading: 0,
      targetHeading: 0,
      speed: 1.5,
      targetSpeed: 1.5,
      wanderTimer: 2,
      aiState: "cruise",
      stateTimer: 0,
      nibblesLeft: 1,
      circleDir: 1,
      stamina: 20,
      staminaMax: 20,
      fightPhase: "run",
      fightTimer: 0,
      runHeading: 0,
      rippleTimer: 0,
      species: SPECIES_LIST[0],
      weightKg: 1.2,
      lengthM: 0.6,
    };
    spawnFishState(f, 0, 0, 0.8, true);
    fishes.push(f);
  }

  function rebaseOrigin(dx, dz) {
    for (const f of fishes) {
      f.x -= dx;
      f.z -= dz;
    }
  }

  // Attract nearby cruising fish when a bobber splashes down or the player jigs the lure!
  function notifyLurePulse(bx, bz, radius = 18, dayFactor = 0.8) {
    // Only pull in 1 active investigator at a time so multiple fish don't stack identically,
    // though 1-2 others can lazily drift closer!
    const alreadyActive = fishes.some(
      (f) =>
        f.aiState === "approach" ||
        f.aiState === "circle" ||
        f.aiState === "nibble" ||
        f.aiState === "commit",
    );
    let best = null;
    let bestDist = radius;
    for (const f of fishes) {
      if (f.aiState !== "cruise") continue;
      const d = Math.hypot(bx - f.x, bz - f.z);
      if (d < bestDist) {
        bestDist = d;
        best = f;
      }
    }
    if (best && !alreadyActive) {
      best.aiState = "approach";
      best.stateTimer = 0;
      best.nibblesLeft = 1 + Math.floor(Math.random() * 2);
    } else if (best && alreadyActive) {
      // Gently steer another curious fish loosely toward the area without locking on
      best.targetHeading = Math.atan2(bx - best.x, bz - best.z) + (Math.random() - 0.5) * 0.5;
      best.wanderTimer = 2.5;
    }
  }

  // Spook any timid fish inspecting the lure if the player yanks early
  function spookInspectingFish(bx, bz) {
    for (const f of fishes) {
      if (f.aiState === "approach" || f.aiState === "circle" || f.aiState === "nibble") {
        const d = Math.hypot(f.x - bx, f.z - bz);
        if (d < 4.5) {
          f.aiState = "spooked";
          f.stateTimer = 2.8;
          f.targetHeading = Math.atan2(f.x - bx, f.z - bz) + (Math.random() - 0.5) * 0.5;
          f.targetSpeed = f.species.burstSpeed * 0.85;
          f.targetDepth = 1.9;
          ocean.spawnRipple(f.x, f.z, 2.2);
        }
      }
    }
  }

  function startHookedFight(fish, rodWorldX, rodWorldZ) {
    fish.aiState = "hooked";
    fish.stamina = fish.staminaMax;
    fish.fightPhase = "run";
    fish.fightTimer = 2.2 + Math.random() * 1.4;
    // Initial escape sprint away + angled to port or starboard
    const awayAngle = Math.atan2(fish.x - rodWorldX, fish.z - rodWorldZ);
    fish.runHeading = awayAngle + (Math.random() > 0.5 ? 0.55 : -0.55);
    fish.targetHeading = fish.runHeading;
    fish.speed = fish.species.burstSpeed * 0.85;
    fish.depth = 0.25;
  }

  function releaseFish(fish, dayFactor, isLanded = false) {
    if (!fish) return;
    if (isLanded) {
      // Respawn a fresh fish out in the surrounding ocean
      spawnFishState(fish, boat.state.x, boat.state.z, dayFactor, false);
    } else {
      fish.aiState = "spooked";
      fish.stateTimer = 3.2;
      fish.targetSpeed = fish.species.burstSpeed * 0.8;
      fish.targetDepth = 1.85;
    }
  }

  // Update all ambient fish + active bait interaction!
  // Returns event `{ type: 'nibble' | 'bite' | 'spit', fish }` if a bait interaction milestone occurs.
  function updateAmbient(dt, { lureActive, lureX, lureZ, dayFactor, rainAmt }) {
    let baitEvent = null;
    const bx = boat.state.x;
    const bz = boat.state.z;

    // Ensure if lure is sitting quietly in water with no fish approaching, one eventually notices!
    if (lureActive) {
      const anyEngaged = fishes.some(
        (f) =>
          f.aiState === "approach" ||
          f.aiState === "circle" ||
          f.aiState === "nibble" ||
          f.aiState === "commit" ||
          f.aiState === "hooked",
      );
      if (!anyEngaged && Math.random() < dt * (rainAmt > 0.2 ? 0.65 : 0.45)) {
        notifyLurePulse(lureX, lureZ, 36, dayFactor);
      }
    }

    for (const f of fishes) {
      if (f.aiState === "hooked") continue; // updated by stepHookedFish

      // If lure was pulled out of the water, any approaching/circling fish returns to cruise
      if (
        !lureActive &&
        (f.aiState === "approach" ||
          f.aiState === "circle" ||
          f.aiState === "nibble" ||
          f.aiState === "commit")
      ) {
        f.aiState = "cruise";
        f.targetDepth = f.species.prefDepth;
      }

      const distBoat = Math.hypot(f.x - bx, f.z - bz);
      // Respawn/wrap fish if boat drifted > 55m away
      if (distBoat > 56 && f.aiState === "cruise") {
        spawnFishState(f, bx, bz, dayFactor, false);
      }

      if (f.aiState === "cruise") {
        f.wanderTimer -= dt;
        if (f.wanderTimer <= 0) {
          f.wanderTimer = 2.0 + Math.random() * 3.8;
          // Gently orbit within 11m..34m around the boat
          const toBoatAng = Math.atan2(bx - f.x, bz - f.z);
          if (distBoat > 32) {
            f.targetHeading = toBoatAng + (Math.random() - 0.5) * 0.9;
          } else if (distBoat < 9.5) {
            f.targetHeading = toBoatAng + Math.PI + (Math.random() - 0.5) * 0.8;
          } else {
            f.targetHeading = f.heading + (Math.random() - 0.5) * 1.3;
          }
          f.targetSpeed = f.species.cruiseSpeed * (0.8 + Math.random() * 0.4);
          f.targetDepth = f.species.prefDepth + (Math.random() - 0.5) * 0.35;
        }
      } else if (f.aiState === "spooked") {
        f.stateTimer -= dt;
        if (f.stateTimer <= 0) {
          f.aiState = "cruise";
          f.targetSpeed = f.species.cruiseSpeed;
          f.targetDepth = f.species.prefDepth;
        }
      } else if (f.aiState === "approach") {
        const dx = lureX - f.x;
        const dz = lureZ - f.z;
        const d = Math.hypot(dx, dz);
        f.targetHeading = Math.atan2(dx, dz);
        f.targetDepth = 0.32; // rises smoothly toward the bobber!
        f.targetSpeed = clamp(d * 0.45 + 0.85, 1.0, f.species.cruiseSpeed * 1.45);
        if (d < 2.2) {
          f.aiState = "circle";
          f.stateTimer = 1.4 + Math.random() * 1.4;
        }
      } else if (f.aiState === "circle") {
        f.stateTimer -= dt;
        const dx = f.x - lureX;
        const dz = f.z - lureZ;
        const angFromLure = Math.atan2(dx, dz);
        // Smoothly orbit at ~1.35m radius around the bobber while sizing it up
        const desiredR = 1.35;
        const nextAng = angFromLure + f.circleDir * 0.65;
        const tx = lureX + Math.sin(nextAng) * desiredR;
        const tz = lureZ + Math.cos(nextAng) * desiredR;
        f.targetHeading = Math.atan2(tx - f.x, tz - f.z);
        f.targetSpeed = 1.25;
        f.targetDepth = 0.25;

        if (f.stateTimer <= 0) {
          if (f.nibblesLeft > 0) {
            f.nibblesLeft--;
            f.aiState = "nibble";
            f.stateTimer = 0.75;
          } else {
            f.aiState = "commit";
            f.stateTimer = 2.15; // generous, clear strike window!
            // Turn to run outward with the bait!
            f.targetHeading = Math.atan2(lureX - bx, lureZ - bz) + (Math.random() - 0.5) * 0.8;
            f.targetSpeed = 2.2;
            f.targetDepth = 0.42;
            baitEvent = { type: "bite", fish: f };
          }
        }
      } else if (f.aiState === "nibble") {
        f.stateTimer -= dt;
        const dx = lureX - f.x;
        const dz = lureZ - f.z;
        const d = Math.hypot(dx, dz);
        if (f.stateTimer > 0.38) {
          // Dart nose-in to tap the bait
          f.targetHeading = Math.atan2(dx, dz);
          f.targetSpeed = 1.65;
          f.targetDepth = 0.18;
          if (d < 0.48 && !f._nibbleFired) {
            f._nibbleFired = true;
            baitEvent = { type: "nibble", fish: f };
          }
        } else {
          // Back off slightly into another short circle
          f._nibbleFired = false;
          f.targetHeading = Math.atan2(-dx, -dz) + f.circleDir * 0.9;
          f.targetSpeed = 1.15;
        }
        if (f.stateTimer <= 0) {
          f._nibbleFired = false;
          f.aiState = "circle";
          f.stateTimer = 0.95 + Math.random() * 1.1;
        }
      } else if (f.aiState === "commit") {
        // Swimming steadily away with the bait in its mouth during the hook-set window!
        f.stateTimer -= dt;
        f.targetDepth = 0.45;
        f.targetSpeed = 1.85;
        if (f.stateTimer <= 0) {
          // Player didn't strike in time -> fish spits the hook and spooks off
          f.aiState = "spooked";
          f.stateTimer = 2.8;
          f.targetSpeed = f.species.burstSpeed * 0.7;
          f.targetDepth = 1.6;
          baitEvent = { type: "spit", fish: f };
        }
      }

      // Hull avoidance so cruising fish swim around the boat rather than straight through the keel
      if (f.aiState === "cruise" && distBoat < 8.5) {
        const awayHull = Math.atan2(f.x - bx, f.z - bz);
        f.targetHeading = awayHull + 0.7;
      }

      // Smooth kinematics: bounded angular turn rate + smooth acceleration + depth lerp
      const maxTurn =
        (f.aiState === "circle" || f.aiState === "nibble"
          ? f.species.turnRate * 1.7
          : f.species.turnRate) * dt;
      const errH = wrapAngle(f.targetHeading - f.heading);
      f.heading += clamp(errH, -maxTurn, maxTurn);
      f.speed = lerp(f.speed, f.targetSpeed, Math.min(1, dt * 3.5));
      f.depth = lerp(f.depth, f.targetDepth, Math.min(1, dt * 2.8));

      f.x += Math.sin(f.heading) * f.speed * dt;
      f.z += Math.cos(f.heading) * f.speed * dt;
      f.tailPhase += dt * (4.2 + f.speed * 3.6);

      // Position silhouette mesh on/just within the wave surface at (f.x, f.z)
      const wf = ocean.sampleWaveField(f.x, f.z, _wf, 1);
      f.mesh.position.set(f.x, wf.h + 0.035, f.z);
      f.mesh.rotation.set(-wf.nz * 0.45, f.heading, wf.nx * 0.45, "YXZ");
      f.mat.uniforms.uPhase.value = f.tailPhase;
      f.mat.uniforms.uDepth.value = f.depth;

      // Occasional subtle surface ring when a fish rises right near the surface
      if (f.depth < 0.35) {
        f.rippleTimer -= dt;
        if (f.rippleTimer <= 0) {
          f.rippleTimer = 1.4 + Math.random() * 1.6;
          ocean.spawnRipple(f.x, f.z, 1.5);
        }
      }
    }

    return baitEvent;
  }

  // Physics-based hooked fish simulation in true world water coordinates!
  // rodPullDir: -1 (player pulling rod Left/Port), 0 (neutral), +1 (player pulling rod Right/Starboard)
  function stepHookedFish(dt, fish, { rodWorldX, rodWorldZ, reeling, rodPullDir }) {
    const sp = fish.species;
    const stamRatio = clamp(fish.stamina / fish.staminaMax, 0, 1);

    // Vector from fisherman to fish
    let dx = fish.x - rodWorldX;
    let dz = fish.z - rodWorldZ;
    let lineDist = Math.max(1.5, Math.hypot(dx, dz));
    const awayX = dx / lineDist;
    const awayZ = dz / lineDist;
    const awayAng = Math.atan2(awayX, awayZ);

    // Lateral tangent relative to fisherman's view of the fish:
    // Cross product in XZ: (+1 = fish swimming to Fisherman's Right, -1 = fish swimming to Fisherman's Left)
    const rightTanX = -awayZ;
    const rightTanZ = awayX;
    const fishVelX = Math.sin(fish.heading) * fish.speed;
    const fishVelZ = Math.cos(fish.heading) * fish.speed;
    const lateralSwim = fishVelX * rightTanX + fishVelZ * rightTanZ; // >0 swimming Right, <0 swimming Left

    // Check if player is counter-steering AGAINST the fish's lateral run!
    // If fish swims Right (lateralSwim > 0.4), pulling Left (rodPullDir < 0) counters it!
    let goodCounterPull = false;
    let badPull = false;
    if (Math.abs(lateralSwim) > 0.45 && rodPullDir !== 0) {
      if (Math.sign(rodPullDir) === -Math.sign(lateralSwim)) {
        goodCounterPull = true;
      } else {
        badPull = true;
      }
    }

    // Drain stamina naturally from rod bend + 2.4x faster when counter-steering cleanly!
    const baseDrain = 0.85 + (reeling ? 0.55 : 0.25) + (goodCounterPull ? 1.85 : 0);
    fish.stamina = Math.max(0, fish.stamina - baseDrain * dt);

    // Smooth Transitions Between Natural Fight Phases: 'run' -> 'headshake' -> 'glide'
    fish.fightTimer -= dt;
    if (fish.fightTimer <= 0) {
      if (fish.fightPhase === "run") {
        fish.fightPhase = stamRatio > 0.25 && Math.random() > 0.4 ? "headshake" : "glide";
        fish.fightTimer = fish.fightPhase === "headshake" ? 1.2 + Math.random() * 0.7 : 2.4 + Math.random() * 1.5;
      } else if (fish.fightPhase === "headshake") {
        fish.fightPhase = "glide";
        fish.fightTimer = 2.3 + Math.random() * 1.6;
      } else {
        // Only launch another strong sprint if fish still has stamina left!
        if (stamRatio > 0.14) {
          fish.fightPhase = "run";
          fish.fightTimer = (1.6 + Math.random() * 1.8) * (0.45 + 0.55 * stamRatio);
          // Pick a clean, committed escape direction (away + sweeping left or right arc)
          const sweepSide = Math.random() > 0.5 ? 1 : -1;
          fish.runHeading = awayAng + sweepSide * (0.55 + Math.random() * 0.65);
        } else {
          fish.fightPhase = "glide";
          fish.fightTimer = 2.0;
        }
      }
    }

    // Desired swim velocity per phase (scaled smoothly by remaining stamina)
    let desiredSpeed = sp.cruiseSpeed * 0.55;
    let desiredHeading = fish.runHeading;

    if (fish.fightPhase === "run") {
      desiredSpeed = sp.burstSpeed * (0.38 + 0.62 * stamRatio);
      // Counter-steering turns the fish's head gradually back toward the boat!
      if (goodCounterPull) {
        fish.runHeading += wrapAngle(awayAng + Math.PI - fish.runHeading) * dt * 0.85;
      }
      desiredHeading = fish.runHeading;
      fish.targetDepth = 0.22;
    } else if (fish.fightPhase === "headshake") {
      desiredSpeed = sp.cruiseSpeed * (0.5 + 0.4 * stamRatio);
      desiredHeading = awayAng + Math.sin(fish.tailPhase * 0.65) * 0.85;
      fish.targetDepth = 0.14;
    } else {
      // Tired / gliding sideways — prime window to reel in!
      desiredSpeed = sp.cruiseSpeed * (0.25 + 0.35 * stamRatio);
      desiredHeading = awayAng + Math.PI * 0.48 * Math.sign(lateralSwim || 1);
      fish.targetDepth = 0.3;
    }

    const turnCap = sp.turnRate * 1.6 * dt;
    fish.heading += clamp(wrapAngle(desiredHeading - fish.heading), -turnCap, turnCap);
    fish.speed = lerp(fish.speed, desiredSpeed, Math.min(1, dt * 4.0));
    fish.depth = lerp(fish.depth, fish.targetDepth, Math.min(1, dt * 4.0));

    // Free swim step
    fish.x += Math.sin(fish.heading) * fish.speed * dt;
    fish.z += Math.cos(fish.heading) * fish.speed * dt;

    // Line & Reel Drag Coupling:
    // Reeling pulls fish toward rod tip; resisting a strong outward sprint builds line tension!
    dx = fish.x - rodWorldX;
    dz = fish.z - rodWorldZ;
    lineDist = Math.max(1.5, Math.hypot(dx, dz));
    const nx = dx / lineDist;
    const nz = dz / lineDist;
    const outwardSwimSpeed = Math.max(0, Math.sin(fish.heading) * nx + Math.cos(fish.heading) * nz) * fish.speed;

    let reelPullSpeed = 0;
    if (reeling) {
      // Pulling power scales inversely with how hard the fish is currently sprinting away
      const resist = outwardSwimSpeed * (0.45 + sp.power * 0.55);
      reelPullSpeed = Math.max(0.35, 5.2 - resist);
      fish.x -= nx * reelPullSpeed * dt;
      fish.z -= nz * reelPullSpeed * dt;
    } else if (goodCounterPull) {
      // Pumping/leaning rod back gains a tiny bit of line even without cranking!
      fish.x -= nx * 0.85 * dt;
      fish.z -= nz * 0.85 * dt;
    }

    // Recompute distance after reel pull (soft outer spool cap at 42m)
    dx = fish.x - rodWorldX;
    dz = fish.z - rodWorldZ;
    lineDist = Math.hypot(dx, dz);
    if (lineDist > 42) {
      fish.x = rodWorldX + (dx / lineDist) * 42;
      fish.z = rodWorldZ + (dz / lineDist) * 42;
      lineDist = 42;
    }

    fish.tailPhase += dt * (5.5 + fish.speed * 4.2 + (fish.fightPhase === "headshake" ? 9 : 0));

    // Update silhouette & surface wake ripples!
    const wf = ocean.sampleWaveField(fish.x, fish.z, _wf, 2);
    fish.mesh.position.set(fish.x, wf.h + 0.04, fish.z);
    fish.mesh.rotation.set(-wf.nz * 0.45, fish.heading, wf.nx * 0.45, "YXZ");
    fish.mat.uniforms.uPhase.value = fish.tailPhase;
    fish.mat.uniforms.uDepth.value = fish.depth;

    fish.rippleTimer -= dt;
    const ripInterval = fish.fightPhase === "run" ? 0.2 : fish.fightPhase === "headshake" ? 0.16 : 0.55;
    if (fish.rippleTimer <= 0) {
      fish.rippleTimer = ripInterval;
      ocean.spawnRipple(fish.x, fish.z, fish.fightPhase === "glide" ? 1.8 : 3.1);
    }

    return {
      x: fish.x,
      y: wf.h - 0.14,
      z: fish.z,
      lineDist,
      outwardSwimSpeed,
      lateralSwim,
      stamRatio,
      goodCounterPull,
      badPull,
      peelingDrag: !reeling && fish.fightPhase === "run" && outwardSwimSpeed > 2.2,
    };
  }

  // Pick nearest fish for Auto-Fish aiming!
  function findNearestCruiseFish(fromX, fromZ) {
    let best = null;
    let bestScore = 1e9;
    for (const f of fishes) {
      if (f.aiState !== "cruise") continue;
      const d = Math.hypot(f.x - fromX, f.z - fromZ);
      if (d > 9 && d < 32 && d < bestScore) {
        bestScore = d;
        best = f;
      }
    }
    return best;
  }

  return {
    fishes,
    rebaseOrigin,
    notifyLurePulse,
    spookInspectingFish,
    startHookedFight,
    releaseFish,
    updateAmbient,
    stepHookedFish,
    findNearestCruiseFish,
  };
}
