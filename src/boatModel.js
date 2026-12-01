import * as THREE from "three";
import { createMaritimeMaterials, boxGeoWorldUV } from "./materials.js";

// Real-world dimensions (meters) for a 24m coastal working trawler
export const BOAT_DIMS = { L: 24.0, B: 6.8, D: 2.2, F: 1.45 };

// Generous walkable aft work deck in hullGroup local coordinates
// (-Z = bow, +Z = stern, +X = starboard, -X = port)
export const DECK_BOUNDS = {
  minX: -2.65,
  maxX: 2.65,
  minZ: 0.45, // clear walkway just aft of winch & bulkhead
  maxZ: 10.65, // right up to stern fishing rail
  floorY: BOAT_DIMS.F + 0.04,
};

export function hullHalfBeamAt(t) {
  return (
    (BOAT_DIMS.B / 2) *
    (t < 0.34
      ? Math.pow(Math.max(t / 0.34, 0), 0.72)
      : t < 0.86
        ? 1.0
        : 1.0 - 0.28 * Math.pow((t - 0.86) / 0.14, 2))
  );
}

export function hullDeckYAt(t) {
  // Flat working deck aft of t = 0.32 (under cabin -> stern); smooth raised sheer toward bow
  return t < 0.32
    ? BOAT_DIMS.F + 1.65 * Math.pow((0.32 - t) / 0.32, 2.0)
    : BOAT_DIMS.F;
}

export function createGlowTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.28, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Map world hull Y to the outerHull texture V coordinate so waterline & boot-top stay dead level
function hullVFromY(y) {
  const { D } = BOAT_DIMS;
  if (y <= -0.25) {
    return THREE.MathUtils.clamp((y + D) / (D - 0.25), 0.01, 0.41);
  }
  if (y <= 0.3) {
    return 0.42 + ((y + 0.25) / 0.55) * 0.11;
  }
  return 0.55 + THREE.MathUtils.clamp((y - 0.3) / 2.65, 0, 0.44);
}

// Outer welded steel hull shell (keel -> topsides -> outer bulwark skin + transom)
function buildOuterHullGeometry() {
  const { L, D } = BOAT_DIMS;
  const N = 40;
  const P = [
    [0, -1],
    [0.52, -0.95],
    [0.84, -0.62],
    [0.98, -0.2],
    [1.0, 0],
    [1.03, 0.52],
    [1.04, 1.0],
  ];

  const pos = [];
  const uv = [];
  const idx = [];

  const push = (x, y, z, u, v) => {
    pos.push(x, y, z);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };

  const rows = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const z = -L / 2 + t * L;
    const hb = hullHalfBeamAt(t);
    const d = D * (0.62 + 0.38 * t);
    const dk = hullDeckYAt(t);
    const bulwarkH = t < 0.25 ? 1.18 : i === N ? 0.52 : 1.05;

    const ring = [];
    const pt = (j) => [
      P[j][0] * hb,
      P[j][1] < 0 ? P[j][1] * d : P[j][1] * dk,
    ];

    const uCoord = t * 2.2;
    // Port bulwark top -> port hull -> keel -> starboard hull -> starboard bulwark top
    const [lx, ly] = pt(6);
    ring.push(push(-lx * 0.99, ly + bulwarkH, z, uCoord, hullVFromY(ly + bulwarkH)));
    for (let j = 6; j >= 0; j--) {
      const [x, y] = pt(j);
      ring.push(push(-x, y, z, uCoord, hullVFromY(y)));
    }
    for (let j = 1; j <= 6; j++) {
      const [x, y] = pt(j);
      ring.push(push(x, y, z, uCoord, hullVFromY(y)));
    }
    ring.push(push(lx * 0.99, ly + bulwarkH, z, uCoord, hullVFromY(ly + bulwarkH)));

    rows.push({ ring, z, lx, ly, bulwarkH });
  }

  // Ring has 15 vertices (0..14)
  for (let i = 0; i < N; i++) {
    const a = rows[i];
    const b = rows[i + 1];
    for (let k = 0; k < 14; k++) {
      idx.push(
        a.ring[k],
        a.ring[k + 1],
        b.ring[k],
        a.ring[k + 1],
        b.ring[k + 1],
        b.ring[k],
      );
    }
  }

  // Solid closed stern transom + low stern bulwark outer face
  const e = rows[N];
  const cenY = (-D + BOAT_DIMS.F) / 2;
  const cen = push(0, cenY, e.z, 0.5, hullVFromY(cenY));
  // Hull transom fan (indices 1..13 are hull ring from port gunwale to starboard gunwale)
  for (let k = 1; k < 13; k++) {
    idx.push(cen, e.ring[k], e.ring[k + 1]);
  }
  idx.push(cen, e.ring[13], e.ring[1]);

  // Outer stern transom knee-wall (0.52m high)
  const stL0 = push(-e.lx, e.ly, e.z, 0.1, hullVFromY(e.ly));
  const stR0 = push(e.lx, e.ly, e.z, 0.9, hullVFromY(e.ly));
  const stL1 = push(-e.lx * 0.985, e.ly + 0.52, e.z, 0.1, hullVFromY(e.ly + 0.52));
  const stR1 = push(e.lx * 0.985, e.ly + 0.52, e.z, 0.9, hullVFromY(e.ly + 0.52));
  idx.push(stL0, stR0, stL1, stR0, stR1, stL1);

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Interior painted steel bulwark walls + foredeck steel sub-floor
function buildInnerBulwarkGeometry() {
  const { L } = BOAT_DIMS;
  const N = 40;
  const pos = [];
  const uv = [];
  const idx = [];

  const push = (x, y, z, u, v) => {
    pos.push(x, y, z);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };

  const rows = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const z = -L / 2 + t * L;
    const hb = hullHalfBeamAt(t) * 1.035;
    const ly = hullDeckYAt(t);
    const bulwarkH = t < 0.25 ? 1.18 : 1.05;
    const uCoord = z * 0.42;

    rows.push({
      z,
      hb,
      ly,
      dl: push(-hb * 0.98, ly, z, -hb * 0.4, uCoord),
      dr: push(hb * 0.98, ly, z, hb * 0.4, uCoord),
      bl0: push(-hb * 0.975, ly, z, uCoord, 0),
      bl1: push(-hb * 0.96, ly + bulwarkH, z, uCoord, bulwarkH * 0.45),
      br0: push(hb * 0.975, ly, z, uCoord, 0),
      br1: push(hb * 0.96, ly + bulwarkH, z, uCoord, bulwarkH * 0.45),
    });
  }

  for (let i = 0; i < N; i++) {
    const a = rows[i];
    const b = rows[i + 1];
    // Foredeck steel plating (only forward of cabin/timber deck, facing +Y UP: +Z x +X = +Y)
    if (i / N < 0.35) {
      idx.push(a.dl, b.dl, a.dr, a.dr, b.dl, b.dr);
    }
    // Port interior bulwark (at -X, facing +X inward: +Y x +Z = +X)
    idx.push(a.bl0, a.bl1, b.bl0, a.bl1, b.bl1, b.bl0);
    // Starboard interior bulwark (at +X, facing -X inward: +Z x +Y = -X)
    idx.push(a.br0, b.br0, a.br1, b.br0, b.br1, a.br1);
  }

  // Inner face of low stern transom knee wall (at +Z, facing -Z forward: +Y x +X = -Z)
  const e = rows[N];
  const sL0 = push(-e.hb * 0.975, e.ly, e.z - 0.03, 0, 0);
  const sR0 = push(e.hb * 0.975, e.ly, e.z - 0.03, 2.4, 0);
  const sL1 = push(-e.hb * 0.96, e.ly + 0.52, e.z - 0.03, 0, 0.25);
  const sR1 = push(e.hb * 0.96, e.ly + 0.52, e.z - 0.03, 2.4, 0.25);
  idx.push(sL0, sL1, sR0, sR0, sL1, sR1);

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Explicit 3D upward-facing (+Y) planked work deck geometry with tangents for crisp normal mapping
function buildPlankedDeckGeometry() {
  const { L } = BOAT_DIMS;
  const steps = 28;
  const pos = [];
  const norm = [];
  const uv = [];
  const idx = [];

  for (let i = 0; i <= steps; i++) {
    const t = 0.32 + (i / steps) * 0.678;
    const z = -L / 2 + t * L;
    const hb = hullHalfBeamAt(t) * 1.01;
    // Port (-hb) and Starboard (+hb) vertices
    pos.push(-hb, 0, z, hb, 0, z);
    norm.push(0, 1, 0, 0, 1, 0);
    // 1.6m per tile = 8 planks => exact 20cm wide planks
    uv.push(-hb / 1.6, z / 1.6, hb / 1.6, z / 1.6);
  }

  for (let i = 0; i < steps; i++) {
    const aL = i * 2;
    const aR = i * 2 + 1;
    const bL = (i + 1) * 2;
    const bR = (i + 1) * 2 + 1;
    // +Z x +X = +Y (upward normal)
    idx.push(aL, bL, aR, aR, bL, bR);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeTangents();
  return g;
}

// Explicit 3D upward-facing (+Y) stencil cap geometry covering hull interior opening
function buildStencilCapGeometry() {
  const { L } = BOAT_DIMS;
  const steps = 28;
  const pos = [];
  const idx = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = -L / 2 + t * L;
    const hb = hullHalfBeamAt(t) * 0.96;
    pos.push(-hb, 0, z, hb, 0, z);
  }
  for (let i = 0; i < steps; i++) {
    const aL = i * 2;
    const aR = i * 2 + 1;
    const bL = (i + 1) * 2;
    const bR = (i + 1) * 2 + 1;
    idx.push(aL, bL, aR, aR, bL, bR);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function buildTrawlerModel(glowTex, aniso = 4) {
  const hullGroup = new THREE.Group();
  const mats = createMaritimeMaterials(aniso);

  const add = (parent, geo, material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // ---- 1. Outer Welded Steel Hull + Inner Painted Bulwarks ----
  const outerHullMesh = new THREE.Mesh(buildOuterHullGeometry(), mats.outerHull);
  outerHullMesh.castShadow = true;
  outerHullMesh.receiveShadow = true;
  hullGroup.add(outerHullMesh);

  const innerBulwarkMesh = new THREE.Mesh(
    buildInnerBulwarkGeometry(),
    mats.bulwarkInner,
  );
  innerBulwarkMesh.castShadow = true;
  innerBulwarkMesh.receiveShadow = true;
  hullGroup.add(innerBulwarkMesh);

  // Full planked aft & midships deck surface (true 20cm wide planks: 8 planks per 1.6m tile)
  const deckMesh = new THREE.Mesh(buildPlankedDeckGeometry(), mats.deckPlanks);
  deckMesh.position.y = BOAT_DIMS.F + 0.02;
  deckMesh.receiveShadow = true;
  hullGroup.add(deckMesh);

  // ---- 2. Stencil Deck-Opening Cap ----
  const stencilCap = new THREE.Mesh(
    buildStencilCapGeometry(),
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
    }),
  );
  stencilCap.position.y = BOAT_DIMS.F + 0.65;
  stencilCap.renderOrder = 1;
  hullGroup.add(stencilCap);

  // ---- 3. Bulwark Stanchions, Gusset Brackets, Scupper Slots, Waterway, Caprail & Fenders ----
  const detailGroup = new THREE.Group();
  hullGroup.add(detailGroup);

  const stanchionGeo = boxGeoWorldUV(0.11, 0.98, 0.09, 0.6);
  const gussetGeo = boxGeoWorldUV(0.18, 0.18, 0.07, 0.6);
  const scupperSlotGeo = new THREE.BoxGeometry(0.08, 0.11, 0.58);
  const scupperDarkMat = new THREE.MeshStandardMaterial({
    color: 0x0e1318,
    roughness: 0.9,
    metalness: 0.2,
  });
  const cleatBaseGeo = boxGeoWorldUV(0.13, 0.12, 0.44, 0.8);
  const cleatHornGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.62, 10).rotateX(
    Math.PI / 2,
  );

  for (let i = 0; i < 13; i++) {
    const t = 0.34 + (i / 12) * 0.63;
    const z = -BOAT_DIMS.L / 2 + t * BOAT_DIMS.L;
    const hb = hullHalfBeamAt(t);
    const dk = hullDeckYAt(t);

    for (const sx of [-1, 1]) {
      // Interior steel bulwark frame stanchion + lower gusset toe-bracket
      add(
        detailGroup,
        stanchionGeo,
        mats.bulwarkInner,
        sx * (hb * 0.98 - 0.07),
        dk + 0.52,
        z,
      );
      const gusset = add(
        detailGroup,
        gussetGeo,
        mats.darkSteel,
        sx * (hb * 0.98 - 0.12),
        dk + 0.08,
        z,
      );
      gusset.rotation.z = sx * 0.45;

      if (i < 12) {
        const t2 = 0.34 + ((i + 1) / 12) * 0.63;
        const z2 = -BOAT_DIMS.L / 2 + t2 * BOAT_DIMS.L;
        const hb2 = hullHalfBeamAt(t2);
        const dk2 = hullDeckYAt(t2);
        const mx = sx * ((hb + hb2) * 0.5 * 1.005);
        const my = (dk + dk2) * 0.5 + 1.06;
        const mz = (z + z2) * 0.5;
        const dx = sx * (hb2 - hb) * 1.005;
        const dy = dk2 - dk;
        const dz = z2 - z;
        const segLen = Math.hypot(dx, dy, dz) + 0.05;
        const yawY = Math.atan2(dx, dz);
        const pitchX = -Math.atan2(dy, Math.hypot(dx, dz));

        // Hardwood gunwale caprail with rich wood grain
        const capSeg = add(
          detailGroup,
          boxGeoWorldUV(0.26, 0.095, segLen, 0.9),
          mats.caprailWood,
          mx,
          my,
          mz,
        );
        capSeg.rotation.order = "YXZ";
        capSeg.rotation.y = yawY;
        capSeg.rotation.x = pitchX;

        // Steel perimeter waterway curb along deck edge
        const curbSeg = add(
          detailGroup,
          boxGeoWorldUV(0.22, 0.075, segLen, 0.7),
          mats.darkSteel,
          sx * ((hb + hb2) * 0.5 * 0.955),
          (dk + dk2) * 0.5 + 0.04,
          mz,
        );
        curbSeg.rotation.order = "YXZ";
        curbSeg.rotation.y = yawY;
        curbSeg.rotation.x = pitchX;

        // Freeing-port scupper drainage slot every second bay
        if (i % 2 === 1 && i < 11) {
          const scup = add(
            detailGroup,
            scupperSlotGeo,
            scupperDarkMat,
            sx * ((hb + hb2) * 0.5 * 0.995),
            (dk + dk2) * 0.5 + 0.12,
            mz,
          );
          scup.rotation.y = yawY;
        }

        // Heavy outer D-section rubber rub-rail strake
        const rubSeg = add(
          detailGroup,
          boxGeoWorldUV(0.16, 0.18, segLen, 1.0),
          mats.rubber,
          sx * ((hb + hb2) * 0.5 * 1.055),
          (dk + dk2) * 0.5 - 0.08,
          mz,
        );
        rubSeg.rotation.order = "YXZ";
        rubSeg.rotation.y = yawY;
        rubSeg.rotation.x = pitchX;
      }

      // Twin-horn mooring cleats + mooring line wraps
      if (i === 2 || i === 7 || i === 11) {
        add(
          detailGroup,
          cleatBaseGeo,
          mats.darkSteel,
          sx * (hb * 1.005),
          dk + 1.14,
          z,
        );
        add(
          detailGroup,
          cleatHornGeo,
          mats.stainless,
          sx * (hb * 1.005),
          dk + 1.22,
          z,
        );
      }
    }
  }

  // Hanging molded-tread rubber tire fenders with rope lanyards along outer hull
  const tireGeo = new THREE.TorusGeometry(0.36, 0.135, 12, 22).rotateY(Math.PI / 2);
  const lanyardGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.25, 6);
  for (const z of [-1.2, 3.6, 8.0]) {
    const t = (z + BOAT_DIMS.L / 2) / BOAT_DIMS.L;
    const hb = hullHalfBeamAt(t);
    const dk = hullDeckYAt(t);
    for (const sx of [-1, 1]) {
      const tx = sx * (hb * 1.04 + 0.17);
      add(detailGroup, tireGeo, mats.rubber, tx, BOAT_DIMS.F - 0.34, z);
      add(detailGroup, lanyardGeo, mats.rope, tx - sx * 0.06, dk + 0.35, z);
    }
  }

  // Bow anchor roller & hawsepipe accent on foredeck
  add(
    detailGroup,
    boxGeoWorldUV(0.38, 0.22, 1.35, 0.7),
    mats.darkSteel,
    0,
    hullDeckYAt(0.03) + 0.95,
    -BOAT_DIMS.L * 0.48,
  );

  // ---- 4. Forward Wheelhouse, Visible Lit Bridge Interior & Exterior Fittings ----
  const cabinGroup = new THREE.Group();
  hullGroup.add(cabinGroup);
  const deckY = DECK_BOUNDS.floorY;

  // Lower deckhouse body with world-mapped welded steel panels
  add(
    cabinGroup,
    boxGeoWorldUV(4.6, 2.35, 5.4, 0.42),
    mats.cabinSteel,
    0,
    deckY + 1.175,
    -4.4,
  );
  // Dark steel coaming kickplate around base of deckhouse
  add(
    cabinGroup,
    boxGeoWorldUV(4.68, 0.24, 5.48, 0.5),
    mats.darkSteel,
    0,
    deckY + 0.12,
    -4.4,
  );
  // Aft roof overhang / shelter brow with steel support knees
  add(
    cabinGroup,
    boxGeoWorldUV(4.88, 0.13, 1.4, 0.45),
    mats.cabinSteel,
    0,
    deckY + 2.38,
    -1.12,
  );
  for (const kx of [-2.1, 0, 2.1]) {
    const knee = add(
      cabinGroup,
      boxGeoWorldUV(0.08, 0.42, 0.75, 0.6),
      mats.darkSteel,
      kx,
      deckY + 2.14,
      -1.35,
    );
    knee.rotation.x = 0.32;
  }

  // Louvered engine-room ventilation grilles & brass portholes on deckhouse sides
  for (const sx of [-1, 1]) {
    // Vent frame + slats
    const ventGroup = new THREE.Group();
    ventGroup.position.set(sx * 2.32, deckY + 1.52, -4.95);
    cabinGroup.add(ventGroup);
    add(ventGroup, boxGeoWorldUV(0.06, 0.72, 1.15, 0.8), mats.darkSteel, 0, 0, 0);
    for (let s = -0.24; s <= 0.24; s += 0.12) {
      const slat = add(
        ventGroup,
        new THREE.BoxGeometry(0.08, 0.04, 1.04),
        mats.galvanized,
        sx * 0.02,
        s,
        0,
      );
      slat.rotation.z = sx * 0.35;
    }

    // Brass porthole forward on lower cabin wall
    const phX = sx * 2.31;
    add(
      cabinGroup,
      new THREE.TorusGeometry(0.21, 0.032, 10, 20).rotateY(Math.PI / 2),
      mats.brass,
      phX,
      deckY + 1.52,
      -6.25,
    );
    add(
      cabinGroup,
      new THREE.CylinderGeometry(0.19, 0.19, 0.04, 16).rotateZ(Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: 0x091a28,
        roughness: 0.08,
        metalness: 0.75,
      }),
      phX,
      deckY + 1.52,
      -6.25,
    );

    // Lifebuoy ring with white reflective bands + mounting brackets
    const lbGroup = new THREE.Group();
    lbGroup.position.set(sx * 2.37, deckY + 1.38, -2.85);
    cabinGroup.add(lbGroup);
    add(
      lbGroup,
      new THREE.TorusGeometry(0.38, 0.105, 12, 24).rotateY(Math.PI / 2),
      mats.safetyOrange,
    );
    for (let a = 0; a < 4; a++) {
      const band = add(
        lbGroup,
        new THREE.TorusGeometry(0.38, 0.112, 10, 12, 0.38).rotateY(Math.PI / 2),
        mats.coolerWhite,
      );
      band.rotation.x = (a * Math.PI) / 2 + 0.35;
    }
  }

  // Port-side vertical steel ladder up to bridge deck
  const ladderGroup = new THREE.Group();
  ladderGroup.position.set(-1.95, deckY, -1.67);
  cabinGroup.add(ladderGroup);
  for (const lx of [-0.22, 0.22]) {
    add(
      ladderGroup,
      new THREE.CylinderGeometry(0.022, 0.022, 2.42, 8),
      mats.galvanized,
      lx,
      1.21,
      0.08,
    );
  }
  for (let ry = 0.32; ry <= 2.25; ry += 0.32) {
    add(
      ladderGroup,
      new THREE.CylinderGeometry(0.016, 0.016, 0.44, 8).rotateZ(Math.PI / 2),
      mats.galvanized,
      0,
      ry,
      0.08,
    );
  }

  // ---- Upper Wheelhouse with Framed Windows & Visible Helm Interior ----
  // Lower waist wall of upper bridge (up to window sill)
  add(
    cabinGroup,
    boxGeoWorldUV(4.12, 1.02, 3.45, 0.45),
    mats.cabinSteel,
    0,
    deckY + 2.86,
    -5.0,
  );
  // Dark interior floor & back bulkhead inside wheelhouse
  const bridgeInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x1b242c,
    roughness: 0.85,
    metalness: 0.1,
  });
  add(cabinGroup, new THREE.BoxGeometry(3.85, 0.08, 3.18), bridgeInteriorMat, 0, deckY + 3.36, -5.0);
  // Helm console dashboard inside bridge
  const helmConsole = add(
    cabinGroup,
    boxGeoWorldUV(2.7, 0.42, 0.65, 0.8),
    mats.darkSteel,
    0,
    deckY + 3.45,
    -6.05,
  );
  helmConsole.rotation.x = -0.22;
  // Glowing green radar CRT & amber fishfinder screen on console
  const radarScreenMat = new THREE.MeshBasicMaterial({ color: 0x38e884 });
  const sonarScreenMat = new THREE.MeshBasicMaterial({ color: 0xffa838 });
  const scr1 = add(
    cabinGroup,
    new THREE.PlaneGeometry(0.38, 0.26),
    radarScreenMat,
    -0.52,
    deckY + 3.68,
    -5.82,
  );
  scr1.rotation.x = -0.55;
  const scr2 = add(
    cabinGroup,
    new THREE.PlaneGeometry(0.34, 0.24),
    sonarScreenMat,
    0.58,
    deckY + 3.67,
    -5.82,
  );
  scr2.rotation.x = -0.55;

  // Traditional spoked wooden & brass ship's helm wheel inside wheelhouse
  const wheelGroup = new THREE.Group();
  wheelGroup.position.set(0, deckY + 3.62, -5.66);
  wheelGroup.rotation.x = -0.32;
  cabinGroup.add(wheelGroup);
  add(wheelGroup, new THREE.TorusGeometry(0.28, 0.025, 8, 20), mats.caprailWood);
  add(wheelGroup, new THREE.CylinderGeometry(0.055, 0.055, 0.06, 10).rotateX(Math.PI / 2), mats.brass);
  for (let sp = 0; sp < 6; sp++) {
    const spoke = add(
      wheelGroup,
      new THREE.CylinderGeometry(0.012, 0.012, 0.66, 6),
      mats.brass,
    );
    spoke.rotation.z = (sp * Math.PI) / 3;
  }

  // Structural corner & window pillars around wheelhouse
  for (const [px, pz] of [
    [-1.98, -6.62],
    [1.98, -6.62],
    [-1.98, -5.0],
    [1.98, -5.0],
    [-1.98, -3.35],
    [1.98, -3.35],
    [-0.68, -6.66],
    [0.68, -6.66],
  ]) {
    add(
      cabinGroup,
      boxGeoWorldUV(0.15, 0.96, 0.15, 0.8),
      mats.cabinSteel,
      px,
      deckY + 3.84,
      pz,
    );
  }
  // Aft bridge solid upper bulkhead panel (with rear observation window)
  add(
    cabinGroup,
    boxGeoWorldUV(1.45, 0.94, 0.14, 0.5),
    mats.cabinSteel,
    -1.32,
    deckY + 3.84,
    -3.35,
  );
  add(
    cabinGroup,
    boxGeoWorldUV(1.45, 0.94, 0.14, 0.5),
    mats.cabinSteel,
    1.32,
    deckY + 3.84,
    -3.35,
  );

  // Reflective tinted marine glass panes (semi-transparent so interior wheel & screens show through!)
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0d2436,
    roughness: 0.05,
    metalness: 0.35,
    transparent: true,
    opacity: 0.62,
    emissive: new THREE.Color(0xffb45a),
    emissiveIntensity: 0.0,
  });
  // Raked forward windscreen + 3 wiper arms/blades
  const frontGlass = add(
    cabinGroup,
    new THREE.BoxGeometry(3.88, 0.88, 0.04),
    glassMat,
    0,
    deckY + 3.84,
    -6.68,
  );
  frontGlass.rotation.x = 0.12;
  for (const wx of [-1.32, 0, 1.32]) {
    const wiper = add(
      cabinGroup,
      new THREE.BoxGeometry(0.025, 0.52, 0.03),
      mats.darkSteel,
      wx + 0.06,
      deckY + 3.94,
      -6.73,
    );
    wiper.rotation.x = 0.12;
    wiper.rotation.z = -0.18;
  }
  // Port, starboard & aft center glass panes
  for (const sx of [-1, 1]) {
    add(
      cabinGroup,
      new THREE.BoxGeometry(0.04, 0.86, 3.16),
      glassMat,
      sx * 1.98,
      deckY + 3.84,
      -4.98,
    );
  }
  add(
    cabinGroup,
    new THREE.BoxGeometry(1.18, 0.78, 0.04),
    glassMat,
    0,
    deckY + 3.84,
    -3.35,
  );

  // Bridge roof + overhanging sun-visor brow + twin brass air horns
  add(
    cabinGroup,
    boxGeoWorldUV(4.56, 0.16, 4.18, 0.42),
    mats.cabinSteel,
    0,
    deckY + 4.36,
    -5.12,
  );
  add(
    cabinGroup,
    boxGeoWorldUV(4.62, 0.06, 4.24, 0.5),
    mats.darkSteel,
    0,
    deckY + 4.45,
    -5.12,
  );
  for (const hx of [-0.95, -0.72]) {
    const horn = add(
      cabinGroup,
      new THREE.ConeGeometry(0.075, 0.46, 12).rotateX(-Math.PI / 2),
      mats.brass,
      hx,
      deckY + 4.56,
      -6.75,
    );
    horn.position.z = -6.75;
  }
  // Roof safety handrails
  for (const sx of [-2.15, 2.15]) {
    add(
      cabinGroup,
      new THREE.CylinderGeometry(0.028, 0.028, 3.7, 8).rotateX(Math.PI / 2),
      mats.stainless,
      sx,
      deckY + 4.98,
      -5.1,
    );
    for (const rz of [-6.8, -5.1, -3.4]) {
      add(
        cabinGroup,
        new THREE.CylinderGeometry(0.022, 0.022, 0.56, 6),
        mats.stainless,
        sx,
        deckY + 4.72,
        rz,
      );
    }
  }

  // ---- 5. Engine Stack / Exhaust Funnel with Flange Rings & Heat Shield ----
  const stackGroup = new THREE.Group();
  hullGroup.add(stackGroup);
  add(
    stackGroup,
    new THREE.CylinderGeometry(0.42, 0.49, 2.45, 18),
    mats.funnelRed,
    1.15,
    deckY + 3.48,
    -2.55,
  );
  add(
    stackGroup,
    new THREE.CylinderGeometry(0.455, 0.455, 0.38, 18),
    mats.darkSteel,
    1.15,
    deckY + 4.65,
    -2.55,
  );
  // Perforated/slotted outer muffler shroud around twin exhausts
  add(
    stackGroup,
    new THREE.CylinderGeometry(0.11, 0.11, 0.82, 12),
    mats.darkSteel,
    1.02,
    deckY + 5.05,
    -2.55,
  );
  add(
    stackGroup,
    new THREE.CylinderGeometry(0.095, 0.095, 0.65, 12),
    mats.darkSteel,
    1.28,
    deckY + 4.96,
    -2.55,
  );

  // ---- 6. Mast, Stay Cables, Antennas, Radar & Braced Stern A-Frame Gantry ----
  const riggingGroup = new THREE.Group();
  hullGroup.add(riggingGroup);

  add(
    riggingGroup,
    new THREE.CylinderGeometry(0.12, 0.18, 7.6, 14),
    mats.galvanized,
    0,
    deckY + 6.0,
    -2.1,
  );
  // Masthead crosstrees + stay struts
  add(
    riggingGroup,
    new THREE.CylinderGeometry(0.05, 0.05, 2.9, 10).rotateZ(Math.PI / 2),
    mats.galvanized,
    0,
    deckY + 8.35,
    -2.1,
  );
  for (const sx of [-1, 1]) {
    const stay = add(
      riggingGroup,
      new THREE.CylinderGeometry(0.015, 0.015, 6.2, 6),
      mats.cable,
      sx * 1.15,
      deckY + 5.4,
      -2.1,
    );
    stay.rotation.z = sx * 0.36;
  }
  // Cargo / net boom with gooseneck bracket & topping lift cable
  const boom = add(
    riggingGroup,
    new THREE.CylinderGeometry(0.075, 0.11, 6.8, 12),
    mats.galvanized,
    1.25,
    deckY + 4.6,
    0.65,
  );
  boom.rotation.set(0.62, 0, -0.35);

  // Bridge radar pedestal + VHF whip antennas
  add(
    riggingGroup,
    new THREE.CylinderGeometry(0.09, 0.13, 2.45, 12),
    mats.galvanized,
    0,
    deckY + 5.6,
    -5.0,
  );
  for (const sx of [-1.65, 1.65]) {
    const whip = add(
      riggingGroup,
      new THREE.CylinderGeometry(0.012, 0.024, 3.3, 8),
      mats.coolerWhite,
      sx,
      deckY + 5.95,
      -4.6,
    );
    whip.rotation.z = -sx * 0.08;
  }

  // Radar scanner assembly
  const radarPivot = new THREE.Group();
  radarPivot.position.set(0, deckY + 6.9, -5.0);
  hullGroup.add(radarPivot);
  add(
    radarPivot,
    new THREE.CylinderGeometry(0.19, 0.22, 0.26, 12),
    mats.darkSteel,
    0,
    -0.1,
    0,
  );
  const radarBar = add(
    radarPivot,
    boxGeoWorldUV(1.82, 0.14, 0.28, 1.0),
    mats.coolerWhite,
    0,
    0.08,
    0,
  );

  // Heavy Stern A-Frame Gantry with gusset baseplates, cross-beam & detailed pulley block
  const gantryZ = 11.15;
  const _yAxis = new THREE.Vector3(0, 1, 0);
  const addStrut = (p0, p1, rTop, rBot, material) => {
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = dir.length();
    const m = add(
      riggingGroup,
      new THREE.CylinderGeometry(rTop, rBot, len, 12),
      material,
      (p0.x + p1.x) * 0.5,
      (p0.y + p1.y) * 0.5,
      (p0.z + p1.z) * 0.5,
    );
    m.quaternion.setFromUnitVectors(_yAxis, dir.normalize());
    return m;
  };
  for (const sx of [-1, 1]) {
    // Deck mounting baseplates for main leg & forward stay brace
    add(
      riggingGroup,
      boxGeoWorldUV(0.42, 0.08, 0.48, 1.0),
      mats.darkSteel,
      sx * 2.58,
      deckY + 0.04,
      gantryZ,
    );
    add(
      riggingGroup,
      boxGeoWorldUV(0.32, 0.07, 0.36, 1.0),
      mats.darkSteel,
      sx * 2.46,
      deckY + 0.035,
      gantryZ - 2.05,
    );
    addStrut(
      new THREE.Vector3(sx * 2.58, deckY + 0.04, gantryZ),
      new THREE.Vector3(sx * 1.62, deckY + 5.38, gantryZ),
      0.135,
      0.17,
      mats.galvanized,
    );
    addStrut(
      new THREE.Vector3(sx * 2.46, deckY + 0.04, gantryZ - 2.05),
      new THREE.Vector3(sx * 1.98, deckY + 3.42, gantryZ),
      0.08,
      0.095,
      mats.galvanized,
    );
  }
  add(
    riggingGroup,
    new THREE.CylinderGeometry(0.135, 0.135, 3.5, 14).rotateZ(Math.PI / 2),
    mats.galvanized,
    0,
    deckY + 5.38,
    gantryZ,
  );
  // Hanging steel trawl block + sheave wheel + hook
  add(
    riggingGroup,
    boxGeoWorldUV(0.26, 0.46, 0.2, 1.2),
    mats.winchOrange,
    0,
    deckY + 4.98,
    gantryZ,
  );
  add(
    riggingGroup,
    new THREE.CylinderGeometry(0.16, 0.16, 0.1, 14).rotateX(Math.PI / 2),
    mats.darkSteel,
    0,
    deckY + 4.96,
    gantryZ,
  );

  // ---- 7. Detailed Hydraulic Trawl Winch (z = -0.55m) ----
  const winchGroup = new THREE.Group();
  winchGroup.position.set(-0.75, deckY, -0.55);
  hullGroup.add(winchGroup);

  add(winchGroup, boxGeoWorldUV(2.45, 0.2, 1.18, 0.7), mats.darkSteel, 0, 0.1, 0);
  for (const dx of [-0.52, 0.52]) {
    // Wound greased steel wire-rope drum
    add(
      winchGroup,
      new THREE.CylinderGeometry(0.43, 0.43, 0.78, 20).rotateZ(Math.PI / 2),
      mats.cable,
      dx,
      0.68,
      0,
    );
    // Circular drum cheek flanges
    for (const fx of [-0.41, 0.41]) {
      add(
        winchGroup,
        new THREE.CylinderGeometry(0.52, 0.52, 0.05, 20).rotateZ(Math.PI / 2),
        mats.winchOrange,
        dx + fx,
        0.68,
        0,
      );
    }
  }
  // End frames, hydraulic motor housing & brake handwheel
  for (const dx of [-1.02, 0, 1.02]) {
    add(
      winchGroup,
      boxGeoWorldUV(0.12, 1.02, 0.96, 0.8),
      mats.winchOrange,
      dx,
      0.62,
      0,
    );
  }
  add(
    winchGroup,
    new THREE.CylinderGeometry(0.24, 0.24, 0.36, 14).rotateZ(Math.PI / 2),
    mats.darkSteel,
    -1.24,
    0.68,
    0,
  );
  add(
    winchGroup,
    new THREE.TorusGeometry(0.22, 0.024, 8, 18).rotateY(Math.PI / 2),
    mats.toolboxRed,
    1.14,
    0.72,
    0.32,
  );
  // Twin hydraulic control levers with brass knobs
  add(
    winchGroup,
    boxGeoWorldUV(0.26, 0.92, 0.28, 0.9),
    mats.darkSteel,
    1.32,
    0.46,
    0.1,
  );
  for (const lx of [1.26, 1.38]) {
    const lv = add(
      winchGroup,
      new THREE.CylinderGeometry(0.016, 0.016, 0.42, 8),
      mats.stainless,
      lx,
      1.08,
      0.14,
    );
    lv.rotation.x = lx > 1.3 ? 0.28 : 0.12;
    add(
      winchGroup,
      new THREE.SphereGeometry(0.035, 8, 8),
      mats.brass,
      lx,
      1.27,
      lx > 1.3 ? 0.2 : 0.16,
    );
  }

  // ---- 8. Interactive Deck Stations (High Surface & Mechanical Detail) ----
  const stations = [];
  const registerStation = (id, label, hint, mesh) => {
    mesh.userData.stationId = id;
    mesh.traverse((child) => {
      if (child.isMesh) child.userData.stationId = id;
    });
    stations.push({ id, label, hint, mesh });
  };

  // Station A: Stern Fishing Rail, Bait Board + Knife, Rod/Reel + Guides, Tackle Box, Cooler
  const fishingStation = new THREE.Group();
  fishingStation.position.set(0, deckY, 11.45);
  hullGroup.add(fishingStation);

  add(
    fishingStation,
    new THREE.CylinderGeometry(0.044, 0.044, 4.45, 14).rotateZ(Math.PI / 2),
    mats.stainless,
    0,
    1.06,
    0,
  );
  add(
    fishingStation,
    new THREE.CylinderGeometry(0.03, 0.03, 4.45, 12).rotateZ(Math.PI / 2),
    mats.stainless,
    0,
    0.78,
    0,
  );
  for (const sx of [-2.1, -1.05, 0, 1.05, 2.1]) {
    add(
      fishingStation,
      new THREE.CylinderGeometry(0.036, 0.036, 0.58, 10),
      mats.stainless,
      sx,
      0.78,
      0,
    );
    // Bolted mounting flange on transom cap
    add(
      fishingStation,
      new THREE.CylinderGeometry(0.075, 0.075, 0.03, 10),
      mats.darkSteel,
      sx,
      0.51,
      0,
    );
  }

  // Hardwood bait-cutting board with raised stainless coaming + fillet knife
  const baitGroup = new THREE.Group();
  baitGroup.position.set(-0.48, 1.09, -0.06);
  fishingStation.add(baitGroup);
  add(baitGroup, boxGeoWorldUV(0.98, 0.045, 0.44, 1.4), mats.baitBoardWood, 0, 0, 0);
  add(baitGroup, new THREE.BoxGeometry(1.0, 0.075, 0.025), mats.stainless, 0, 0.03, 0.21);
  // Fillet knife resting diagonally on the bait board
  const knife = new THREE.Group();
  knife.position.set(0.18, 0.036, -0.02);
  knife.rotation.y = 0.42;
  baitGroup.add(knife);
  add(knife, new THREE.BoxGeometry(0.14, 0.024, 0.032), mats.caprailWood, -0.09, 0, 0);
  add(knife, new THREE.BoxGeometry(0.21, 0.006, 0.026), mats.stainless, 0.08, 0, 0);

  // Three flared stainless rod holders with rubber collars
  for (const rx of [-1.45, 0.75, 1.55]) {
    const holder = new THREE.Group();
    holder.position.set(rx, 0.96, 0.08);
    holder.rotation.x = 0.38;
    fishingStation.add(holder);
    add(holder, new THREE.CylinderGeometry(0.044, 0.038, 0.35, 12), mats.stainless);
    add(holder, new THREE.TorusGeometry(0.045, 0.01, 8, 14).rotateX(Math.PI / 2), mats.rubber, 0, 0.175, 0);
  }

  // Spare sea-fishing rod stowed in port-side stern holder (center stays clear for fisherman)
  const rodGroup = new THREE.Group();
  rodGroup.position.set(-1.45, 0.98, 0.08);
  rodGroup.rotation.x = 0.48;
  fishingStation.add(rodGroup);
  add(rodGroup, new THREE.CylinderGeometry(0.025, 0.027, 0.45, 10), mats.benchTimber, 0, 0.24, 0); // cork rear grip
  add(rodGroup, new THREE.CylinderGeometry(0.024, 0.024, 0.16, 10), mats.stainless, 0, 0.52, 0); // machined reel seat
  add(rodGroup, new THREE.CylinderGeometry(0.023, 0.021, 0.22, 10), mats.rubber, 0, 0.7, 0); // EVA foregrip
  add(rodGroup, new THREE.CylinderGeometry(0.007, 0.02, 2.35, 10), mats.darkSteel, 0, 1.96, 0); // tapered blank
  // Reel + crank arm
  add(
    rodGroup,
    new THREE.CylinderGeometry(0.078, 0.078, 0.11, 14).rotateZ(Math.PI / 2),
    mats.brass,
    0,
    0.53,
    -0.085,
  );
  add(rodGroup, new THREE.BoxGeometry(0.015, 0.11, 0.022), mats.stainless, 0.072, 0.56, -0.085);
  // Line guide rings along rod blank
  for (const gy of [1.05, 1.48, 1.92, 2.38, 2.85, 3.12]) {
    const gr = Math.max(0.014, 0.036 - (gy - 1.0) * 0.01);
    add(rodGroup, new THREE.TorusGeometry(gr, 0.004, 6, 10), mats.stainless, 0, gy, -0.028);
  }

  // Latched tackle box + galvanized bucket with bail + latched insulated cooler
  const tbGroup = new THREE.Group();
  tbGroup.position.set(-1.35, 0, -0.52);
  fishingStation.add(tbGroup);
  add(tbGroup, boxGeoWorldUV(0.56, 0.22, 0.34, 1.4), mats.toolboxRed, 0, 0.11, 0);
  add(tbGroup, boxGeoWorldUV(0.58, 0.1, 0.36, 1.4), mats.coolerWhite, 0, 0.26, 0);
  add(tbGroup, new THREE.BoxGeometry(0.18, 0.04, 0.04), mats.darkSteel, 0, 0.33, 0); // handle
  for (const lx of [-0.16, 0.16]) {
    add(tbGroup, new THREE.BoxGeometry(0.04, 0.06, 0.02), mats.stainless, lx, 0.21, 0.18);
  }

  // Galvanized bait bucket with top rim & wire bail
  add(fishingStation, new THREE.CylinderGeometry(0.19, 0.15, 0.36, 16), mats.galvanized, -0.72, 0.18, -0.55);
  add(fishingStation, new THREE.TorusGeometry(0.19, 0.012, 8, 18).rotateX(Math.PI / 2), mats.stainless, -0.72, 0.36, -0.55);

  registerStation(
    "fishing",
    "Stern Fishing Rail",
    "Click to cast a line (or click water over the rail)",
    fishingStation,
  );

  // Station A2: Interactive Insulated Fish Cooler (separate station with hinged lid + crushed ice + 3D stored fish!)
  const coolerStation = new THREE.Group();
  coolerStation.position.set(1.45, deckY, 10.77);
  hullGroup.add(coolerStation);

  // Hollow insulated tub (floor + 4 thick walls)
  add(coolerStation, boxGeoWorldUV(1.16, 0.08, 0.62, 1.0), mats.coolerWhite, 0, 0.04, 0);
  add(coolerStation, boxGeoWorldUV(1.16, 0.44, 0.07, 1.0), mats.coolerWhite, 0, 0.3, -0.275);
  add(coolerStation, boxGeoWorldUV(1.16, 0.44, 0.07, 1.0), mats.coolerWhite, 0, 0.3, 0.275);
  add(coolerStation, boxGeoWorldUV(0.07, 0.44, 0.48, 1.0), mats.coolerWhite, -0.545, 0.3, 0);
  add(coolerStation, boxGeoWorldUV(0.07, 0.44, 0.48, 1.0), mats.coolerWhite, 0.545, 0.3, 0);
  // Crushed ice bed inside cooler
  const iceMat = new THREE.MeshStandardMaterial({
    color: 0xdff4ff,
    roughness: 0.22,
    metalness: 0.08,
  });
  add(coolerStation, new THREE.BoxGeometry(1.0, 0.06, 0.46), iceMat, 0, 0.28, 0);
  // Side carry handles & front rubber latches
  for (const hx of [-0.61, 0.61]) {
    add(coolerStation, new THREE.BoxGeometry(0.04, 0.05, 0.24), mats.coolerWhite, hx, 0.42, 0);
  }
  for (const lx of [-0.36, 0.36]) {
    add(coolerStation, new THREE.BoxGeometry(0.05, 0.1, 0.03), mats.rubber, lx, 0.46, -0.32);
  }
  // 3D stored fish container on the crushed ice (populated dynamically with real FishModels.js meshes!)
  const coolerFishContainer = new THREE.Group();
  coolerFishContainer.position.set(0, 0.33, 0);
  coolerStation.add(coolerFishContainer);
  // Hinged blue lid (pivots along aft +Z edge so opening toward -Z reveals the interior to the deck camera!)
  const coolerLidPivot = new THREE.Group();
  coolerLidPivot.position.set(0, 0.52, 0.31);
  coolerStation.add(coolerLidPivot);
  add(coolerLidPivot, boxGeoWorldUV(1.2, 0.085, 0.66, 1.0), mats.coolerLidBlue, 0, 0.04, -0.31);

  registerStation(
    "cooler",
    "Fish Cooler",
    "Click to view stored fish catch",
    coolerStation,
  );

  // Station B2: Iron-Bound Materials Storebox (beside port workbench at z = 6.15m)
  const storeboxStation = new THREE.Group();
  storeboxStation.position.set(-2.32, deckY, 6.15);
  hullGroup.add(storeboxStation);

  // Hollow heavy timber & steel-strapped sea chest (0.72m wide x 0.54m high x 1.08m long)
  add(storeboxStation, boxGeoWorldUV(0.72, 0.06, 1.08, 1.1), mats.crateWood, 0, 0.03, 0);
  add(storeboxStation, boxGeoWorldUV(0.72, 0.46, 0.06, 1.1), mats.crateWood, 0, 0.29, -0.51);
  add(storeboxStation, boxGeoWorldUV(0.72, 0.46, 0.06, 1.1), mats.crateWood, 0, 0.29, 0.51);
  add(storeboxStation, boxGeoWorldUV(0.06, 0.46, 0.96, 1.1), mats.crateWood, -0.33, 0.29, 0);
  add(storeboxStation, boxGeoWorldUV(0.06, 0.46, 0.96, 1.1), mats.crateWood, 0.33, 0.29, 0);
  // Dark steel corner binding straps & front brass padlock hasp
  for (const sz of [-0.52, 0, 0.52]) {
    add(storeboxStation, new THREE.BoxGeometry(0.75, 0.48, 0.04), mats.darkSteel, 0, 0.28, sz);
  }
  add(storeboxStation, new THREE.BoxGeometry(0.04, 0.14, 0.08), mats.brass, 0.37, 0.46, 0);
  // Interior Floor + 3D salvaged parts inside (shown as materials are collected!)
  add(storeboxStation, new THREE.BoxGeometry(0.58, 0.04, 0.92), mats.darkSteel, 0, 0.14, 0);
  const storeboxPartMeshes = [
    add(storeboxStation, new THREE.TorusGeometry(0.11, 0.024, 8, 14).rotateX(Math.PI / 2), mats.brass, -0.1, 0.2, -0.22),
    add(storeboxStation, new THREE.CylinderGeometry(0.08, 0.08, 0.24, 10).rotateZ(Math.PI / 2), mats.funnelRed, 0.08, 0.22, 0.18),
    add(storeboxStation, boxGeoWorldUV(0.24, 0.08, 0.32, 1.4), mats.galvanized, -0.06, 0.2, 0.25),
    add(storeboxStation, new THREE.TorusGeometry(0.13, 0.03, 8, 14).rotateX(Math.PI / 2), mats.cable, 0.06, 0.21, -0.2),
  ];
  for (const pm of storeboxPartMeshes) pm.visible = false;

  // Hinged storebox lid (pivots along port -X outboard edge so it opens outward toward the bulwark!)
  const storeboxLidPivot = new THREE.Group();
  storeboxLidPivot.position.set(-0.36, 0.52, 0);
  storeboxStation.add(storeboxLidPivot);
  add(storeboxLidPivot, boxGeoWorldUV(0.76, 0.08, 1.12, 1.1), mats.crateWood, 0.36, 0.04, 0);
  for (const sz of [-0.42, 0.42]) {
    add(storeboxLidPivot, new THREE.BoxGeometry(0.78, 0.09, 0.05), mats.darkSteel, 0.36, 0.04, sz);
  }

  registerStation(
    "storebox",
    "Materials Storebox",
    "Click to inspect salvaged parts & materials",
    storeboxStation,
  );

  // Station B: Detailed Port-Side Repair Workbench (3 thick timber boards, cast-iron vise, toolbox, tools)
  const workbenchStation = new THREE.Group();
  workbenchStation.position.set(-2.58, deckY, 4.2);
  hullGroup.add(workbenchStation);

  // Three separate thick hardwood benchtop planks with visible seams
  for (const bxOff of [-0.31, 0, 0.31]) {
    add(
      workbenchStation,
      boxGeoWorldUV(0.295, 0.085, 2.42, 1.1),
      mats.benchTimber,
      bxOff,
      0.9,
      0,
    );
  }
  // Lower slatted storage shelf + steel angle-iron legs & crossbars
  add(
    workbenchStation,
    boxGeoWorldUV(0.84, 0.055, 2.22, 1.1),
    mats.benchTimber,
    0,
    0.3,
    0,
  );
  for (const [lx, lz] of [
    [-0.4, -1.08],
    [0.4, -1.08],
    [-0.4, 1.08],
    [0.4, 1.08],
  ]) {
    add(workbenchStation, boxGeoWorldUV(0.08, 0.9, 0.08, 1.0), mats.darkSteel, lx, 0.45, lz);
  }
  // Tool backboard along port bulwark side + wrench & hammer
  add(
    workbenchStation,
    boxGeoWorldUV(0.05, 0.52, 2.36, 1.1),
    mats.benchTimber,
    -0.44,
    1.2,
    0,
  );
  add(workbenchStation, new THREE.BoxGeometry(0.02, 0.34, 0.05), mats.stainless, -0.4, 1.24, 0.25); // wrench
  add(workbenchStation, new THREE.BoxGeometry(0.025, 0.32, 0.03), mats.caprailWood, -0.4, 1.22, -0.05); // hammer shaft
  add(workbenchStation, new THREE.BoxGeometry(0.04, 0.05, 0.14), mats.darkSteel, -0.39, 1.37, -0.05); // hammer head

  // Detailed cast-iron bench vise (body, dynamic jaw, lead screw, T-bar handle)
  const viseGroup = new THREE.Group();
  viseGroup.position.set(0.3, 0.95, 0.82);
  workbenchStation.add(viseGroup);
  add(viseGroup, boxGeoWorldUV(0.22, 0.14, 0.2, 1.8), mats.viseBlue, 0, 0.07, 0);
  add(viseGroup, new THREE.BoxGeometry(0.06, 0.18, 0.22), mats.viseBlue, -0.08, 0.12, 0);
  add(viseGroup, new THREE.BoxGeometry(0.05, 0.18, 0.22), mats.viseBlue, 0.08, 0.12, 0);
  add(viseGroup, new THREE.BoxGeometry(0.02, 0.05, 0.22), mats.stainless, -0.04, 0.18, 0); // serrated jaw
  add(viseGroup, new THREE.BoxGeometry(0.02, 0.05, 0.22), mats.stainless, 0.04, 0.18, 0);
  add(
    viseGroup,
    new THREE.CylinderGeometry(0.022, 0.022, 0.26, 10).rotateZ(Math.PI / 2),
    mats.stainless,
    0.14,
    0.09,
    0,
  );
  add(
    viseGroup,
    new THREE.CylinderGeometry(0.01, 0.01, 0.24, 8).rotateX(Math.PI / 2),
    mats.stainless,
    0.25,
    0.09,
    0,
  );

  // Cantilevered steel toolbox (base, pitched lid, chrome latches, carry handle) + brass oil can
  const boxGroup = new THREE.Group();
  boxGroup.position.set(-0.02, 0.94, -0.56);
  boxGroup.rotation.y = 0.08;
  workbenchStation.add(boxGroup);
  add(boxGroup, boxGeoWorldUV(0.36, 0.17, 0.64, 1.5), mats.toolboxRed, 0, 0.085, 0);
  add(boxGroup, boxGeoWorldUV(0.375, 0.07, 0.655, 1.5), mats.toolboxRed, 0, 0.21, 0);
  add(boxGroup, new THREE.BoxGeometry(0.04, 0.04, 0.22), mats.stainless, 0, 0.265, 0); // handle
  for (const lz of [-0.18, 0.18]) {
    add(boxGroup, new THREE.BoxGeometry(0.02, 0.06, 0.04), mats.stainless, 0.185, 0.17, lz);
  }
  // Brass oil can
  add(workbenchStation, new THREE.CylinderGeometry(0.055, 0.07, 0.14, 12), mats.brass, 0.22, 1.01, 0.2);
  const spout = add(workbenchStation, new THREE.CylinderGeometry(0.006, 0.014, 0.14, 8), mats.brass, 0.26, 1.12, 0.2);
  spout.rotation.z = -0.45;

  // Lower shelf spare planks + coiled twisted Manila rope
  add(workbenchStation, boxGeoWorldUV(0.22, 0.05, 1.65, 1.2), mats.crateWood, -0.12, 0.36, 0.12);
  add(workbenchStation, boxGeoWorldUV(0.18, 0.045, 1.45, 1.2), mats.benchTimber, 0.12, 0.355, 0.22);
  add(
    workbenchStation,
    new THREE.TorusGeometry(0.23, 0.055, 10, 20).rotateX(Math.PI / 2),
    mats.rope,
    0.14,
    0.38,
    -0.76,
  );

  registerStation(
    "workbench",
    "Repair Workbench",
    "Craft & repair vessel parts from salvaged materials",
    workbenchStation,
  );

  // Station C: Center Raised Fish-Hold & Engine Access Hatch + Detailed Bilge Pump
  const engineStation = new THREE.Group();
  engineStation.position.set(0.35, deckY, 4.6);
  hullGroup.add(engineStation);

  add(engineStation, boxGeoWorldUV(2.38, 0.24, 2.58, 0.6), mats.darkSteel, 0, 0.12, 0);
  add(engineStation, boxGeoWorldUV(2.22, 0.08, 2.42, 0.6), mats.diamondPlate, 0, 0.27, 0);
  // Perimeter dogging clamps & lifting rings
  for (const dx of [-0.85, 0.85]) {
    for (const dz of [-1.26, 1.26]) {
      add(engineStation, new THREE.BoxGeometry(0.08, 0.12, 0.06), mats.galvanized, dx, 0.24, dz);
    }
  }
  for (const hz of [-0.95, 0.95]) {
    add(engineStation, new THREE.TorusGeometry(0.08, 0.015, 8, 14).rotateX(Math.PI / 2), mats.stainless, 0, 0.32, hz);
  }

  // Cast-iron manual bilge pump + brass collar + wooden grip + deck suction hose
  const pumpGroup = new THREE.Group();
  pumpGroup.position.set(1.42, 0, -0.85);
  engineStation.add(pumpGroup);
  add(pumpGroup, new THREE.CylinderGeometry(0.16, 0.18, 0.05, 12), mats.darkSteel, 0, 0.025, 0); // bolted base flange
  add(pumpGroup, new THREE.CylinderGeometry(0.085, 0.1, 0.84, 14), mats.funnelRed, 0, 0.44, 0);
  add(pumpGroup, new THREE.CylinderGeometry(0.105, 0.105, 0.09, 14), mats.brass, 0, 0.86, 0);
  // Discharge spout
  add(
    pumpGroup,
    new THREE.CylinderGeometry(0.032, 0.036, 0.22, 10).rotateZ(Math.PI / 2),
    mats.galvanized,
    0.13,
    0.72,
    0,
  );
  const pumpHandle = add(
    pumpGroup,
    new THREE.CylinderGeometry(0.022, 0.022, 0.68, 10),
    mats.stainless,
    0,
    0.92,
    0.24,
  );
  pumpHandle.rotation.x = 1.08;
  // Flexible suction hose lying flush on the deck into the hatch coaming
  add(
    pumpGroup,
    new THREE.CylinderGeometry(0.038, 0.038, 0.32, 10).rotateZ(Math.PI / 2),
    mats.rubber,
    -0.14,
    0.09,
    0,
  );

  registerStation(
    "engine",
    "Engine & Bilge Hatch",
    "Inspect engine condition & pump bilge water",
    engineStation,
  );

  // Station D: Watertight Steel Wheelhouse Door + Conduit + Caged Bulkhead Lamp
  const doorStation = new THREE.Group();
  doorStation.position.set(1.25, deckY, -1.66);
  hullGroup.add(doorStation);

  add(doorStation, boxGeoWorldUV(1.1, 2.06, 0.14, 0.8), mats.darkSteel, 0, 1.03, 0); // coaming frame
  add(doorStation, boxGeoWorldUV(0.88, 1.84, 0.16, 0.8), mats.doorSlate, 0, 1.05, 0.02); // rounded-feel recessed door
  // Heavy door hinges on starboard edge + dogging lever on port edge
  for (const hy of [0.48, 1.62]) {
    add(doorStation, new THREE.BoxGeometry(0.12, 0.14, 0.06), mats.darkSteel, 0.44, hy, 0.09);
  }
  add(doorStation, new THREE.BoxGeometry(0.2, 0.045, 0.08), mats.stainless, -0.32, 1.02, 0.12);
  // Brass porthole with bolts
  add(doorStation, new THREE.TorusGeometry(0.18, 0.032, 10, 20), mats.brass, 0, 1.48, 0.11);
  add(
    doorStation,
    new THREE.CylinderGeometry(0.17, 0.17, 0.04, 16).rotateX(Math.PI / 2),
    glassMat,
    0,
    1.48,
    0.1,
  );
  // Vertical electrical conduit pipe leading up to bulkhead floodlamp
  add(doorStation, new THREE.CylinderGeometry(0.014, 0.014, 2.15, 8), mats.galvanized, -0.68, 1.28, 0.02);

  registerStation(
    "helm",
    "Wheelhouse Door",
    "Return to helm / exterior view",
    doorStation,
  );

  // Starboard-side open-top fish totes, coiled rope & lugged trawl floats
  const clutterGroup = new THREE.Group();
  hullGroup.add(clutterGroup);

  const makeFishTote = (matUsed, x, y, z, rotY = 0) => {
    const tote = new THREE.Group();
    tote.position.set(x, y, z);
    tote.rotation.y = rotY;
    // Hollow open-top fish box (bottom + 4 walls + top rim)
    add(tote, boxGeoWorldUV(0.82, 0.04, 0.56, 1.4), matUsed, 0, 0.02, 0);
    add(tote, boxGeoWorldUV(0.82, 0.42, 0.04, 1.4), matUsed, 0, 0.23, -0.26);
    add(tote, boxGeoWorldUV(0.82, 0.42, 0.04, 1.4), matUsed, 0, 0.23, 0.26);
    add(tote, boxGeoWorldUV(0.04, 0.42, 0.52, 1.4), matUsed, -0.39, 0.23, 0);
    add(tote, boxGeoWorldUV(0.04, 0.42, 0.52, 1.4), matUsed, 0.39, 0.23, 0);
    hullGroup.add(tote);
  };
  makeFishTote(mats.crateYellow, 2.48, deckY, 7.55, -0.06);
  makeFishTote(mats.coolerLidBlue, 2.5, deckY, 8.28, 0.08);
  // Stacked second yellow tote slightly askew
  makeFishTote(mats.crateYellow, 2.48, deckY + 0.43, 7.55, 0.11);

  add(
    clutterGroup,
    new THREE.TorusGeometry(0.32, 0.072, 10, 22).rotateX(Math.PI / 2),
    mats.rope,
    2.45,
    deckY + 0.075,
    2.2,
  );
  for (const [fx, fz] of [
    [2.62, 5.6],
    [2.62, 6.25],
    [-2.62, 7.2],
    [-2.62, 7.85],
  ]) {
    const flt = add(
      clutterGroup,
      new THREE.SphereGeometry(0.27, 14, 12),
      mats.safetyOrange,
      fx,
      deckY + 0.27,
      fz,
    );
    add(flt, new THREE.TorusGeometry(0.06, 0.018, 6, 12), mats.rubber, 0, 0.27, 0);
  }

  // ---- 9. Bolted Steel Hull Patch Plates (visible when bilge/hull is patched) ----
  const hullPatchGroup = new THREE.Group();
  hullGroup.add(hullPatchGroup);
  add(
    hullPatchGroup,
    boxGeoWorldUV(0.12, 0.9, 2.3, 0.8),
    mats.patchRustSteel,
    BOAT_DIMS.B * 0.5 - 0.02,
    0.5,
    1.5,
  );
  add(
    hullPatchGroup,
    boxGeoWorldUV(0.12, 0.7, 1.8, 0.8),
    mats.patchRustSteel,
    -BOAT_DIMS.B * 0.5 + 0.02,
    0.4,
    -2.0,
  );
  hullPatchGroup.visible = false;

  // ---- 10. Navigation Lights (with Wing Shields), Caged Deck Lamp & Searchlight ----
  const lightsGroup = new THREE.Group();
  hullGroup.add(lightsGroup);

  const makeGlowSprite = (hex, scale) => {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: hex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sp.scale.setScalar(scale);
    return sp;
  };

  const navLights = [];
  const addNav = (hex, x, y, z, glowScale = 1.4, withShield = false) => {
    if (withShield) {
      const sx = Math.sign(x);
      add(lightsGroup, new THREE.BoxGeometry(0.18, 0.28, 0.42), mats.rubber, x - sx * 0.06, y, z);
    }
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.095, 10, 8),
      new THREE.MeshBasicMaterial({ color: hex }),
    );
    bulb.position.set(x, y, z);
    const glow = makeGlowSprite(hex, glowScale);
    bulb.add(glow);
    lightsGroup.add(bulb);
    navLights.push({ bulb, glow });
  };
  addNav(0xff3030, -2.22, deckY + 3.55, -5.0, 1.5, true); // port red wing shield
  addNav(0x32ff68, 2.22, deckY + 3.55, -5.0, 1.5, true); // starboard green wing shield
  addNav(0xfff4d8, 0, deckY + 9.85, -2.1, 1.9, false); // masthead

  // Physical brass-caged bulkhead floodlamp fixture + PointLight
  const lampFixture = new THREE.Group();
  lampFixture.position.set(0.55, deckY + 2.26, -1.55);
  lightsGroup.add(lampFixture);
  add(lampFixture, new THREE.CylinderGeometry(0.12, 0.16, 0.08, 12), mats.brass, 0, 0.1, 0);
  add(
    lampFixture,
    new THREE.SphereGeometry(0.1, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffe0a8 }),
    0,
    0,
    0,
  );
  add(lampFixture, new THREE.TorusGeometry(0.12, 0.012, 6, 14), mats.brass, 0, -0.02, 0);

  const deckLamp = new THREE.PointLight(0xffb86c, 0, 34, 1.45);
  deckLamp.position.set(0.55, deckY + 2.15, -1.4);
  const deckLampGlow = makeGlowSprite(0xffc982, 1.7);
  deckLamp.add(deckLampGlow);
  lightsGroup.add(deckLamp);

  // Searchlight housing on bridge brow + soft volumetric searchlight cone
  add(
    lightsGroup,
    new THREE.CylinderGeometry(0.16, 0.14, 0.34, 14).rotateX(Math.PI / 2),
    mats.stainless,
    0,
    deckY + 4.58,
    -6.95,
  );

  const searchlightMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.12 },
      uColor: { value: new THREE.Color(0xdff0ff) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  vUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: `
uniform float uOpacity;
uniform vec3 uColor;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  float along = pow(clamp(vUv.y, 0.0, 1.0), 1.85);
  float edge = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.35);
  gl_FragColor = vec4(uColor, along * edge * uOpacity);
}`,
  });
  const searchlightCone = new THREE.Mesh(
    new THREE.ConeGeometry(4.8, 34, 24, 1, true)
      .translate(0, -17, 0)
      .rotateX(Math.PI / 2),
    searchlightMat,
  );
  searchlightCone.position.set(0, deckY + 4.55, -7.12);
  searchlightCone.rotation.x = -0.14;
  searchlightCone.visible = false;
  lightsGroup.add(searchlightCone);

  return {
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
    stackExhaustLocal: new THREE.Vector3(1.15, deckY + 5.45, -2.55),
  };
}
