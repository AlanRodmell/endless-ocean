import * as THREE from "three";
import { DECK_BOUNDS, hullHalfBeamAt } from "./boatModel.js?v=0.16.0";
import { createFishSchoolSystem } from "./fishAI.js?v=0.16.0";
import { TrawlermanCharacter } from "./trawlerman.js?v=0.16.0";
import { createFish, FISH_SPECIES } from "./fishModels.js?v=0.16.0";

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Deck obstacles in hullGroup local XZ: [minX, maxX, minZ, maxZ]
const DECK_OBSTACLES = [
  [-0.95, 2.02, 3.15, 6.02], // Center raised engine hatch + bilge pump
  [-2.75, -1.92, 2.85, 5.52], // Port repair workbench
  [-2.72, -1.9, 5.56, 6.76], // Port iron-bound Materials Storebox
  [1.92, 2.75, 7.1, 8.75], // Starboard stacked fish totes
  [0.72, 2.2, 10.32, 11.4], // Stern insulated Fish Cooler
];

function resolveDeckPosition(x, z) {
  const cz = clamp(z, DECK_BOUNDS.minZ, DECK_BOUNDS.maxZ + 0.35);
  const tHull = clamp((cz + 12.0) / 24.0, 0, 1);
  const maxHalfX = Math.min(DECK_BOUNDS.maxX, hullHalfBeamAt(tHull) * 0.86);
  let cx = clamp(x, -maxHalfX, maxHalfX);
  let outZ = cz;

  const R = 0.36;
  for (const [minX, maxX, minZ, maxZ] of DECK_OBSTACLES) {
    const ex0 = minX - R;
    const ex1 = maxX + R;
    const ez0 = minZ - R;
    const ez1 = maxZ + R;
    if (cx > ex0 && cx < ex1 && outZ > ez0 && outZ < ez1) {
      const dLeft = cx - ex0;
      const dRight = ex1 - cx;
      const dFront = outZ - ez0;
      const dBack = ez1 - outZ;
      const m = Math.min(dLeft, dRight, dFront, dBack);
      if (m === dLeft) cx = ex0;
      else if (m === dRight) cx = ex1;
      else if (m === dFront) outZ = ez0;
      else outZ = ez1;
    }
  }
  return {
    x: clamp(cx, -maxHalfX, maxHalfX),
    z: clamp(outZ, DECK_BOUNDS.minZ, DECK_BOUNDS.maxZ + 0.35),
  };
}

function getStardewBehaviorForSpecies(name) {
  if (name.includes("Mackerel")) return { pattern: "dart", difficulty: 0.34 };
  if (name.includes("Pollock")) return { pattern: "smooth", difficulty: 0.45 };
  if (name.includes("Bream") || name.includes("Lanternfish"))
    return { pattern: "floater", difficulty: 0.48 };
  if (name.includes("Cod")) return { pattern: "sinker", difficulty: 0.62 };
  if (name.includes("Halibut")) return { pattern: "mixed", difficulty: 0.76 };
  return { pattern: "smooth", difficulty: 0.45 };
}

export const MATERIAL_CATALOG = [
  {
    id: "brass_valve",
    name: "Brass Pressure Valve",
    desc: "Heavy-duty marine check valve for bilge & fuel lines.",
  },
  {
    id: "copper_coil",
    name: "Copper Stator Coil",
    desc: "Insulated windings useful for alternator, lamp, or radar repairs.",
  },
  {
    id: "scrap_steel",
    name: "Galvanized Hull Plate",
    desc: "Riveted marine steel plating for patching hull breaches.",
  },
  {
    id: "rubber_gasket",
    name: "Neoprene Seal & Hose",
    desc: "Oil-resistant gasket and hose stock for engine cooling.",
  },
  {
    id: "salvaged_timber",
    name: "Seasoned Oak Planking",
    desc: "Dense, salt-cured hardwood salvaged from drifting wreckage.",
  },
  {
    id: "wire_spool",
    name: "Tinned Marine Wire",
    desc: "Corrosion-proof electrical cable for bridge & deck lights.",
  },
];

export function createFishermanSystem(scene, boat, ocean, audio) {
  const mats = boat.mats;
  const fishSchool = createFishSchoolSystem(scene, boat, ocean);

  // ---- 1. Instantiate Stylized-Realistic TrawlermanCharacter on Deck ----
  const trawlerman = new TrawlermanCharacter({
    scale: 0.84,
    deckMats: mats,
  });
  boat.hullGroup.add(trawlerman);

  const {
    body,
    torso: spinePivot,
    head: neckPivot,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    rodRoot,
    rodSegments,
    rodTipNode,
    reelGroup,
    reelCrank,
  } = trawlerman;
  const ROD_SEGS = rodSegments.length;

  // Stardew "!" Bite Exclamation Sprite above the trawlerman's woolly hat
  const alertCanvas = document.createElement("canvas");
  alertCanvas.width = 128;
  alertCanvas.height = 128;
  const aCtx = alertCanvas.getContext("2d");
  aCtx.fillStyle = "#ffdf38";
  aCtx.strokeStyle = "#5c2608";
  aCtx.lineWidth = 10;
  aCtx.font = "900 104px system-ui, sans-serif";
  aCtx.textAlign = "center";
  aCtx.textBaseline = "middle";
  aCtx.strokeText("!", 64, 68);
  aCtx.fillText("!", 64, 68);
  const alertTex = new THREE.CanvasTexture(alertCanvas);
  alertTex.colorSpace = THREE.SRGBColorSpace;
  const biteAlertSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: alertTex,
      transparent: true,
      depthTest: false,
    }),
  );
  biteAlertSprite.position.set(0, 0.62, 0);
  biteAlertSprite.scale.setScalar(0.62);
  biteAlertSprite.visible = false;
  biteAlertSprite.renderOrder = 12;
  neckPivot.add(biteAlertSprite);

  // ---- 2. Realistic True-Scale Sea Float & Silver Spoon Lure (~4.2cm float) ----
  const bobberGroup = new THREE.Group();
  scene.add(bobberGroup);
  const bobTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.021, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
    mats.safetyOrange,
  );
  bobTop.scale.set(1, 1.45, 1);
  const bobBot = new THREE.Mesh(
    new THREE.SphereGeometry(0.021, 10, 8, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48),
    mats.coolerWhite,
  );
  bobBot.scale.set(1, 1.35, 1);
  const bobStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0022, 0.0028, 0.065, 6),
    new THREE.MeshBasicMaterial({ color: 0xff6224 }),
  );
  bobStem.position.y = 0.045;
  const spoonLure = new THREE.Mesh(
    new THREE.SphereGeometry(0.011, 8, 6),
    mats.stainless,
  );
  spoonLure.scale.set(0.35, 1.5, 0.75);
  spoonLure.position.y = -0.065;
  bobberGroup.add(bobTop, bobBot, bobStem, spoonLure);

  // ---- 3. Real 3D Species Catch Mesh (from FishModels.js, held in Left Hand!) ----
  const catchGroup = new THREE.Group();
  catchGroup.visible = false;
  scene.add(catchGroup);

  const catchFishHolder = new THREE.Group();
  catchGroup.add(catchFishHolder);
  let activeCatchFishMesh = null;

  function setActiveCatchModel(speciesKey, weightKg) {
    catchFishHolder.clear();
    const key = FISH_SPECIES[speciesKey] ? speciesKey : "cod";
    const cfg = FISH_SPECIES[key];
    // Scale proportionally to caught weight (~0.32..0.52m realistic hand-held fish length)
    const targetLen = clamp(0.38 + Math.sqrt(weightKg) * 0.14, 0.38, 0.88);
    const sc = targetLen / cfg.length;
    const m = createFish(key, { scale: sc });
    // In FishModels.js, fish faces +X (snout at +L/2). Rotate +90° around Z so snout points UP (+Y)
    // right into the trawlerman's left hand at (0,0,0), with tail hanging naturally down (-Y)!
    m.rotation.z = Math.PI * 0.5;
    m.position.y = -(cfg.length * 0.44 * sc);
    catchFishHolder.add(m);
    activeCatchFishMesh = m;
  }

  const salvageTagMesh = new THREE.Group();
  salvageTagMesh.position.y = -0.68;
  const svWheel = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.018, 8, 16), mats.brass);
  const svPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.16, 10), mats.brass);
  salvageTagMesh.add(svWheel, svPipe);
  catchGroup.add(salvageTagMesh);

  // Dynamic 20-Point Fishing Line
  const LINE_PTS = 20;
  const linePositions = new Float32Array(LINE_PTS * 3);
  const lineGeo = new THREE.BufferGeometry();
  const lineAttr = new THREE.BufferAttribute(linePositions, 3);
  lineGeo.setAttribute("position", lineAttr);
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xdff2ff,
    transparent: true,
    opacity: 0.76,
  });
  const fishingLine = new THREE.Line(lineGeo, lineMat);
  fishingLine.frustumCulled = false;
  scene.add(fishingLine);

  // ---- 4. Persistent Cooler (Fish) & Storebox (Materials) Inventory ----
  const inventory = {
    fish: [],
    materials: [],
    version: 0,
  };
  let nextFishUid = 1;

  function addFishToCooler(speciesObj, weightKg, isPerfect) {
    inventory.fish.unshift({
      id: nextFishUid++,
      speciesKey: speciesObj.key || "cod",
      species: speciesObj.name,
      weightKg,
      perfect: isPerfect,
      col: speciesObj.col,
      belly: speciesObj.belly,
    });
    inventory.version++;
    boat.storageLids.coolerPopTimer = 1.15;
    boat.syncStorageContents(inventory.fish, inventory.materials);
  }

  function addMaterialToStorebox(matDef, qty = 1) {
    let entry = inventory.materials.find((m) => m.id === matDef.id);
    if (!entry) {
      entry = { id: matDef.id, name: matDef.name, desc: matDef.desc, count: 0 };
      inventory.materials.push(entry);
    }
    entry.count += qty;
    inventory.version++;
    boat.storageLids.storeboxPopTimer = 1.15;
    boat.syncStorageContents(inventory.fish, inventory.materials);
    return entry;
  }

  addMaterialToStorebox(MATERIAL_CATALOG[4], 1);
  addMaterialToStorebox(MATERIAL_CATALOG[5], 1);
  boat.storageLids.storeboxPopTimer = 0;

  // ---- 5. Player & Stardew Valley Fishing Minigame State ----
  const player = {
    x: 0.0,
    z: 10.1,
    heading: 0.0,
    walkCycle: 0,
    walkSpeed: 0,
    autoWalkTarget: null,
  };

  const minigame = {
    holding: false,
    barPos: 0.12,
    barVel: 0,
    barSize: 0.27,
    fishPos: 0.22,
    fishVel: 0,
    fishTarget: 0.45,
    fishMoveTimer: 0.6,
    pattern: "smooth",
    difficulty: 0.45,
    onFish: true,
    perfect: true,
    progress: 0.3,
    hasChest: false,
    chestPos: 0.65,
    chestProgress: 0,
    chestCaptured: false,
  };

  const fishing = {
    state: "idle",
    autoFish: false,
    timer: 0,
    stateDuration: 0,
    charge: 0,
    castPower: 0.65,
    calloutText: "",
    calloutTimer: 0,
    bobX: 0,
    bobY: 0,
    bobZ: 0,
    castStartX: 0,
    castStartY: 0,
    castStartZ: 0,
    castEndX: 0,
    castEndZ: 0,
    landStartX: 0,
    landStartY: 0,
    landStartZ: 0,
    pendingCatch: null,
    hookedFish: null,
    initialHookDist: 18,
    hookStrikeT: 0,
    jigImpulse: 0,
    nibbleDip: 0,
    minigame,
    inventory,
    stats: {
      fishCount: 0,
      totalKg: 0,
      partsCount: 2,
      lastCatchText: "",
    },
    statusText: "Hold Space or Click Water to Cast",
  };

  let idleAutoTimer = 1.2;
  let rodBendCurr = 0;
  let rodSideBendCurr = 0;
  let crankAngle = 0;

  const _tipWorld = new THREE.Vector3();
  const _reelWorld = new THREE.Vector3();
  const _leftHandWorld = new THREE.Vector3();
  const _charWorld = new THREE.Vector3();
  const _fwdWorld = new THREE.Vector3();
  const _toBobLocal = new THREE.Vector3();
  const _wf = { h: 0, nx: 0, ny: 1, nz: 0, vx: 0, vy: 0, vz: 0 };

  function showCallout(txt, dur = 1.1) {
    fishing.calloutText = txt;
    fishing.calloutTimer = dur;
  }

  function rebaseOrigin(dx, dz) {
    fishing.bobX -= dx;
    fishing.bobZ -= dz;
    fishing.castStartX -= dx;
    fishing.castStartZ -= dz;
    fishing.castEndX -= dx;
    fishing.castEndZ -= dz;
    fishing.landStartX -= dx;
    fishing.landStartZ -= dz;
    fishSchool.rebaseOrigin(dx, dz);
  }

  function faceNearestOutwardRail() {
    if (player.z > 8.2) player.heading = 0;
    else if (player.x < -1.2) player.heading = -Math.PI / 2;
    else if (player.x > 1.2) player.heading = Math.PI / 2;
    else player.heading = 0;
  }

  function startCharge() {
    if (fishing.state !== "idle") return;
    if (player.z < 8.4 && Math.abs(player.x) < 1.85) {
      player.autoWalkTarget = {
        x: clamp(player.x, -1.2, 1.2),
        z: 10.15,
        heading: 0,
        onArrive: () => {
          fishing.state = "charging";
          fishing.charge = 0.08;
          fishing.timer = 0;
        },
      };
      fishing.statusText = "Stepping up to the fishing rail…";
      return;
    }
    faceNearestOutwardRail();
    fishing.state = "charging";
    fishing.charge = 0.08;
    fishing.timer = 0;
    fishing.statusText = "Charging Cast Power… release at green MAX!";
  }

  function launchCastToWorld(targetX, targetZ, powerOverride = null) {
    boat.root.updateMatrixWorld(true);
    _charWorld.set(player.x, DECK_BOUNDS.floorY + 1.5, player.z);
    boat.hullGroup.localToWorld(_charWorld);

    const targetLocal = _toBobLocal.set(targetX, _charWorld.y, targetZ);
    boat.hullGroup.worldToLocal(targetLocal);
    player.heading = Math.atan2(targetLocal.x - player.x, targetLocal.z - player.z);

    const dx = targetX - _charWorld.x;
    const dz = targetZ - _charWorld.z;
    const d = clamp(Math.hypot(dx, dz), 9, 34);
    const nx = dx / (Math.hypot(dx, dz) || 1);
    const nz = dz / (Math.hypot(dx, dz) || 1);

    fishing.castPower = powerOverride ?? clamp((d - 8) / 24, 0.25, 1.0);
    if (fishing.castPower >= 0.93) {
      showCallout("MAX!", 1.0);
      audio.playChestDing();
    }
    fishing.castEndX = _charWorld.x + nx * d;
    fishing.castEndZ = _charWorld.z + nz * d;
    fishing.state = "casting";
    fishing.timer = 0;
    fishing.stateDuration = 0.6;
    fishing.statusText = "Casting…";
    audio.playCastWhoosh();
  }

  function releaseCharge() {
    if (fishing.state !== "charging") return;
    const pwr = clamp(fishing.charge, 0.2, 1.0);
    boat.root.updateMatrixWorld(true);
    _charWorld.set(player.x, DECK_BOUNDS.floorY + 1.5, player.z);
    boat.hullGroup.localToWorld(_charWorld);

    _fwdWorld
      .set(Math.sin(player.heading), 0, Math.cos(player.heading))
      .transformDirection(boat.hullGroup.matrixWorld);
    _fwdWorld.y = 0;
    _fwdWorld.normalize();

    const dist = 9.5 + pwr * 23;
    launchCastToWorld(
      _charWorld.x + _fwdWorld.x * dist,
      _charWorld.z + _fwdWorld.z * dist,
      pwr,
    );
  }

  function finishStowingCatch() {
    if (fishing.pendingCatch) {
      const { sp, wKg, perfect, bonusMat } = fishing.pendingCatch;
      addFishToCooler(sp, wKg, perfect);
      if (bonusMat) {
        addMaterialToStorebox(bonusMat, 1);
        fishing.stats.partsCount += 1;
      }
      fishing.pendingCatch = null;
      audio.playBobberPlop(false);
    }
  }

  function cancelOrReelIn(msg = "Line retrieved — ready to cast", dayFactor = 0.8) {
    if (fishing.pendingCatch) {
      finishStowingCatch();
    }
    if (fishing.hookedFish) {
      fishSchool.releaseFish(fishing.hookedFish, dayFactor, false);
      fishing.hookedFish = null;
    }
    fishing.state = "idle";
    minigame.holding = false;
    biteAlertSprite.visible = false;
    catchGroup.visible = false;
    fishing.timer = 0;
    fishing.statusText = msg;
  }

  function beginStardewMinigame(fish) {
    fishing.state = "hooked";
    fishing.hookedFish = fish;
    fishing.timer = 0;
    fishing.hookStrikeT = 0.42;
    biteAlertSprite.visible = false;
    showCallout("HIT!", 0.95);

    boat.root.updateMatrixWorld(true);
    _charWorld.set(player.x, DECK_BOUNDS.floorY + 1.0, player.z);
    boat.hullGroup.localToWorld(_charWorld);
    fishSchool.startHookedFight(fish, _charWorld.x, _charWorld.z);
    fishing.initialHookDist = clamp(
      Math.hypot(fish.x - _charWorld.x, fish.z - _charWorld.z),
      10,
      34,
    );

    const beh = fish.species.stardew || getStardewBehaviorForSpecies(fish.species.name);
    minigame.pattern = beh.pattern;
    minigame.difficulty = beh.difficulty;
    minigame.barSize = 0.27;
    minigame.barPos = 0.08;
    minigame.barVel = 0;
    minigame.fishPos = 0.18;
    minigame.fishVel = 0;
    minigame.fishTarget = 0.42;
    minigame.fishMoveTimer = 0.65;
    minigame.progress = 0.3;
    minigame.perfect = true;
    minigame.onFish = true;

    minigame.hasChest = Math.random() < (fishing.castPower > 0.9 ? 0.68 : 0.42);
    minigame.chestPos = 0.35 + Math.random() * 0.48;
    minigame.chestProgress = 0;
    minigame.chestCaptured = false;

    fishing.statusText = `Hooked ${fish.species.name}! Hold/Tap Space or Mouse to keep Fish in Green Bar!`;
    ocean.spawnRipple(fish.x, fish.z, 4.2);
    audio.playBobberPlop(true);
  }

  function onActionDown(waterPoint = null, dayFactor = 0.8) {
    player.autoWalkTarget = null;
    if (fishing.state === "idle") {
      if (waterPoint) {
        if (player.z < 8.2 && Math.abs(player.x) < 1.8) {
          const wp = { x: waterPoint.x, z: waterPoint.z };
          player.autoWalkTarget = {
            x: clamp(player.x, -1.2, 1.2),
            z: 10.15,
            heading: 0,
            onArrive: () => launchCastToWorld(wp.x, wp.z),
          };
          fishing.statusText = "Moving to rail to cast…";
        } else {
          launchCastToWorld(waterPoint.x, waterPoint.z);
        }
      } else {
        startCharge();
      }
    } else if (fishing.state === "bite" && fishing.hookedFish) {
      beginStardewMinigame(fishing.hookedFish);
      minigame.holding = true;
    } else if (fishing.state === "waiting") {
      fishing.jigImpulse = 1.0;
      ocean.spawnRipple(fishing.bobX, fishing.bobZ, 1.8);
      fishSchool.notifyLurePulse(fishing.bobX, fishing.bobZ, 24, dayFactor);
      fishing.statusText = "Twitched lure — enticing nearby fish…";
    } else if (fishing.state === "hooked") {
      minigame.holding = true;
    } else if (fishing.state === "landed") {
      cancelOrReelIn("Stowed in Fish Cooler! Ready to cast", dayFactor);
    }
  }

  function onActionUp() {
    if (fishing.state === "charging") {
      releaseCharge();
    }
    minigame.holding = false;
  }

  function walkToFishingRailAndCast() {
    if (fishing.state !== "idle") return;
    player.autoWalkTarget = {
      x: 0,
      z: 10.15,
      heading: 0,
      onArrive: () => {
        boat.root.updateMatrixWorld(true);
        _charWorld.set(0, DECK_BOUNDS.floorY, 10.15);
        boat.hullGroup.localToWorld(_charWorld);
        const nearFish = fishSchool.findNearestCruiseFish(_charWorld.x, _charWorld.z);
        if (nearFish) {
          launchCastToWorld(nearFish.x, nearFish.z);
        } else {
          startCharge();
          fishing.charge = 0.78;
          releaseCharge();
        }
      },
    };
  }

  function collectSalvageReward() {
    const matDef =
      MATERIAL_CATALOG[Math.floor(Math.random() * MATERIAL_CATALOG.length)];
    addMaterialToStorebox(matDef, 1);
    fishing.stats.partsCount += 1;
    audio.playChestDing();
    return matDef;
  }

  function stepStardewFishIcon(dt) {
    const m = minigame;
    m.fishMoveTimer -= dt;
    if (m.fishMoveTimer <= 0) {
      const d = m.difficulty;
      if (m.pattern === "smooth") {
        m.fishTarget = clamp(m.fishPos + (Math.random() - 0.5) * (0.42 + d * 0.3), 0.06, 0.94);
        m.fishMoveTimer = 0.85 + Math.random() * 0.95;
      } else if (m.pattern === "dart") {
        if (Math.random() < 0.45) {
          m.fishTarget = m.fishPos;
          m.fishMoveTimer = 0.75 + Math.random() * 0.8;
        } else {
          m.fishTarget = clamp(m.fishPos + (Math.random() - 0.5) * 0.55, 0.06, 0.94);
          m.fishMoveTimer = 0.45 + Math.random() * 0.5;
        }
      } else if (m.pattern === "floater") {
        m.fishTarget = clamp(0.45 + Math.random() * 0.48 - (Math.random() < 0.25 ? 0.3 : 0), 0.08, 0.95);
        m.fishMoveTimer = 0.7 + Math.random() * 0.85;
      } else if (m.pattern === "sinker") {
        m.fishTarget = clamp(0.06 + Math.random() * 0.42 + (Math.random() < 0.28 ? 0.35 : 0), 0.05, 0.9);
        m.fishMoveTimer = 0.75 + Math.random() * 0.85;
      } else {
        m.fishTarget = Math.random() < 0.25 ? m.fishPos : 0.06 + Math.random() * 0.88;
        m.fishMoveTimer = 0.6 + Math.random() * 0.85;
      }
    }

    const accelK = 5.5 + m.difficulty * 6.5;
    const dampK = 3.8;
    const acc = (m.fishTarget - m.fishPos) * accelK - m.fishVel * dampK;
    m.fishVel += acc * dt;
    m.fishPos += m.fishVel * dt;
    if (m.fishPos < 0.04) {
      m.fishPos = 0.04;
      m.fishVel = Math.max(0, m.fishVel);
    } else if (m.fishPos > 0.96) {
      m.fishPos = 0.96;
      m.fishVel = Math.min(0, m.fishVel);
    }
  }

  // ---- 6. Per-Frame Simulation & TrawlermanCharacter Pose Choreography ----
  function update(dt, { moveLocalX, moveLocalZ, dayFactor, rainAmt }) {
    if (fishing.calloutTimer > 0) {
      fishing.calloutTimer -= dt;
      if (fishing.calloutTimer <= 0) fishing.calloutText = "";
    }

    let vx = 0;
    let vz = 0;
    const canWalkFreely =
      fishing.state === "idle" ||
      fishing.state === "waiting" ||
      fishing.state === "landed";

    if (Math.hypot(moveLocalX, moveLocalZ) > 0.01 && canWalkFreely) {
      player.autoWalkTarget = null;
      if (fishing.state === "waiting" && player.z < 7.2 && Math.abs(player.x) < 1.6) {
        cancelOrReelIn("Stepped away from rail — line retrieved", dayFactor);
      }
      if (fishing.state === "landed") {
        cancelOrReelIn("Stowed catch in Fish Cooler!", dayFactor);
      }
      const len = Math.hypot(moveLocalX, moveLocalZ);
      const spd = 3.25;
      vx = (moveLocalX / len) * spd;
      vz = (moveLocalZ / len) * spd;
    } else if (player.autoWalkTarget && canWalkFreely) {
      const dx = player.autoWalkTarget.x - player.x;
      const dz = player.autoWalkTarget.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.14) {
        player.x = player.autoWalkTarget.x;
        player.z = player.autoWalkTarget.z;
        player.heading = player.autoWalkTarget.heading ?? player.heading;
        const cb = player.autoWalkTarget.onArrive;
        player.autoWalkTarget = null;
        cb?.();
      } else {
        const spd = Math.min(3.25, dist * 5 + 0.8);
        vx = (dx / dist) * spd;
        vz = (dz / dist) * spd;
      }
    }

    const moveSpd = Math.hypot(vx, vz);
    if (moveSpd > 0.05) {
      const resolved = resolveDeckPosition(player.x + vx * dt, player.z + vz * dt);
      player.x = resolved.x;
      player.z = resolved.z;
      const desiredH = Math.atan2(vx, vz);
      player.heading += wrapAngle(desiredH - player.heading) * Math.min(1, dt * 11);
      player.walkCycle += dt * moveSpd * 3.1;
    }
    player.walkSpeed += (moveSpd - player.walkSpeed) * Math.min(1, dt * 12);

    if (
      moveSpd < 0.05 &&
      (fishing.state === "waiting" ||
        fishing.state === "bite" ||
        fishing.state === "hooked")
    ) {
      boat.root.updateMatrixWorld(true);
      _toBobLocal.set(fishing.bobX, boat.state.y, fishing.bobZ);
      boat.hullGroup.worldToLocal(_toBobLocal);
      const bobHeading = Math.atan2(_toBobLocal.x - player.x, _toBobLocal.z - player.z);
      player.heading += wrapAngle(bobHeading - player.heading) * Math.min(1, dt * 6);
    }

    trawlerman.position.set(player.x, DECK_BOUNDS.floorY, player.z);
    trawlerman.rotation.y = player.heading;

    // Step Ambient Underwater Fish School
    const lureInWater = fishing.state === "waiting" || fishing.state === "bite";
    const baitEvent = fishSchool.updateAmbient(dt, {
      lureActive: lureInWater,
      lureX: fishing.bobX,
      lureZ: fishing.bobZ,
      dayFactor,
      rainAmt,
    });

    if (baitEvent && fishing.state === "waiting") {
      if (baitEvent.type === "nibble") {
        fishing.nibbleDip = 0.09;
        ocean.spawnRipple(fishing.bobX, fishing.bobZ, 1.5);
        audio.playBobberPlop(false);
        fishing.statusText = "Subtle nibble… wait for the '!' strike!";
      } else if (baitEvent.type === "bite") {
        fishing.state = "bite";
        fishing.hookedFish = baitEvent.fish;
        fishing.timer = 0;
        fishing.stateDuration = 2.1;
        biteAlertSprite.visible = true;
        ocean.spawnRipple(fishing.bobX, fishing.bobZ, 3.4);
        audio.playBiteAlert();
        audio.playBobberPlop(true);
        fishing.statusText = "HIT '!' — Click or Press Space NOW!";
      }
    } else if (baitEvent && baitEvent.type === "spit" && fishing.state === "bite") {
      biteAlertSprite.visible = false;
      fishing.hookedFish = null;
      fishing.state = "waiting";
      fishing.statusText = "Too slow — fish let go. Waiting for another…";
    }

    // Idle Auto-Fish AI
    if (fishing.autoFish && !player.autoWalkTarget && moveSpd < 0.05) {
      if (fishing.state === "idle") {
        idleAutoTimer -= dt;
        if (idleAutoTimer <= 0) {
          idleAutoTimer = 1.4;
          walkToFishingRailAndCast();
        }
      } else if (fishing.state === "bite" && fishing.timer > 0.25 && fishing.hookedFish) {
        beginStardewMinigame(fishing.hookedFish);
      } else if (fishing.state === "hooked") {
        const aimPos =
          minigame.hasChest && !minigame.chestCaptured && minigame.progress > 0.52
            ? minigame.chestPos
            : minigame.fishPos;
        const barCenter = minigame.barPos + minigame.barSize * 0.5;
        const predicted = barCenter + minigame.barVel * 0.22;
        minigame.holding = predicted < aimPos;
      }
    }

    fishing.jigImpulse = Math.max(0, fishing.jigImpulse - dt * 3.2);
    fishing.nibbleDip = Math.max(0, fishing.nibbleDip - dt * 1.4);
    fishing.hookStrikeT = Math.max(0, fishing.hookStrikeT - dt);

    boat.root.updateMatrixWorld(true);

    if (fishing.state === "charging") {
      fishing.timer += dt;
      const tri = 1 - Math.abs(((fishing.timer * 1.35) % 2) - 1);
      fishing.charge = clamp(0.08 + tri * 0.94, 0.08, 1.0);
      fishing.statusText = `Cast Power: ${Math.round(fishing.charge * 100)}%`;
    } else if (fishing.state === "casting") {
      fishing.timer += dt;
      const releaseDelay = 0.16;
      if (fishing.timer < releaseDelay) {
        rodTipNode.getWorldPosition(_tipWorld);
        fishing.castStartX = _tipWorld.x;
        fishing.castStartY = _tipWorld.y;
        fishing.castStartZ = _tipWorld.z;
        fishing.bobX = _tipWorld.x;
        fishing.bobY = _tipWorld.y;
        fishing.bobZ = _tipWorld.z;
      } else {
        const u = clamp(
          (fishing.timer - releaseDelay) / (fishing.stateDuration - releaseDelay),
          0,
          1,
        );
        const endWaveY = ocean.getWaveHeight(fishing.castEndX, fishing.castEndZ);
        fishing.bobX = lerp(fishing.castStartX, fishing.castEndX, u);
        fishing.bobZ = lerp(fishing.castStartZ, fishing.castEndZ, u);
        const arcHeight = 3.2 + fishing.castPower * 3.6;
        fishing.bobY =
          lerp(fishing.castStartY, endWaveY, u) + 4 * arcHeight * u * (1 - u);

        if (u >= 1) {
          fishing.state = "waiting";
          fishing.timer = 0;
          fishing.statusText = "Float on the water — watch fish silhouettes below…";
          ocean.spawnRipple(fishing.bobX, fishing.bobZ, 2.4);
          audio.playBobberPlop(false);
          fishSchool.notifyLurePulse(fishing.bobX, fishing.bobZ, 22, dayFactor);
        }
      }
    } else if (fishing.state === "waiting") {
      const wf = ocean.sampleWaveField(fishing.bobX, fishing.bobZ, _wf, 2);
      fishing.bobX += wf.vx * 0.18 * dt;
      fishing.bobZ += wf.vz * 0.18 * dt;
      fishing.bobY = wf.h + 0.012 - fishing.jigImpulse * 0.06 - fishing.nibbleDip;
    } else if (fishing.state === "bite") {
      fishing.timer += dt;
      const pop = 0.62 + Math.sin(Math.min(1, fishing.timer * 8) * Math.PI) * 0.2;
      biteAlertSprite.scale.setScalar(pop);

      if (fishing.hookedFish) {
        fishing.bobX = lerp(fishing.bobX, fishing.hookedFish.x, dt * 4);
        fishing.bobZ = lerp(fishing.bobZ, fishing.hookedFish.z, dt * 4);
      }
      const wf = ocean.sampleWaveField(fishing.bobX, fishing.bobZ, _wf, 2);
      fishing.bobY = wf.h - 0.18 + Math.sin(fishing.timer * 24) * 0.03;
    } else if (fishing.state === "hooked" && fishing.hookedFish) {
      fishing.timer += dt;
      const m = minigame;

      const thrustAcc = 2.95;
      const gravityAcc = -2.45;
      m.barVel += (m.holding ? thrustAcc : gravityAcc) * dt;
      m.barVel = clamp(m.barVel, -1.65, 1.65);
      m.barPos += m.barVel * dt;

      const maxBarPos = 1.0 - m.barSize;
      if (m.barPos <= 0) {
        m.barPos = 0;
        m.barVel = Math.abs(m.barVel) > 0.25 ? -m.barVel * 0.38 : 0;
      } else if (m.barPos >= maxBarPos) {
        m.barPos = maxBarPos;
        m.barVel = 0;
      }

      stepStardewFishIcon(dt);

      const pad = 0.02;
      m.onFish =
        m.fishPos >= m.barPos - pad && m.fishPos <= m.barPos + m.barSize + pad;

      if (m.onFish) {
        m.progress = Math.min(1, m.progress + 0.23 * dt);
        audio.tickReel(dt, 1.15, 0.35 + m.progress * 0.4);
      } else {
        if (fishing.timer > 0.35) m.perfect = false;
        m.progress = Math.max(0, m.progress - 0.145 * dt);
      }

      if (m.hasChest && !m.chestCaptured) {
        const onChest =
          m.chestPos >= m.barPos - 0.015 &&
          m.chestPos <= m.barPos + m.barSize + 0.015;
        if (onChest) {
          m.chestProgress = Math.min(1, m.chestProgress + 0.38 * dt);
          if (m.chestProgress >= 1) {
            m.chestCaptured = true;
            audio.playChestDing();
          }
        } else {
          m.chestProgress = Math.max(0, m.chestProgress - 0.12 * dt);
        }
      }

      _charWorld.set(player.x, DECK_BOUNDS.floorY + 1.0, player.z);
      boat.hullGroup.localToWorld(_charWorld);
      const targetWorldDist = lerp(fishing.initialHookDist, 2.8, m.progress);

      const f = fishing.hookedFish;
      const dx = f.x - _charWorld.x;
      const dz = f.z - _charWorld.z;
      const curDist = Math.max(1.5, Math.hypot(dx, dz));
      const curAng = Math.atan2(dx, dz) + m.fishVel * 0.45 * dt;
      const newDist = lerp(curDist, targetWorldDist, Math.min(1, dt * 4.5));

      f.x = _charWorld.x + Math.sin(curAng) * newDist;
      f.z = _charWorld.z + Math.cos(curAng) * newDist;
      const swimTan =
        curAng + (m.onFish ? Math.PI : 0) + clamp(m.fishVel * 0.8, -0.9, 0.9);
      f.heading += wrapAngle(swimTan - f.heading) * Math.min(1, dt * 6);
      f.tailPhase += dt * (m.onFish ? 9 : 14);
      f.depth = lerp(f.depth, 0.18 + (1 - m.fishPos) * 0.55, Math.min(1, dt * 5));

      const wf = ocean.sampleWaveField(f.x, f.z, _wf, 2);
      f.mesh.position.set(f.x, wf.h + 0.04, f.z);
      f.mesh.rotation.set(-wf.nz * 0.45, f.heading, wf.nx * 0.45, "YXZ");
      f.mat.uniforms.uPhase.value = f.tailPhase;
      f.mat.uniforms.uDepth.value = f.depth;

      f.rippleTimer -= dt;
      if (f.rippleTimer <= 0) {
        f.rippleTimer = m.onFish ? 0.35 : 0.2;
        ocean.spawnRipple(f.x, f.z, m.onFish ? 2.1 : 3.2);
      }

      fishing.bobX = f.x;
      fishing.bobY = wf.h - 0.14;
      fishing.bobZ = f.z;

      if (m.progress >= 1.0) {
        const sp = f.species;
        const wKg = f.weightKg;
        const gotChest = m.chestCaptured;
        const bonusMat = gotChest
          ? MATERIAL_CATALOG[Math.floor(Math.random() * MATERIAL_CATALOG.length)]
          : null;

        fishing.stats.fishCount += 1;
        fishing.stats.totalKg = +(fishing.stats.totalKg + wKg).toFixed(1);

        let partNote = "";
        if (bonusMat) {
          partNote = ` + ${bonusMat.name} (Storebox)!`;
        }
        salvageTagMesh.visible = gotChest;
        setActiveCatchModel(sp.key, wKg);
        catchGroup.visible = true;

        fishing.landStartX = f.x;
        fishing.landStartY = wf.h;
        fishing.landStartZ = f.z;
        fishing.pendingCatch = { sp, wKg, perfect: m.perfect, bonusMat };

        if (m.perfect) showCallout("PERFECT!", 1.8);
        const summary = `${m.perfect ? "★ PERFECT! " : ""}Caught ${sp.name} (${wKg} kg)${partNote}`;
        fishing.stats.lastCatchText = summary;
        fishing.statusText = `${summary} — Inspecting catch…`;

        ocean.spawnRipple(f.x, f.z, 3.6);
        fishSchool.releaseFish(f, dayFactor, true);
        fishing.hookedFish = null;

        fishing.state = "landed";
        minigame.holding = false;
        fishing.timer = 0;
        fishing.stateDuration = 3.6;
        audio.playBobberPlop(true);
        audio.playCatchChime();
      } else if (m.progress <= 0.0) {
        audio.playBobberPlop(false);
        cancelOrReelIn(`${f.species.name} escaped!`, dayFactor);
      }
    } else if (fishing.state === "landed") {
      fishing.timer += dt;
      if (fishing.timer >= fishing.stateDuration) {
        finishStowingCatch();
        cancelOrReelIn("Stowed in Fish Cooler! Ready to cast", dayFactor);
      }
    }

    // ---- 7. Pose Choreography on TrawlermanCharacter ----
    const t = ocean.uniforms.uTime.value;
    const walkW = clamp(player.walkSpeed / 2.6, 0, 1);
    const wc = player.walkCycle;

    const seaRollComp = -boat.state.roll * 0.3;
    const seaPitchComp = -boat.state.pitch * 0.24;
    const breath = Math.sin(t * 2.1) * 0.018;

    const lHipX = Math.sin(wc) * 0.48 * walkW;
    const rHipX = -Math.sin(wc) * 0.48 * walkW;
    const lKneeX = Math.max(0, -Math.cos(wc)) * 0.65 * walkW + (1 - walkW) * 0.05;
    const rKneeX = Math.max(0, Math.cos(wc)) * 0.65 * walkW + (1 - walkW) * 0.05;
    const stanceSpread = (1 - walkW) * 0.04;

    leftLeg.hipPivot.rotation.set(lHipX, 0, stanceSpread);
    leftLeg.kneePivot.rotation.x = lKneeX;
    rightLeg.hipPivot.rotation.set(rHipX, 0, -stanceSpread);
    rightLeg.kneePivot.rotation.x = rKneeX;

    body.position.y =
      Math.abs(Math.cos(wc)) * 0.038 * walkW + (1 - walkW) * Math.sin(t * 2.1) * 0.012;

    let tgtSpineX = seaPitchComp + breath + walkW * 0.05;
    let tgtSpineY = Math.sin(wc) * 0.07 * walkW;
    let tgtSpineZ = seaRollComp + Math.sin(wc * 0.5) * 0.025 * walkW;

    let tgtNeckX = -tgtSpineX * 0.4 + Math.sin(t * 0.9) * 0.018;
    let tgtNeckY = -tgtSpineY * 0.5;

    let rShX = -0.5 + Math.sin(wc) * 0.12 * walkW;
    let rShY = -0.08;
    let rShZ = -0.1;
    let rElX = -0.52;

    let lShX = Math.sin(wc + Math.PI) * 0.34 * walkW - (1 - walkW) * 0.18;
    let lShY = 0.08;
    let lShZ = 0.08;
    let lElX = -0.28 - walkW * 0.2;

    // `desiredRodAngle`: 0.0 = DEAD VERTICAL STRAIGHT UP (+Y), +1.05 = angled forward over water (+Z)
    let desiredRodAngle = 0.72 - walkW * 0.18 - breath * 0.25;
    let tgtRodBend = 0.05;
    let tgtRodSide = 0;

    if (fishing.state === "charging") {
      const p = fishing.charge;
      tgtSpineX = -0.18 - p * 0.14;
      tgtSpineY = -0.34 - p * 0.18;
      rShX = -1.85 - p * 0.35;
      rShZ = -0.16;
      rElX = -0.52;
      lShX = -1.42 - p * 0.18;
      lShY = -0.45;
      lElX = -0.7;
      desiredRodAngle = -0.35 - p * 0.35;
      tgtRodBend = -0.18 - p * 0.26;
    } else if (fishing.state === "casting") {
      const u = clamp(fishing.timer / 0.34, 0, 1);
      const snap = u < 0.45 ? u / 0.45 : 1;
      const settle = u >= 0.45 ? (u - 0.45) / 0.55 : 0;
      tgtSpineX = lerp(-0.28, 0.2, snap) - settle * 0.1;
      tgtSpineY = lerp(-0.44, 0.12, snap) * (1 - settle * 0.7);
      rShX = lerp(-2.1, -0.72, snap);
      rElX = lerp(-0.52, -0.46, snap);
      lShX = lerp(-1.5, -0.62, snap);
      lShY = -0.42;
      lElX = -0.6;
      desiredRodAngle = lerp(-0.55, 1.16, snap) - settle * 0.12;
      tgtRodBend =
        u < 0.38 ? -0.35 : Math.sin((u - 0.38) * 14) * 0.36 * (1 - settle * 0.6);
    } else if (fishing.state === "waiting" || fishing.state === "bite") {
      const isBite = fishing.state === "bite";
      const jig = fishing.jigImpulse;
      tgtSpineX = 0.05 + seaPitchComp;
      rShX = -0.64 - jig * 0.25 + (isBite ? 0.12 : 0);
      rShY = -0.12;
      rElX = -0.58 - jig * 0.18;
      lShX = -0.62;
      lShY = -0.42;
      lElX = -0.74;
      desiredRodAngle = 1.05 - jig * 0.25 + (isBite ? 0.12 : 0);
      tgtRodBend =
        0.1 +
        fishing.nibbleDip * 1.4 +
        (isBite ? 0.52 + Math.sin(fishing.timer * 24) * 0.15 : 0) -
        jig * 0.16;
    } else if (fishing.state === "hooked") {
      const strike = fishing.hookStrikeT > 0 ? fishing.hookStrikeT / 0.42 : 0;
      const onF = minigame.onFish;
      const pump = minigame.holding ? Math.sin(t * 6.0) * 0.12 : 0;
      const strainShake = !onF ? Math.sin(t * 28) * 0.1 : Math.sin(t * 10) * 0.03;

      tgtSpineX = -0.18 - (onF ? 0.08 : 0.22) - strike * 0.22 + pump * 0.28;
      rShX = -0.95 - strike * 0.42 + pump;
      rShY = -0.14;
      rElX = -0.68;

      if (minigame.holding || onF) {
        crankAngle += dt * (minigame.holding ? 18 : 9);
      }
      reelCrank.rotation.x = crankAngle;
      lShX = -0.78 + Math.sin(crankAngle) * 0.08;
      lShY = -0.46;
      lElX = -0.82 + Math.cos(crankAngle) * 0.07;

      desiredRodAngle = 0.58 - strike * 0.35 + pump * 0.26;
      tgtRodBend = (onF ? 0.72 : 1.08) + strainShake;
      tgtRodSide = clamp(minigame.fishVel * 0.35, -0.3, 0.3);
    } else if (fishing.state === "landed") {
      // Rod held STRAIGHT UP in right hand; left hand holds the fish up at chest/face level; head looks at fish!
      tgtSpineX = -0.05;
      tgtSpineY = -0.08;
      tgtNeckX = 0.22;
      tgtNeckY = 0.24;

      rShX = -1.08;
      rShY = -0.05;
      rShZ = -0.14;
      rElX = -0.82;
      desiredRodAngle = 0.03; // STRAIGHT UP!
      tgtRodBend = 0.22;
      tgtRodSide = 0.14;

      lShX = -1.12;
      lShY = -0.34;
      lShZ = 0.08;
      lElX = -0.74;
    }

    const tgtRodPitch = desiredRodAngle - (rShX + rElX);

    const poseLerp = Math.min(1, dt * 13);
    spinePivot.rotation.x = lerp(spinePivot.rotation.x, tgtSpineX, poseLerp);
    spinePivot.rotation.y = lerp(spinePivot.rotation.y, tgtSpineY, poseLerp);
    spinePivot.rotation.z = lerp(spinePivot.rotation.z, tgtSpineZ, poseLerp);
    neckPivot.rotation.x = lerp(neckPivot.rotation.x, tgtNeckX, poseLerp);
    neckPivot.rotation.y = lerp(neckPivot.rotation.y, tgtNeckY, poseLerp);

    rightArm.shoulder.rotation.x = lerp(rightArm.shoulder.rotation.x, rShX, poseLerp);
    rightArm.shoulder.rotation.y = lerp(rightArm.shoulder.rotation.y, rShY, poseLerp);
    rightArm.shoulder.rotation.z = lerp(rightArm.shoulder.rotation.z, rShZ, poseLerp);
    rightArm.elbow.rotation.x = lerp(rightArm.elbow.rotation.x, rElX, poseLerp);

    leftArm.shoulder.rotation.x = lerp(leftArm.shoulder.rotation.x, lShX, poseLerp);
    leftArm.shoulder.rotation.y = lerp(leftArm.shoulder.rotation.y, lShY, poseLerp);
    leftArm.shoulder.rotation.z = lerp(leftArm.shoulder.rotation.z, lShZ, poseLerp);
    leftArm.elbow.rotation.x = lerp(leftArm.elbow.rotation.x, lElX, poseLerp);

    rodRoot.rotation.x = lerp(rodRoot.rotation.x, tgtRodPitch, poseLerp);

    rodBendCurr = lerp(rodBendCurr, tgtRodBend, Math.min(1, dt * 16));
    rodSideBendCurr = lerp(rodSideBendCurr, tgtRodSide, Math.min(1, dt * 10));
    for (let i = 0; i < ROD_SEGS; i++) {
      const w = (i + 1) / ROD_SEGS;
      rodSegments[i].rotation.x = (rodBendCurr / ROD_SEGS) * (0.55 + 0.9 * w);
      rodSegments[i].rotation.z = (-rodSideBendCurr / ROD_SEGS) * (0.55 + 0.9 * w);
    }

    // ---- 8. Update World-Space Float, Grabbed Fish & 20-Point Line ----
    boat.root.updateMatrixWorld(true);
    rodTipNode.getWorldPosition(_tipWorld);
    reelGroup.getWorldPosition(_reelWorld);
    leftArm.hand.getWorldPosition(_leftHandWorld);

    if (fishing.state === "idle" || fishing.state === "charging") {
      const swayX = Math.sin(t * 2.8 + player.walkCycle) * 0.04;
      const swayZ = Math.cos(t * 2.3 + player.walkCycle) * 0.04;
      fishing.bobX = _tipWorld.x + swayX;
      fishing.bobY = _tipWorld.y - 0.36;
      fishing.bobZ = _tipWorld.z + swayZ;
      bobberGroup.visible = true;
      spoonLure.visible = true;
      bobberGroup.position.set(fishing.bobX, fishing.bobY, fishing.bobZ);
      bobberGroup.rotation.set(swayZ * 0.8, 0, -swayX * 0.8);
    } else if (fishing.state === "landed") {
      const grabT = clamp(fishing.timer / 0.38, 0, 1);
      const ease = 1 - Math.pow(1 - grabT, 3);
      const fx = lerp(fishing.landStartX, _leftHandWorld.x, ease);
      const fz = lerp(fishing.landStartZ, _leftHandWorld.z, ease);
      const fy =
        lerp(fishing.landStartY, _leftHandWorld.y, ease) +
        Math.sin(grabT * Math.PI) * 1.1;

      fishing.bobX = fx;
      fishing.bobY = fy;
      fishing.bobZ = fz;

      bobberGroup.visible = true;
      spoonLure.visible = false;
      bobberGroup.position.set(
        lerp(_tipWorld.x, fx, 0.55),
        lerp(_tipWorld.y, fy, 0.55),
        lerp(_tipWorld.z, fz, 0.55),
      );
      bobberGroup.rotation.set(0, 0, 0);

      const wriggle =
        Math.sin(fishing.timer * 18) * 0.16 * Math.exp(-fishing.timer * 0.45);
      catchGroup.position.set(fx, fy, fz);
      catchGroup.rotation.set(0.06, boat.state.h + player.heading + 0.35, wriggle);
      if (activeCatchFishMesh?.userData?.swim) {
        const flopAmp = 1.3 * Math.exp(-fishing.timer * 0.4) + 0.22;
        activeCatchFishMesh.userData.swim(fishing.timer * 2.6, flopAmp);
      }
    } else {
      bobberGroup.visible = fishing.state !== "hooked";
      spoonLure.visible = fishing.state === "casting";
      bobberGroup.position.set(fishing.bobX, fishing.bobY, fishing.bobZ);
      bobberGroup.rotation.set(
        Math.sin(t * 3.1) * 0.14,
        0,
        Math.cos(t * 2.7) * 0.14,
      );
    }

    lineAttr.setXYZ(0, _reelWorld.x, _reelWorld.y, _reelWorld.z);
    lineAttr.setXYZ(1, _tipWorld.x, _tipWorld.y, _tipWorld.z);

    const spanDist = Math.hypot(
      fishing.bobX - _tipWorld.x,
      fishing.bobY - _tipWorld.y,
      fishing.bobZ - _tipWorld.z,
    );
    const sagAmt =
      fishing.state === "hooked"
        ? minigame.onFish
          ? 0.04
          : 0.01
        : fishing.state === "landed"
          ? 0.02
          : fishing.state === "bite"
            ? 0.04
            : fishing.state === "casting"
              ? 0.22
              : clamp(spanDist * 0.075, 0.03, 1.35);

    const vib =
      fishing.state === "hooked" && !minigame.onFish ? Math.sin(t * 58) * 0.03 : 0;

    for (let i = 2; i < LINE_PTS; i++) {
      const u = (i - 1) / (LINE_PTS - 2);
      const lx = lerp(_tipWorld.x, fishing.bobX, u);
      const lz = lerp(_tipWorld.z, fishing.bobZ, u);
      const sag = 4 * u * (1 - u) * sagAmt;
      const ly =
        lerp(_tipWorld.y, fishing.bobY, u) - sag + Math.sin(u * Math.PI) * vib;
      lineAttr.setXYZ(i, lx, ly, lz);
    }
    lineAttr.needsUpdate = true;

    if (fishing.state === "hooked" && !minigame.onFish) {
      lineMat.color.setHex(0xffb27a);
    } else {
      lineMat.color.setHex(0xdff2ff);
    }
  }

  return {
    charRoot: trawlerman,
    player,
    fishing,
    inventory,
    fishSchool,
    rebaseOrigin,
    onActionDown,
    onActionUp,
    cancelOrReelIn,
    walkToFishingRailAndCast,
    collectSalvageReward,
    update,
  };
}
