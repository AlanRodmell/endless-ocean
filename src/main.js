import * as THREE from "three";
import { createOceanSystem, SKY_GLSL } from "./ocean.js";
import { createBoatSystem, DECK_BOUNDS } from "./boat.js";
import { createAudioSystem } from "./audio.js";
import { createFishermanSystem } from "./fisherman.js";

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

const maxPR = Math.min(window.devicePixelRatio || 1, 1.5);
let pr = maxPR;
renderer.setPixelRatio(pr);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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
const fisherman = createFishermanSystem(scene, boat, ocean, audio);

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
  uniforms: {
    uTime: ocean.uniforms.uTime,
    uSun: ocean.uniforms.uSun,
    uMoon: ocean.uniforms.uMoon,
    uCloud: ocean.uniforms.uCloud,
    uFogK: ocean.uniforms.uFogK,
    uRain: ocean.uniforms.uRain,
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
}

// ---- Waypoint Beacon & Zero-Allocation Tow Line ----
const wpMarker = new THREE.Group();
wpMarker.visible = false;
scene.add(wpMarker);
const wpRing = new THREE.Mesh(
  new THREE.RingGeometry(1.3, 1.95, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0x5cd6ff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  }),
);
const wpCore = new THREE.Mesh(
  new THREE.CylinderGeometry(0.1, 0.1, 2.2, 10),
  new THREE.MeshBasicMaterial({
    color: 0x9cf2ff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  }),
);
wpCore.position.y = 1.1;
wpMarker.add(wpRing, wpCore);

const towPositions = new Float32Array(6);
const towGeo = new THREE.BufferGeometry();
const towPosAttr = new THREE.BufferAttribute(towPositions, 3);
towGeo.setAttribute("position", towPosAttr);
const towLine = new THREE.Line(
  towGeo,
  new THREE.LineBasicMaterial({
    color: 0x66eeff,
    transparent: true,
    opacity: 0.7,
  }),
);
towLine.visible = false;
towLine.frustumCulled = false;
scene.add(towLine);

// ---- Exterior Camera Presets & 3rd-Person On-Deck Camera ----
const CAM_PRESETS = {
  rail: { dist: 18.5, pitch: 0.21, lookY: 2.5 },
  idle: { dist: 42, pitch: 0.24, lookY: 2.2 },
  sea: { dist: 105, pitch: 0.29, lookY: 2.0 },
};

let camPreset = "idle";
let onDeck = false;
let yaw = 0.68;
let pitch = CAM_PRESETS.idle.pitch;
let dist = CAM_PRESETS.idle.dist;
let targetDist = dist;
let targetPitch = pitch;
let lookY = CAM_PRESETS.idle.lookY;
const camTarget = new THREE.Vector3();

// 3rd-Person On-Deck Orbit Camera around the Fisherman (in hullGroup local angles)
const deckCam = {
  yaw: 0.22, // 0 = behind fisherman looking aft (+Z) over stern rail
  pitch: 0.3,
  dist: 3.9,
  targetDist: 3.9,
};
const _deckFocus = new THREE.Vector3();
const _deckCamPos = new THREE.Vector3();
const _deckUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _stationMeshes = boat.stations.map((s) => s.mesh);
let promptToastTimer = 0;

// Current weather/day values cached for event handlers
let curDayFactor = 0.8;
let curRainAmt = 0;

// ---- Deck Storage & Workbench Modal Controller ----
let activeStorageTab = null; // 'cooler' | 'storebox' | 'workbench' | null
let lastRenderedInvVersion = -1;

function renderStorageModalContent() {
  if (!activeStorageTab) return;
  const inv = fisherman.inventory;
  const listEl = $("storageList");
  listEl.innerHTML = "";

  for (const btn of document.querySelectorAll("[data-tab]")) {
    btn.classList.toggle("active", btn.dataset.tab === activeStorageTab);
  }

  if (activeStorageTab === "cooler") {
    const totalKg = inv.fish.reduce((s, f) => s + f.weightKg, 0);
    $("storageSubLeft").textContent = "Insulated Stern Ice Chest (Fish Catch)";
    $("storageSubRight").textContent =
      `${inv.fish.length} fish · ${totalKg.toFixed(1)} kg`;

    if (inv.fish.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent =
        "No fish on ice yet — cast off the stern rail to fill the cooler!";
      listEl.appendChild(empty);
      return;
    }

    for (const item of inv.fish) {
      const row = document.createElement("div");
      row.className = "storage-row";
      const hex = "#" + (item.col || 0x3b6d8c).toString(16).padStart(6, "0");
      row.innerHTML = `
        <div class="storage-row-left">
          <span class="swatch-dot" style="background:${hex}"></span>
          <div>
            <div class="item-name">${item.species}</div>
            <div class="item-desc">Fresh on crushed ice · Catch #${item.id}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${item.perfect ? '<span class="badge-perfect">★ Perfect</span>' : ""}
          <span class="badge-qty">${item.weightKg.toFixed(1)} kg</span>
        </div>
      `;
      listEl.appendChild(row);
    }
  } else if (activeStorageTab === "storebox") {
    const totalParts = inv.materials.reduce((s, m) => s + m.count, 0);
    $("storageSubLeft").textContent =
      "Iron-Bound Sea Chest (Salvaged Parts & Materials)";
    $("storageSubRight").textContent =
      `${inv.materials.length} types · ${totalParts} total`;

    if (inv.materials.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent =
        "Storebox is empty — capture golden Salvage Chests while fishing or click drifting crates near the hull.";
      listEl.appendChild(empty);
      return;
    }

    for (const mat of inv.materials) {
      const row = document.createElement("div");
      row.className = "storage-row";
      row.innerHTML = `
        <div>
          <div class="item-name">${mat.name}</div>
          <div class="item-desc">${mat.desc}</div>
        </div>
        <span class="badge-qty">×${mat.count}</span>
      `;
      listEl.appendChild(row);
    }
  } else if (activeStorageTab === "workbench") {
    const totalParts = inv.materials.reduce((s, m) => s + m.count, 0);
    $("storageSubLeft").textContent =
      "Port-Side Repair & Crafting Bench";
    $("storageSubRight").textContent = `${totalParts} materials in Storebox`;

    const sysRows = [
      ["Diesel Engine", boat.systems.engine, "Requires valves, gaskets & fuel line"],
      ["Hull & Bilge", boat.systems.bilge, "Requires oak planking & hull plates"],
      ["Deck & Bridge Lights", boat.systems.lights, "Requires tinned wire & stator coil"],
      ["Marine Radar", boat.systems.radar, "Requires stator coil & tinned wire"],
    ];
    for (const [label, status, note] of sysRows) {
      const row = document.createElement("div");
      row.className = "storage-row";
      row.innerHTML = `
        <div>
          <div class="item-name">${label}</div>
          <div class="item-desc">${note}</div>
        </div>
        <span class="badge-qty" style="text-transform:capitalize">${status}</span>
      `;
      listEl.appendChild(row);
    }
  }
}

function openStorageModal(tab) {
  activeStorageTab = tab;
  boat.storageLids.coolerOpen = tab === "cooler";
  boat.storageLids.storeboxOpen = tab === "storebox";
  $("storageModal").classList.add("visible");
  lastRenderedInvVersion = fisherman.inventory.version;
  renderStorageModalContent();
}

function closeStorageModal() {
  activeStorageTab = null;
  boat.storageLids.coolerOpen = false;
  boat.storageLids.storeboxOpen = false;
  $("storageModal").classList.remove("visible");
}

function showDeckPrompt(text, duration = 0) {
  const el = $("deckPrompt");
  if (!text) {
    el.classList.remove("visible");
    return;
  }
  el.textContent = text;
  el.classList.add("visible");
  if (duration > 0) promptToastTimer = duration;
}

function setOnDeck(active) {
  onDeck = active;
  $("toDeckBtn").classList.toggle("active", onDeck);
  $("toDeckBtn").textContent = onDeck
    ? "Leave Deck (E)"
    : "To Deck · 3rd Person (E)";
  if (onDeck) {
    for (const btn of document.querySelectorAll("[data-cam]")) {
      btn.classList.remove("active");
    }
    showDeckPrompt(
      "3rd-Person Deck — WASD walk · Drag orbit · Click water or hold Space to Fish!",
      3.8,
    );
  } else {
    camera.up.set(0, 1, 0);
    for (const btn of document.querySelectorAll("[data-cam]")) {
      btn.classList.toggle("active", btn.dataset.cam === camPreset);
    }
    showDeckPrompt("");
  }
}

function setCameraPreset(name) {
  const p = CAM_PRESETS[name];
  if (!p) return;
  camPreset = name;
  targetDist = p.dist;
  targetPitch = p.pitch;
  lookY = p.lookY;
  if (onDeck) setOnDeck(false);
  else {
    for (const btn of document.querySelectorAll("[data-cam]")) {
      btn.classList.toggle("active", btn.dataset.cam === name);
    }
  }
}

const raycaster = new THREE.Raycaster();
const ptrNDC = new THREE.Vector2();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hitPt = new THREE.Vector3();
let ptrState = null;
let waypoint = null;

function screenToOcean(clientX, clientY, planeY = 0) {
  const rect = canvas.getBoundingClientRect();
  ptrNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ptrNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ptrNDC, camera);
  dragPlane.constant = -planeY;
  if (!raycaster.ray.intersectPlane(dragPlane, hitPt)) return null;
  const h1 = ocean.getWaveHeight(hitPt.x, hitPt.z);
  dragPlane.constant = -h1;
  raycaster.ray.intersectPlane(dragPlane, hitPt);
  return { x: hitPt.x, z: hitPt.z };
}

function findHoveredStation(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  ptrNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ptrNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ptrNDC, camera);
  const hits = raycaster.intersectObjects(_stationMeshes, true);
  if (hits.length === 0) return null;
  const id = hits[0].object.userData.stationId;
  return boat.stations.find((s) => s.id === id) || null;
}

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  const fState = fisherman.fishing.state;

  // During "!" Bite or active Stardew Catch-Bar minigame (Left Click), control the fishing bar directly!
  if (e.button === 0 && (fState === "bite" || fState === "hooked")) {
    fisherman.onActionDown(null, curDayFactor);
    ptrState = {
      mode: "stardewHold",
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: false,
    };
    return;
  }

  if (onDeck) {
    ptrState = {
      mode: "deckOrbit",
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: false,
    };
    return;
  }

  const rect = canvas.getBoundingClientRect();
  ptrNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  ptrNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ptrNDC, camera);

  const hitBoat = raycaster.intersectObjects(boat.root.children, true).length > 0;
  const pt = screenToOcean(e.clientX, e.clientY, boat.state.y);
  const nearBoat =
    pt && Math.hypot(pt.x - boat.state.x, pt.z - boat.state.z) < 12;

  if ((hitBoat || nearBoat || e.shiftKey) && pt) {
    waypoint = null;
    ptrState = {
      mode: "boat",
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: false,
      offX: boat.state.x - pt.x,
      offZ: boat.state.z - pt.z,
      tx: boat.state.x,
      tz: boat.state.z,
    };
    canvas.style.cursor = "grabbing";
  } else {
    ptrState = {
      mode: "orbit",
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: false,
    };
  }
});

canvas.addEventListener("pointermove", (e) => {
  if (!ptrState) {
    if (onDeck) {
      const st = findHoveredStation(e.clientX, e.clientY);
      canvas.style.cursor = st ? "pointer" : "crosshair";
      if (promptToastTimer <= 0) {
        if (st?.id === "cooler") {
          const n = fisherman.inventory.fish.length;
          showDeckPrompt(`Fish Cooler (${n} fish on ice) — Click to open`);
        } else if (st?.id === "storebox") {
          const n = fisherman.inventory.materials.reduce((s, m) => s + m.count, 0);
          showDeckPrompt(`Materials Storebox (${n} items) — Click to open`);
        } else {
          showDeckPrompt(st ? `${st.label} — ${st.hint}` : "");
        }
      }
      return;
    }
    const rect = canvas.getBoundingClientRect();
    ptrNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    ptrNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ptrNDC, camera);
    const over = raycaster.intersectObjects(boat.root.children, true).length > 0;
    canvas.style.cursor = over ? "grab" : "";
    return;
  }
  if (Math.hypot(e.clientX - ptrState.sx, e.clientY - ptrState.sy) > 5) {
    ptrState.moved = true;
  }
  if (ptrState.mode === "deckOrbit") {
    deckCam.yaw -= (e.clientX - ptrState.lx) * 0.0055;
    deckCam.pitch = Math.max(
      0.08,
      Math.min(1.12, deckCam.pitch + (e.clientY - ptrState.ly) * 0.0045),
    );
    ptrState.lx = e.clientX;
    ptrState.ly = e.clientY;
  } else if (ptrState.mode === "stardewHold") {
    // Keep pointer purely dedicated to holding/feathering the Stardew green bar!
    ptrState.lx = e.clientX;
    ptrState.ly = e.clientY;
  } else if (ptrState.mode === "boat") {
    const pt = screenToOcean(e.clientX, e.clientY, boat.state.y);
    if (pt) {
      ptrState.tx = pt.x + ptrState.offX;
      ptrState.tz = pt.z + ptrState.offZ;
    }
  } else {
    yaw -= (e.clientX - ptrState.lx) * 0.005;
    targetPitch = Math.min(
      1.3,
      Math.max(0.05, targetPitch + (e.clientY - ptrState.ly) * 0.004),
    );
    pitch = targetPitch;
    ptrState.lx = e.clientX;
    ptrState.ly = e.clientY;
  }
});

canvas.addEventListener("pointerup", (e) => {
  if (!ptrState) return;
  if (ptrState.mode === "stardewHold") {
    fisherman.onActionUp();
  } else if (!ptrState.moved && ptrState.mode === "deckOrbit") {
    const st = findHoveredStation(e.clientX, e.clientY);
    if (st) {
      if (st.id === "helm") {
        setOnDeck(false);
      } else if (st.id === "fishing") {
        if (fisherman.fishing.state === "idle") {
          fisherman.walkToFishingRailAndCast();
          showDeckPrompt("Casting off the stern fishing rail!", 2.2);
        } else {
          fisherman.onActionDown(null, curDayFactor, curRainAmt);
        }
      } else if (st.id === "cooler") {
        openStorageModal("cooler");
      } else if (st.id === "storebox") {
        openStorageModal("storebox");
      } else if (st.id === "workbench") {
        openStorageModal("workbench");
      } else if (st.id === "engine") {
        showDeckPrompt(
          `Engine Hatch — Engine: ${boat.systems.engine} · Bilge: ${boat.systems.bilge} · Storebox parts: ${fisherman.fishing.stats.partsCount}`,
          3.0,
        );
      }
    } else {
      // Check if player clicked a nearby drifting salvage crate/barrel in the water!
      const rect = canvas.getBoundingClientRect();
      ptrNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ptrNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ptrNDC, camera);

      const propMeshes = boat.props.map((p) => p.mesh);
      const hitProps = raycaster.intersectObjects(propMeshes, true);
      if (hitProps.length > 0) {
        const hitObj = hitProps[0].object;
        const propEntry = boat.props.find(
          (p) => p.mesh === hitObj || p.mesh.children.includes(hitObj),
        );
        if (
          propEntry &&
          Math.hypot(propEntry.x - boat.state.x, propEntry.z - boat.state.z) < 42
        ) {
          const mat = fisherman.collectSalvageReward();
          ocean.spawnRipple(propEntry.x, propEntry.z, 3.2);
          const ang = Math.random() * Math.PI * 2;
          propEntry.x = boat.state.x + Math.cos(ang) * 75;
          propEntry.z = boat.state.z + Math.sin(ang) * 75;
          showDeckPrompt(
            `Salvaged ${mat.name} → stored in Materials Storebox!`,
            2.8,
          );
          ptrState = null;
          canvas.style.cursor = "";
          return;
        }
      }

      // Otherwise check if player clicked ocean water (beyond hull) to cast or jig!
      const hitShip = raycaster.intersectObjects(boat.hullGroup.children, true).length > 0;
      if (!hitShip) {
        const pt = screenToOcean(e.clientX, e.clientY, 0);
        if (pt && Math.hypot(pt.x - boat.state.x, pt.z - boat.state.z) < 55) {
          fisherman.onActionDown(pt, curDayFactor, curRainAmt);
        }
      }
    }
  } else if (!ptrState.moved && ptrState.mode === "orbit") {
    const pt = screenToOcean(e.clientX, e.clientY, 0);
    if (pt && Math.hypot(pt.x - camera.position.x, pt.z - camera.position.z) < 550) {
      ocean.spawnRipple(pt.x, pt.z, 3.2);
      if (boat.systems.engine !== "dead") {
        waypoint = { x: pt.x, z: pt.z };
      }
    }
  }
  ptrState = null;
  canvas.style.cursor = "";
});

window.addEventListener(
  "wheel",
  (e) => {
    if (onDeck) {
      deckCam.targetDist = Math.min(
        7.4,
        Math.max(2.0, deckCam.targetDist * (1 + Math.sign(e.deltaY) * 0.08)),
      );
      return;
    }
    targetDist = Math.min(
      260,
      Math.max(11, targetDist * (1 + Math.sign(e.deltaY) * 0.08)),
    );
  },
  { passive: true },
);

// ---- Keyboard ----
const keys = {};
const NAV_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);
window.addEventListener("keydown", (e) => {
  if (e.code === "Escape" && activeStorageTab) {
    closeStorageModal();
    return;
  }
  if (activeStorageTab) return;
  if (NAV_KEYS.has(e.code)) {
    e.preventDefault();
    keys[e.code] = true;
    if (!onDeck) waypoint = null;
  } else if (e.code === "Space" || e.code === "KeyF") {
    e.preventDefault();
    if (!e.repeat) {
      fisherman.onActionDown(null, curDayFactor, curRainAmt);
    }
  } else if (e.code === "KeyR") {
    fisherman.cancelOrReelIn("Line retrieved — ready to cast");
  } else if (e.code === "KeyE") {
    setOnDeck(!onDeck);
  } else if (e.code === "Digit1") {
    setCameraPreset("rail");
  } else if (e.code === "Digit2") {
    setCameraPreset("idle");
  } else if (e.code === "Digit3") {
    setCameraPreset("sea");
  }
});
window.addEventListener("keyup", (e) => {
  if (NAV_KEYS.has(e.code)) keys[e.code] = false;
  if (e.code === "Space" || e.code === "KeyF") {
    fisherman.onActionUp();
  }
});

// ---- Weather & Time-of-Day ----
const WEATHER = {
  sunny: [0.14, 0.0, 0.0, 0.95, 0.9, 0.0],
  cloudy: [0.68, 0.06, 0.0, 1.1, 1.0, 0.25],
  rain: [0.9, 0.24, 0.72, 1.25, 1.1, 0.65],
  storm: [1.0, 0.36, 1.0, 1.5, 1.15, 1.9],
  fog: [0.55, 0.85, 0.0, 0.75, 0.6, 0.0],
};

let baseAmp = 0.65;
let baseChop = 0.75;
let baseBig = 0.55;
let vari = 0.5;
let windSpeed = 1.0;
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
$("autoFishChk").onchange = (e) => {
  fisherman.fishing.autoFish = e.target.checked;
};
$("fov").oninput = (e) => {
  camera.fov = +e.target.value;
  camera.updateProjectionMatrix();
};

const hudFishBtn = $("hudFishBtn");
hudFishBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  fisherman.onActionDown(null, curDayFactor, curRainAmt);
});
window.addEventListener("pointerup", () => {
  if (fisherman.fishing.state === "charging" || fisherman.fishing.minigame.holding) {
    fisherman.onActionUp();
  }
});
$("hudResetBtn").onclick = () => {
  fisherman.cancelOrReelIn("Line retrieved — ready to cast");
};

$("tabCooler").onclick = () => openStorageModal("cooler");
$("tabStorebox").onclick = () => openStorageModal("storebox");
$("tabBench").onclick = () => openStorageModal("workbench");
$("closeStorageBtn").onclick = () => closeStorageModal();
$("hudCoolerBtn").onclick = () =>
  activeStorageTab === "cooler"
    ? closeStorageModal()
    : openStorageModal("cooler");
$("hudStoreboxBtn").onclick = () =>
  activeStorageTab === "storebox"
    ? closeStorageModal()
    : openStorageModal("storebox");

function syncSystemSelects() {
  $("sysEngine").value = boat.systems.engine;
  $("sysBilge").value = boat.systems.bilge;
  $("sysLights").value = boat.systems.lights;
  $("sysRadar").value = boat.systems.radar;
  boat.applySystemsVisuals();
}

function setVesselPreset(name) {
  $("presetDamaged").classList.toggle("active", name === "damaged");
  $("presetPatched").classList.toggle("active", name === "patched");
  $("presetRepaired").classList.toggle("active", name === "repaired");
  if (name === "damaged") {
    boat.systems.engine = "dead";
    boat.systems.bilge = "flooded";
    boat.systems.lights = "flicker";
    boat.systems.radar = "broken";
    waypoint = null;
  } else if (name === "patched") {
    boat.systems.engine = "sputter";
    boat.systems.bilge = "patched";
    boat.systems.lights = "warm";
    boat.systems.radar = "broken";
  } else {
    boat.systems.engine = "repaired";
    boat.systems.bilge = "repaired";
    boat.systems.lights = "full";
    boat.systems.radar = "working";
  }
  syncSystemSelects();
}

$("presetDamaged").onclick = () => setVesselPreset("damaged");
$("presetPatched").onclick = () => setVesselPreset("patched");
$("presetRepaired").onclick = () => setVesselPreset("repaired");

$("sysEngine").onchange = (e) => {
  boat.systems.engine = e.target.value;
  if (boat.systems.engine === "dead") waypoint = null;
  boat.applySystemsVisuals();
};
$("sysBilge").onchange = (e) => {
  boat.systems.bilge = e.target.value;
  boat.applySystemsVisuals();
};
$("sysLights").onchange = (e) => {
  boat.systems.lights = e.target.value;
  boat.applySystemsVisuals();
};
$("sysRadar").onchange = (e) => {
  boat.systems.radar = e.target.value;
  boat.applySystemsVisuals();
};

$("amp").oninput = (e) => (baseAmp = +e.target.value);
$("chop").oninput = (e) => (baseChop = +e.target.value);
$("big").oninput = (e) => (baseBig = +e.target.value);
$("spd").oninput = (e) => (windSpeed = +e.target.value);
$("var").oninput = (e) => (vari = +e.target.value);
$("cyc").oninput = (e) => (cycSpd = +e.target.value);
$("sun").oninput = (e) => {
  setHour(+e.target.value);
  envDirtyTimer = 0;
};
$("wx").onchange = (e) => {
  wxTgt = WEATHER[e.target.value];
  envDirtyTimer = 0;
};

function updateFishingHud() {
  const f = fisherman.fishing;
  const m = f.minigame;
  const showHud = onDeck || f.autoFish || f.state !== "idle";
  const hudEl = $("fishHud");
  hudEl.classList.toggle("visible", showHud);
  hudEl.classList.toggle("bite-alert", f.state === "bite");

  // Floating "MAX!" / "HIT!" / "PERFECT!" callout badge
  const callEl = $("fishCallout");
  if (f.calloutText) {
    callEl.textContent = f.calloutText;
    callEl.classList.add("visible");
  } else {
    callEl.classList.remove("visible");
  }

  // Stardew Valley Vertical Catch-Bar Minigame widget
  const sdBar = $("stardewBar");
  if (f.state === "hooked") {
    sdBar.classList.add("visible");
    sdBar.classList.toggle("escaping", !m.onFish);

    const catchBar = $("sdCatchBar");
    catchBar.style.bottom = `${(m.barPos * 100).toFixed(1)}%`;
    catchBar.style.height = `${(m.barSize * 100).toFixed(1)}%`;
    catchBar.classList.toggle("off-fish", !m.onFish);

    const fishEl = $("sdFish");
    fishEl.style.bottom = `${(m.fishPos * 100).toFixed(1)}%`;
    const tiltDeg = Math.max(-28, Math.min(28, -m.fishVel * 26));
    fishEl.style.transform = `translate(-50%, 50%) rotate(${tiltDeg.toFixed(1)}deg)`;

    const chestEl = $("sdChest");
    if (m.hasChest && !m.chestCaptured) {
      chestEl.classList.add("visible");
      chestEl.style.bottom = `${(m.chestPos * 100).toFixed(1)}%`;
      $("sdChestFill").style.width = `${Math.round(m.chestProgress * 100)}%`;
    } else {
      chestEl.classList.remove("visible");
    }

    const progFill = $("sdProgFill");
    const pct = Math.round(m.progress * 100);
    progFill.style.height = `${pct}%`;
    progFill.style.background =
      m.progress < 0.3 ? "#ff5252" : m.progress < 0.65 ? "#ffca48" : "#58e878";
  } else {
    sdBar.classList.remove("visible");
  }

  if (showHud) {
    $("fishStatus").textContent = f.statusText;
    const meterWrap = $("fishMeterWrap");
    const meterFill = $("fishMeterFill");

    if (f.state === "charging") {
      meterWrap.classList.add("visible");
      const pct = Math.round(f.charge * 100);
      meterFill.style.width = `${pct}%`;
      meterFill.style.background =
        f.charge > 0.9 ? "#58e878" : f.charge > 0.55 ? "#ffca48" : "#5cd6ff";
      $("fishDist").textContent = `${pct}%`;
      hudFishBtn.textContent = "Release to Cast!";
    } else if (f.state === "hooked") {
      meterWrap.classList.remove("visible");
      $("fishDist").textContent = `${Math.round(m.progress * 100)}%`;
      hudFishBtn.textContent = "Hold / Feather Space or Mouse: Lift Green Bar";
    } else {
      meterWrap.classList.remove("visible");
      $("fishDist").textContent = f.autoFish ? "AUTO" : "";
      if (f.state === "idle") {
        hudFishBtn.textContent = "Hold Space / Click Water: Cast";
      } else if (f.state === "bite") {
        hudFishBtn.textContent = "HIT '!' — Click / Space NOW!";
      } else if (f.state === "waiting") {
        hudFishBtn.textContent = "Twitch Lure (Space)";
      } else if (f.state === "landed") {
        hudFishBtn.textContent = "Stow Catch (Space)";
      } else {
        hudFishBtn.textContent = "Casting…";
      }
    }
  }

  const fishCount = fisherman.inventory.fish.length;
  const matCount = fisherman.inventory.materials.reduce((s, x) => s + x.count, 0);
  $("hudCoolerBtn").textContent = `Cooler: ${fishCount}`;
  $("hudStoreboxBtn").textContent = `Storebox: ${matCount}`;
  $("catchSummary").textContent =
    `Catch: ${fishCount} fish (${f.stats.totalKg.toFixed(1)} kg) · Salvage: ${matCount}`;

  if (activeStorageTab && fisherman.inventory.version !== lastRenderedInvVersion) {
    lastRenderedInvVersion = fisherman.inventory.version;
    renderStorageModalContent();
  }
}

// ---- Resize ----
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  ocean.rainUniforms.uAspect.value = camera.aspect;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();
refreshEnvironment();

// ---- Main Loop ----
let last = performance.now();
let acc = 0;
let cnt = 0;

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  if (cycSpd > 0) {
    setHour(hour + dt * cycSpd * 0.35);
    $("sun").value = hour.toFixed(1);
  }

  const wk = 1 - Math.exp(-dt * 0.35);
  for (let i = 0; i < 6; i++) wxNow[i] += (wxTgt[i] - wxNow[i]) * wk;
  ocean.uniforms.uCloud.value = wxNow[0];
  ocean.uniforms.uFogK.value = wxNow[1];
  ocean.uniforms.uRain.value = wxNow[2];

  const dayFactor = Math.min(
    1,
    Math.max(0, (ocean.uniforms.uSun.value.y + 0.08) / 0.38),
  );
  curDayFactor = dayFactor;
  curRainAmt = wxNow[2];

  ocean.rainUniforms.uTint.value.set(
    0.08 + 0.6 * dayFactor,
    0.09 + 0.65 * dayFactor,
    0.11 + 0.7 * dayFactor,
  );
  ocean.rainMesh.visible = wxNow[2] > 0.01;

  envDirtyTimer -= dt;
  if (envDirtyTimer <= 0) {
    envDirtyTimer = 1.5;
    refreshEnvironment();
  }

  driftT += dt * windSpeed * 0.2;
  const wob = (a, b, c, p) =>
    (Math.sin(driftT * a + p) +
      Math.sin(driftT * b + p * 2.3) +
      Math.sin(driftT * c + p * 0.7)) /
    3;

  const rot = wob(0.05, 0.083, 0.021, 0) * 0.42 * vari;
  ocean.uniforms.uRot.value.set(Math.cos(rot), Math.sin(rot));
  ocean.uniforms.uAmp.value = Math.max(
    0.15,
    baseAmp * wxNow[3] * (1 + wob(0.09, 0.047, 0.131, 1.3) * 0.45 * vari),
  );
  ocean.uniforms.uChop.value = Math.min(
    1,
    Math.max(
      0,
      baseChop * wxNow[4] + wob(0.061, 0.107, 0.029, 2.1) * 0.3 * vari,
    ),
  );
  ocean.uniforms.uBig.value =
    (baseBig + wxNow[5]) *
    Math.max(0, 1 + wob(0.077, 0.039, 0.113, 3.4) * 0.55 * vari);

  // Floating origin rebase when boat drifts > 400m from local origin
  if (Math.hypot(boat.state.x, boat.state.z) > 400) {
    const rx = boat.state.x;
    const rz = boat.state.z;
    boat.rebaseOrigin(rx, rz);
    ocean.rebaseOrigin(rx, rz);
    fisherman.rebaseOrigin(rx, rz);
    camTarget.x -= rx;
    camTarget.z -= rz;
    if (waypoint) {
      waypoint.x -= rx;
      waypoint.z -= rz;
    }
    if (ptrState && ptrState.mode === "boat") {
      ptrState.tx -= rx;
      ptrState.tz -= rz;
    }
  }

  ocean.updateWaves(dt * windSpeed, boat.state.x, boat.state.z);

  const fwdKey = keys.KeyW || keys.ArrowUp ? 1 : 0;
  const revKey = keys.KeyS || keys.ArrowDown ? 1 : 0;
  const leftKey = keys.KeyA || keys.ArrowLeft ? 1 : 0;
  const rightKey = keys.KeyD || keys.ArrowRight ? 1 : 0;
  const towing = !onDeck && ptrState && ptrState.mode === "boat" && ptrState.moved;

  // Step boat physics first so hullGroup world matrix is fresh for fisherman & bobber line
  boat.step(
    dt,
    {
      throttle: onDeck ? 0 : fwdKey - revKey * 0.55,
      steer: onDeck ? 0 : leftKey - rightKey,
      manual: !onDeck && !!(fwdKey || revKey || leftKey || rightKey),
      waypoint,
      onWaypointReached: () => {
        waypoint = null;
      },
      towTarget: towing ? { x: ptrState.tx, z: ptrState.tz } : null,
    },
    dayFactor,
    windSpeed * (1 + wxNow[2] * 0.8),
  );

  // Compute local deck movement vector relative to 3rd-person deckCam.yaw
  let moveLocalX = 0;
  let moveLocalZ = 0;
  if (onDeck) {
    const moveFwd = fwdKey - revKey;
    const moveRight = rightKey - leftKey;
    if (moveFwd !== 0 || moveRight !== 0) {
      const sy = Math.sin(deckCam.yaw);
      const cy = Math.cos(deckCam.yaw);
      moveLocalX = moveFwd * sy - moveRight * cy;
      moveLocalZ = moveFwd * cy + moveRight * sy;
    }
    if (promptToastTimer > 0) {
      promptToastTimer -= dt;
      if (promptToastTimer <= 0) showDeckPrompt("");
    }
  }

  fisherman.update(dt, {
    moveLocalX,
    moveLocalZ,
    dayFactor,
    rainAmt: wxNow[2],
  });

  if (waypoint) {
    wpMarker.visible = true;
    wpMarker.position.set(
      waypoint.x,
      ocean.getWaveHeight(waypoint.x, waypoint.z) + 0.15,
      waypoint.z,
    );
    wpRing.scale.setScalar(1 + 0.15 * Math.sin(ocean.uniforms.uTime.value * 4));
  } else {
    wpMarker.visible = false;
  }

  if (towing) {
    towLine.visible = true;
    const ty = ocean.getWaveHeight(ptrState.tx, ptrState.tz) + 0.2;
    towPosAttr.setXYZ(0, boat.state.x, boat.state.y + 1.1, boat.state.z);
    towPosAttr.setXYZ(1, ptrState.tx, ty, ptrState.tz);
    towPosAttr.needsUpdate = true;
  } else {
    towLine.visible = false;
  }

  // ---- 3rd-Person On-Deck Camera vs Exterior Orbit Camera ----
  if (onDeck) {
    deckCam.dist += (deckCam.targetDist - deckCam.dist) * Math.min(1, dt * 8);
    boat.root.updateMatrixWorld(true);

    const p = fisherman.player;
    const fState = fisherman.fishing.state;
    // Slight over-the-shoulder framing shift so fisherman + bent rod + bobber read clearly
    const shoulderRight = fState !== "idle" ? -0.32 : -0.18;
    const lookAheadZ = fState !== "idle" ? 1.15 : 0.45;
    const sy = Math.sin(deckCam.yaw);
    const cy = Math.cos(deckCam.yaw);

    _deckFocus.set(
      p.x - cy * shoulderRight + sy * lookAheadZ,
      DECK_BOUNDS.floorY + 1.38,
      p.z + sy * shoulderRight + cy * lookAheadZ,
    );

    const cp = Math.cos(deckCam.pitch);
    const sp = Math.sin(deckCam.pitch);
    _deckCamPos.set(
      p.x - cy * shoulderRight - sy * cp * deckCam.dist,
      Math.max(DECK_BOUNDS.floorY + 0.65, DECK_BOUNDS.floorY + 1.38 + sp * deckCam.dist),
      p.z + sy * shoulderRight - cy * cp * deckCam.dist,
    );

    boat.hullGroup.localToWorld(_deckFocus);
    boat.hullGroup.localToWorld(_deckCamPos);

    // Ensure 3rd-person camera never dips into an exterior ocean swell if orbiting outside the rail
    const waveFloor = ocean.getWaveHeight(_deckCamPos.x, _deckCamPos.z) + 1.1;
    if (_deckCamPos.y < waveFloor) _deckCamPos.y = waveFloor;

    _deckUp.set(0, 1, 0).transformDirection(boat.hullGroup.matrixWorld);
    camera.up.copy(_worldUp).lerp(_deckUp, 0.28).normalize();

    camera.position.lerp(_deckCamPos, Math.min(1, dt * 11));
    if (boat.state.slam > 0.25) {
      const jolt = (boat.state.slam - 0.25) * 0.07;
      camera.position.x += (Math.random() - 0.5) * jolt;
      camera.position.y += (Math.random() - 0.5) * jolt;
    }
    camera.lookAt(_deckFocus);
  } else {
    dist += (targetDist - dist) * Math.min(1, dt * 6);
    pitch += (targetPitch - pitch) * Math.min(1, dt * 6);

    if ($("fol").checked) {
      const k = Math.min(1, dt * 3.8);
      // In 1 · Rail preset, bias focus toward the aft deck so fisherman + rod are framed nicely
      const sternBias = camPreset === "rail" ? 6.8 : 0;
      const tx = boat.state.x + Math.sin(boat.state.h) * sternBias;
      const tz = boat.state.z + Math.cos(boat.state.h) * sternBias;
      camTarget.x += (tx - camTarget.x) * k;
      camTarget.z += (tz - camTarget.z) * k;
      camTarget.y += (boat.state.y + lookY - camTarget.y) * Math.min(1, dt * 2.5);
    }

    const camX = camTarget.x + dist * Math.cos(pitch) * Math.sin(yaw);
    const camZ = camTarget.z + dist * Math.cos(pitch) * Math.cos(yaw);
    const minCamY = ocean.getWaveHeight(camX, camZ) + 1.8;
    const camY = Math.max(minCamY, camTarget.y + dist * Math.sin(pitch));

    camera.up.set(0, 1, 0);
    camera.position.set(camX, camY, camZ);
    camera.lookAt(camTarget.x, camTarget.y, camTarget.z);
  }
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

  hemiLight.intensity = 0.1 + 0.8 * dayFactor * (1 - 0.28 * ovc);

  const fogLum = (0.06 + 0.94 * dayFactor) * (1 - 0.38 * wxNow[2]);
  sceneFog.color.setRGB(0.52 * fogLum, 0.58 * fogLum, 0.64 * fogLum);
  sceneFog.density = 1 / Math.max(32, 270 - 220 * wxNow[1]);

  audio.update(dt, {
    amp: ocean.uniforms.uAmp.value,
    rain: wxNow[2],
    wind: windSpeed * (0.6 + wxNow[0] * 0.5 + wxNow[2] * 0.7),
    boatState: boat.state,
    engineMode: boat.systems.engine,
  });

  updateFishingHud();
  renderer.render(scene, camera);

  // HUD & Adaptive Resolution
  acc += dt;
  cnt++;
  if (cnt % 6 === 0) {
    const kts = Math.hypot(boat.state.vx, boat.state.vz) * 1.944;
    const modeTag =
      boat.systems.engine === "dead"
        ? "ADRIFT"
        : boat.systems.engine === "sputter"
          ? "LIMP"
          : "UNDERWAY";
    $("bt").textContent =
      `${modeTag} · ${kts.toFixed(1)} kn · pitch ${(boat.state.pitch * 57.3).toFixed(1)}° · roll ${(boat.state.roll * 57.3).toFixed(1)}°`;
    const wx = Math.round(boat.state.worldX + boat.state.x);
    const wz = Math.round(boat.state.worldZ + boat.state.z);
    $("pos").textContent = `pos ${wx} m, ${wz} m · alt ${boat.state.y.toFixed(1)} m`;
  }
  if (cnt === 45) {
    const avg = acc / cnt;
    if (avg > 0.024 && pr > 0.75) {
      pr = Math.max(0.75, pr - 0.25);
      renderer.setPixelRatio(pr);
      resize();
    } else if (avg < 0.0125 && pr < maxPR) {
      pr = Math.min(maxPR, pr + 0.25);
      renderer.setPixelRatio(pr);
      resize();
    }
    $("fps").textContent = `${Math.round(1 / avg)} fps · res ${pr.toFixed(2)}×`;
    acc = 0;
    cnt = 0;
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
