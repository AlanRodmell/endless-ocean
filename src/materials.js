import * as THREE from "three";

// Deterministic pseudo-random helper so surface weathering looks consistent
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Convert a grayscale height canvas into a tangent-space normal map CanvasTexture
function heightToNormalTexture(heightCanvas, strength = 2.2, repeatX = 1, repeatY = 1, aniso = 4) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext("2d").getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext("2d");
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      // Sobel filter
      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);

  const tex = new THREE.CanvasTexture(outCanvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = aniso;
  return tex;
}

function makeColorTex(canvas, repeatX = 1, repeatY = 1, aniso = 4) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = aniso;
  return tex;
}

function makeDataTex(canvas, repeatX = 1, repeatY = 1, aniso = 4) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = aniso;
  return tex;
}

// Re-maps BoxGeometry UVs to world-meter dimensions so tiled steel/wood textures never stretch
export function boxGeoWorldUV(w, h, d, uvScale = 0.5) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (nx > 0.5) {
      uv.setXY(i, (z + d * 0.5) * uvScale, (y + h * 0.5) * uvScale);
    } else if (ny > 0.5) {
      uv.setXY(i, (x + w * 0.5) * uvScale, (z + d * 0.5) * uvScale);
    } else {
      uv.setXY(i, (x + w * 0.5) * uvScale, (y + h * 0.5) * uvScale);
    }
  }
  return geo;
}

// ---- 1. Heavy Caulked Marine Timber Deck Planks (Albedo + Normal + Wet/Worn Roughness) ----
function buildDeckPlankMaterial(aniso) {
  const S = 512;
  const rand = mulberry32(104729);

  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  const rghC = document.createElement("canvas");
  colC.width = hgtC.width = rghC.width = S;
  colC.height = hgtC.height = rghC.height = S;

  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");
  const rCtx = rghC.getContext("2d");

  // Base pitch seam color / recessed groove / matte seam roughness
  cCtx.fillStyle = "#191613";
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(45,45,45)";
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = "rgb(235,235,235)";
  rCtx.fillRect(0, 0, S, S);

  // 8 wide planks per 1.6m tile => realistic 20cm wide marine Douglas-fir / teak deck planks
  const planks = 8;
  const pw = S / planks;
  const seam = 3.5;

  for (let i = 0; i < planks; i++) {
    const px = i * pw;
    const warmShift = (rand() - 0.5) * 18;
    const lumShift = (rand() - 0.5) * 16;
    const rBase = Math.round(118 + warmShift + lumShift);
    const gBase = Math.round(98 + warmShift * 0.7 + lumShift);
    const bBase = Math.round(74 + warmShift * 0.4 + lumShift);

    // Subtle bevel across plank width in height map (crowned timber)
    const hGrad = hCtx.createLinearGradient(px + seam, 0, px + pw - seam, 0);
    hGrad.addColorStop(0, "rgb(155,155,155)");
    hGrad.addColorStop(0.12, "rgb(205,205,205)");
    hGrad.addColorStop(0.88, "rgb(205,205,205)");
    hGrad.addColorStop(1, "rgb(155,155,155)");
    hCtx.fillStyle = hGrad;
    hCtx.fillRect(px + seam * 0.5, 0, pw - seam, S);

    cCtx.fillStyle = `rgb(${rBase}, ${gBase}, ${bBase})`;
    cCtx.fillRect(px + seam * 0.5, 0, pw - seam, S);

    const baseRough = Math.round(175 + (rand() - 0.5) * 28);
    rCtx.fillStyle = `rgb(${baseRough},${baseRough},${baseRough})`;
    rCtx.fillRect(px + seam * 0.5, 0, pw - seam, S);

    // Fine longitudinal wood grain fibers & cathedral grain
    for (let g = 0; g < 95; g++) {
      const gx = px + seam + rand() * (pw - seam * 2);
      const gy = rand() * S;
      const gh = 30 + rand() * 140;
      const gw = 1 + rand() * 2.4;
      const dark = rand() > 0.42;
      cCtx.fillStyle = dark
        ? `rgba(32, 22, 14, ${0.05 + rand() * 0.09})`
        : `rgba(235, 215, 185, ${0.03 + rand() * 0.06})`;
      cCtx.fillRect(gx, gy, gw, gh);

      hCtx.fillStyle = dark ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.04)";
      hCtx.fillRect(gx, gy, gw, gh);
    }

    // Occasional small wood knot
    if (rand() > 0.35) {
      const kx = px + pw * (0.3 + rand() * 0.4);
      const ky = 60 + rand() * (S - 120);
      const kr = 3.5 + rand() * 4;
      const kGrad = cCtx.createRadialGradient(kx, ky, 1, kx, ky, kr * 2.2);
      kGrad.addColorStop(0, "rgba(38, 24, 14, 0.78)");
      kGrad.addColorStop(0.5, "rgba(58, 40, 24, 0.35)");
      kGrad.addColorStop(1, "rgba(58, 40, 24, 0)");
      cCtx.fillStyle = kGrad;
      cCtx.beginPath();
      cCtx.ellipse(kx, ky, kr * 1.1, kr * 2.2, 0, 0, Math.PI * 2);
      cCtx.fill();
    }

    // Staggered butt joint + twin countersunk dowel plugs
    const jointY = Math.round(((i * 193 + 71) % (S - 80)) + 40);
    cCtx.fillStyle = "#181512";
    cCtx.fillRect(px, jointY - 1.5, pw, 3);
    hCtx.fillStyle = "rgb(50,50,50)";
    hCtx.fillRect(px, jointY - 1.5, pw, 3);

    for (const dx of [pw * 0.26, pw * 0.74]) {
      for (const dy of [-9, 9]) {
        cCtx.fillStyle = "rgba(52, 38, 26, 0.85)";
        cCtx.beginPath();
        cCtx.arc(px + dx, jointY + dy, 2.4, 0, Math.PI * 2);
        cCtx.fill();
        hCtx.fillStyle = "rgb(140,140,140)";
        hCtx.beginPath();
        hCtx.arc(px + dx, jointY + dy, 2.4, 0, Math.PI * 2);
        hCtx.fill();
      }
    }
  }

  // Salt-spray damp sheen patches (lowers roughness locally so sky & warm deck lamp gleam on wet wood)
  for (let p = 0; p < 18; p++) {
    const wx = rand() * S;
    const wy = rand() * S;
    const wr = 35 + rand() * 85;
    const rg = rCtx.createRadialGradient(wx, wy, 4, wx, wy, wr);
    rg.addColorStop(0, "rgba(75, 75, 75, 0.55)");
    rg.addColorStop(1, "rgba(180, 180, 180, 0)");
    rCtx.fillStyle = rg;
    rCtx.beginPath();
    rCtx.arc(wx, wy, wr, 0, Math.PI * 2);
    rCtx.fill();

    // Slightly darken damp wood in albedo
    const cg = cCtx.createRadialGradient(wx, wy, 4, wx, wy, wr);
    cg.addColorStop(0, "rgba(18, 16, 14, 0.14)");
    cg.addColorStop(1, "rgba(18, 16, 14, 0)");
    cCtx.fillStyle = cg;
    cCtx.beginPath();
    cCtx.arc(wx, wy, wr, 0, Math.PI * 2);
    cCtx.fill();
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 1, 1, aniso),
    normalMap: heightToNormalTexture(hgtC, 2.4, 1, 1, aniso),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: makeDataTex(rghC, 1, 1, aniso),
    roughness: 0.92,
    metalness: 0.03,
  });
}

// ---- 2. Outer Welded Steel Hull Material (Strakes, Oil-canning, Boot-top Scum, Salt & Rust) ----
function buildOuterHullMaterial(aniso) {
  const W = 1024;
  const H = 512;
  const rand = mulberry32(99371);

  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  const rghC = document.createElement("canvas");
  colC.width = hgtC.width = rghC.width = W;
  colC.height = hgtC.height = rghC.height = H;

  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");
  const rCtx = rghC.getContext("2d");

  // UV layout for outer hull:
  // v = 0.0 (keel) -> v = 0.42 (red antifouling) -> v = 0.54 (black boot-top) -> v = 1.0 (navy steel topsides)
  const hullGrad = cCtx.createLinearGradient(0, H, 0, 0); // canvas y=H is v=0 (bottom), y=0 is v=1 (top)
  hullGrad.addColorStop(0.0, "#681f1a");
  hullGrad.addColorStop(0.4, "#7c261f");
  hullGrad.addColorStop(0.42, "#15191e");
  hullGrad.addColorStop(0.53, "#171c22");
  hullGrad.addColorStop(0.55, "#193654");
  hullGrad.addColorStop(0.96, "#1f4163");
  hullGrad.addColorStop(1.0, "#24496e");
  cCtx.fillStyle = hullGrad;
  cCtx.fillRect(0, 0, W, H);

  hCtx.fillStyle = "rgb(128,128,128)";
  hCtx.fillRect(0, 0, W, H);

  // Wet lower hull is glossier (lower roughness), upper salt-weathered paint is rougher
  const rghGrad = rCtx.createLinearGradient(0, H, 0, 0);
  rghGrad.addColorStop(0.0, "rgb(95,95,95)");
  rghGrad.addColorStop(0.52, "rgb(80,80,80)");
  rghGrad.addColorStop(0.62, "rgb(135,135,135)");
  rghGrad.addColorStop(1.0, "rgb(168,168,168)");
  rCtx.fillStyle = rghGrad;
  rCtx.fillRect(0, 0, W, H);

  // Welded steel hull plates + subtle frame "oil-canning" pillows (catches realistic ocean sky reflections!)
  const cols = 16;
  const rows = 7;
  const pw = W / cols;
  const ph = H / rows;

  for (let ry = 0; ry < rows; ry++) {
    const stagger = (ry % 2) * (pw * 0.5);
    // Horizontal strake lap/weld bead
    const sy = Math.round(ry * ph);
    hCtx.fillStyle = "rgb(195,195,195)";
    hCtx.fillRect(0, sy, W, 2);
    hCtx.fillStyle = "rgb(90,90,90)";
    hCtx.fillRect(0, sy + 2, W, 2);
    cCtx.fillStyle = "rgba(10, 16, 24, 0.22)";
    cCtx.fillRect(0, sy + 1, W, 2);

    for (let cx = -1; cx <= cols; cx++) {
      const px = cx * pw + stagger;
      // Subtle concave oil-canning inside each steel plate
      const og = hCtx.createRadialGradient(
        px + pw * 0.5,
        sy + ph * 0.5,
        4,
        px + pw * 0.5,
        sy + ph * 0.5,
        pw * 0.58,
      );
      og.addColorStop(0, "rgba(96,96,96,0.42)");
      og.addColorStop(1, "rgba(150,150,150,0)");
      hCtx.fillStyle = og;
      hCtx.fillRect(px + 2, sy + 2, pw - 4, ph - 4);

      // Vertical weld seam
      hCtx.fillStyle = "rgb(185,185,185)";
      hCtx.fillRect(px, sy, 2, ph);
      cCtx.fillStyle = "rgba(10, 16, 24, 0.16)";
      cCtx.fillRect(px, sy, 2, ph);
    }
  }

  // Waterline salt/algae scum band around v = 0.53 (y ≈ H * 0.47)
  const wlY = H * 0.47;
  for (let i = 0; i < 420; i++) {
    const x = rand() * W;
    const y = wlY + (rand() - 0.5) * 26;
    const w = 6 + rand() * 28;
    const h = 2 + rand() * 7;
    cCtx.fillStyle =
      rand() > 0.45
        ? `rgba(185, 192, 178, ${0.06 + rand() * 0.12})`
        : `rgba(48, 62, 42, ${0.08 + rand() * 0.14})`;
    cCtx.fillRect(x, y, w, h);
    rCtx.fillStyle = "rgba(225,225,225,0.35)";
    rCtx.fillRect(x, y, w, h);
  }

  // Rust chips & vertical rust streaks weeping down from gunwale & rub-rail
  for (let i = 0; i < 160; i++) {
    const rx = rand() * W;
    const ry = rand() * H * 0.55;
    const rw = 2 + rand() * 5;
    const rh = 14 + rand() * 68;
    const g = cCtx.createLinearGradient(0, ry, 0, ry + rh);
    g.addColorStop(0, `rgba(138, 56, 24, ${0.35 + rand() * 0.35})`);
    g.addColorStop(0.4, `rgba(115, 48, 22, ${0.18 + rand() * 0.2})`);
    g.addColorStop(1, "rgba(95, 42, 20, 0)");
    cCtx.fillStyle = g;
    cCtx.fillRect(rx, ry, rw, rh);

    // Chipped paint edge pit + matte rust roughness
    hCtx.fillStyle = "rgba(65,65,65,0.5)";
    hCtx.fillRect(rx, ry, rw, Math.min(8, rh * 0.25));
    rCtx.fillStyle = "rgba(235,235,235,0.55)";
    rCtx.fillRect(rx, ry, rw, rh * 0.6);
  }

  // Subtle white painted Plimsoll / draft marks near bow & stern
  cCtx.fillStyle = "rgba(230, 236, 240, 0.55)";
  for (const dx of [W * 0.08, W * 0.91]) {
    for (let m = 0; m < 5; m++) {
      cCtx.fillRect(dx, wlY - 18 + m * 9, 10, 2.5);
    }
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 1, 1, aniso),
    normalMap: heightToNormalTexture(hgtC, 2.1, 1, 1, aniso),
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: makeDataTex(rghC, 1, 1, aniso),
    roughness: 0.88,
    metalness: 0.18,
  });
}

// ---- 3. Painted Marine Steel (Cabin Bulkheads, Bulwarks, Dark Structural Steel, Machinery) ----
function buildPaintedSteelMaterial({
  baseHex = "#e4e3da",
  rustAmt = 0.25,
  chipMetal = 0.3,
  roughBase = 165,
  metalBase = 0.15,
  seed = 42,
  aniso = 4,
}) {
  const S = 512;
  const rand = mulberry32(seed);

  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  const rghC = document.createElement("canvas");
  const metC = document.createElement("canvas");
  colC.width = hgtC.width = rghC.width = metC.width = S;
  colC.height = hgtC.height = rghC.height = metC.height = S;

  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");
  const rCtx = rghC.getContext("2d");
  const mCtx = metC.getContext("2d");

  cCtx.fillStyle = baseHex;
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(140,140,140)";
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
  rCtx.fillRect(0, 0, S, S);
  const mVal = Math.round(metalBase * 255);
  mCtx.fillStyle = `rgb(${mVal},${mVal},${mVal})`;
  mCtx.fillRect(0, 0, S, S);

  // Subtle brushed/rolled steel & multi-coat marine paint stipple
  for (let i = 0; i < 900; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const w = 6 + rand() * 28;
    const h = 4 + rand() * 22;
    const v = rand() > 0.5 ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.03)";
    cCtx.fillStyle = v;
    cCtx.fillRect(x, y, w, h);
    const rv = Math.round(roughBase + (rand() - 0.5) * 42);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.35)`;
    rCtx.fillRect(x, y, w, h);
    const hv = Math.round(140 + (rand() - 0.5) * 18);
    hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.3)`;
    hCtx.fillRect(x, y, w, h);
  }

  // Welded panel seams + rivet rows
  const panels = [
    [2, 2, 250, 250],
    [258, 2, 250, 250],
    [2, 258, 250, 250],
    [258, 258, 250, 250],
  ];
  for (const [px, py, pw, ph] of panels) {
    cCtx.strokeStyle = "rgba(18, 24, 30, 0.18)";
    cCtx.lineWidth = 2;
    cCtx.strokeRect(px, py, pw, ph);

    hCtx.strokeStyle = "rgb(85,85,85)";
    hCtx.lineWidth = 2.5;
    hCtx.strokeRect(px, py, pw, ph);

    // Rivet/bolt heads along seams
    for (let t = 14; t < pw - 10; t += 28) {
      for (const [rx, ry] of [
        [px + t, py + 7],
        [px + t, py + ph - 7],
        [px + 7, py + t],
        [px + pw - 7, py + t],
      ]) {
        hCtx.fillStyle = "rgb(215,215,215)";
        hCtx.beginPath();
        hCtx.arc(rx, ry, 2.1, 0, Math.PI * 2);
        hCtx.fill();
        cCtx.fillStyle = "rgba(0,0,0,0.08)";
        cCtx.beginPath();
        cCtx.arc(rx, ry + 1, 2.2, 0, Math.PI * 2);
        cCtx.fill();
      }
    }
  }

  // Rust streaks, grime drips & chipped bare-metal spots
  const streakCount = Math.round(140 * rustAmt * 2.2);
  for (let i = 0; i < streakCount; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const w = 2 + rand() * 5;
    const h = 12 + rand() * 56;
    const g = cCtx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, `rgba(132, 58, 24, ${0.28 + rand() * 0.3})`);
    g.addColorStop(1, "rgba(110, 50, 22, 0)");
    cCtx.fillStyle = g;
    cCtx.fillRect(x, y, w, h);

    // Paint chip depression exposing bare steel / rust
    if (rand() < chipMetal) {
      cCtx.fillStyle = "rgba(92, 98, 104, 0.65)";
      cCtx.fillRect(x - 1, y - 1, w + 1, 4 + rand() * 5);
      hCtx.fillStyle = "rgb(75,75,75)";
      hCtx.fillRect(x - 1, y - 1, w + 1, 4 + rand() * 5);
      mCtx.fillStyle = "rgb(220,220,220)";
      mCtx.fillRect(x - 1, y - 1, w + 1, 4 + rand() * 5);
      rCtx.fillStyle = "rgb(95,95,95)";
      rCtx.fillRect(x - 1, y - 1, w + 1, 4 + rand() * 5);
    } else {
      rCtx.fillStyle = "rgba(235,235,235,0.5)";
      rCtx.fillRect(x, y, w, h * 0.5);
    }
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 1, 1, aniso),
    normalMap: heightToNormalTexture(hgtC, 1.85, 1, 1, aniso),
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: makeDataTex(rghC, 1, 1, aniso),
    metalnessMap: makeDataTex(metC, 1, 1, aniso),
    roughness: 1.0,
    metalness: 1.0,
  });
}

// ---- 4. Hardwood / Timber Grain Material (Caprails, Workbench, Bait Board, Crates) ----
function buildHardwoodMaterial({
  r = 122,
  g = 86,
  b = 56,
  roughBase = 155,
  slatted = false,
  seed = 777,
  aniso = 4,
}) {
  const S = 256;
  const rand = mulberry32(seed);
  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  const rghC = document.createElement("canvas");
  colC.width = hgtC.width = rghC.width = S;
  colC.height = hgtC.height = rghC.height = S;

  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");
  const rCtx = rghC.getContext("2d");

  cCtx.fillStyle = `rgb(${r},${g},${b})`;
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(150,150,150)";
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
  rCtx.fillRect(0, 0, S, S);

  // Rich wood grain streaks
  for (let i = 0; i < 420; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const w = 1 + rand() * 2.5;
    const h = 24 + rand() * 95;
    const dark = rand() > 0.45;
    cCtx.fillStyle = dark
      ? `rgba(25, 14, 6, ${0.07 + rand() * 0.11})`
      : `rgba(255, 228, 195, ${0.04 + rand() * 0.07})`;
    cCtx.fillRect(x, y, w, h);
    hCtx.fillStyle = dark ? "rgba(80,80,80,0.22)" : "rgba(210,210,210,0.18)";
    hCtx.fillRect(x, y, w, h);
    const rv = Math.round(roughBase + (dark ? 22 : -18));
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.25)`;
    rCtx.fillRect(x, y, w, h);
  }

  if (slatted) {
    // Crate slats & nail heads
    for (let sy = 0; sy < S; sy += 64) {
      cCtx.fillStyle = "rgba(15, 10, 6, 0.72)";
      cCtx.fillRect(0, sy, S, 4);
      hCtx.fillStyle = "rgb(40,40,40)";
      hCtx.fillRect(0, sy, S, 4);
      for (const nx of [18, S - 18]) {
        cCtx.fillStyle = "rgba(35,35,38,0.85)";
        cCtx.beginPath();
        cCtx.arc(nx, sy + 14, 3, 0, Math.PI * 2);
        cCtx.fill();
        cCtx.beginPath();
        cCtx.arc(nx, sy + 50, 3, 0, Math.PI * 2);
        cCtx.fill();
      }
    }
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 1, 1, aniso),
    normalMap: heightToNormalTexture(hgtC, 1.6, 1, 1, aniso),
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: makeDataTex(rghC, 1, 1, aniso),
    roughness: 1.0,
    metalness: 0.04,
  });
}

// ---- 5. Raised Diamond-Plate Non-Slip Steel ----
function buildDiamondPlateMaterial(aniso) {
  const S = 256;
  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  const rghC = document.createElement("canvas");
  colC.width = hgtC.width = rghC.width = S;
  colC.height = hgtC.height = rghC.height = S;

  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");
  const rCtx = rghC.getContext("2d");

  cCtx.fillStyle = "#2f3840";
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(90,90,90)";
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = "rgb(175,175,175)";
  rCtx.fillRect(0, 0, S, S);

  const step = 16;
  for (let y = 0; y < S; y += step) {
    for (let x = 0; x < S; x += step) {
      const alt = ((x / step + y / step) & 1) === 0;
      const angle = alt ? Math.PI * 0.25 : -Math.PI * 0.25;
      const cx = x + step * 0.5;
      const cy = y + step * 0.5;

      // Raised polished lug
      hCtx.save();
      hCtx.translate(cx, cy);
      hCtx.rotate(angle);
      hCtx.fillStyle = "rgb(235,235,235)";
      hCtx.beginPath();
      hCtx.ellipse(0, 0, 5.2, 1.9, 0, 0, Math.PI * 2);
      hCtx.fill();
      hCtx.restore();

      cCtx.save();
      cCtx.translate(cx, cy);
      cCtx.rotate(angle);
      cCtx.fillStyle = "#48545e";
      cCtx.beginPath();
      cCtx.ellipse(0, 0, 5.0, 1.7, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();

      // Worn shiny tops on diamond lugs
      rCtx.save();
      rCtx.translate(cx, cy);
      rCtx.rotate(angle);
      rCtx.fillStyle = "rgb(82,82,82)";
      rCtx.beginPath();
      rCtx.ellipse(0, 0, 4.8, 1.6, 0, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.restore();
    }
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 3, 3, aniso),
    normalMap: heightToNormalTexture(hgtC, 2.5, 3, 3, aniso),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: makeDataTex(rghC, 3, 3, aniso),
    roughness: 1.0,
    metalness: 0.55,
  });
}

// ---- 6. Galvanized Spangle & Brushed Marine Metal ----
function buildGalvanizedMetalMaterial(aniso, hex = "#9ca7af", roughBase = 98, metal = 0.78) {
  const S = 256;
  const rand = mulberry32(31337);
  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  const rghC = document.createElement("canvas");
  colC.width = hgtC.width = rghC.width = S;
  colC.height = hgtC.height = rghC.height = S;

  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");
  const rCtx = rghC.getContext("2d");

  cCtx.fillStyle = hex;
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(128,128,128)";
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
  rCtx.fillRect(0, 0, S, S);

  // Zinc spangle facets + fine brushed scratches
  for (let i = 0; i < 360; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 3 + rand() * 9;
    const delta = Math.round((rand() - 0.5) * 46);
    const rv = Math.max(35, Math.min(220, roughBase + delta));
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.5)`;
    rCtx.fillRect(x, y, r, r * 0.7);
    cCtx.fillStyle =
      delta > 0 ? "rgba(0,0,0,0.035)" : "rgba(255,255,255,0.045)";
    cCtx.fillRect(x, y, r, r * 0.7);
  }
  for (let i = 0; i < 240; i++) {
    const y = rand() * S;
    hCtx.fillStyle = rand() > 0.5 ? "rgba(180,180,180,0.22)" : "rgba(80,80,80,0.22)";
    hCtx.fillRect(rand() * S, y, 18 + rand() * 48, 1);
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 2, 2, aniso),
    normalMap: heightToNormalTexture(hgtC, 1.1, 2, 2, aniso),
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: makeDataTex(rghC, 2, 2, aniso),
    roughness: 1.0,
    metalness: metal,
  });
}

// ---- 7. Wound Steel Wire Cable & Twisted Laid Rope & Molded Tire Rubber ----
function buildCableMaterial(aniso) {
  const S = 256;
  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  colC.width = hgtC.width = S;
  colC.height = hgtC.height = S;
  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");

  cCtx.fillStyle = "#48423b";
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(80,80,80)";
  hCtx.fillRect(0, 0, S, S);

  // Tightly wound greased wire-rope wraps with diagonal strand twist
  const wraps = 32;
  const wh = S / wraps;
  for (let i = 0; i < wraps; i++) {
    const y = i * wh;
    const g = hCtx.createLinearGradient(0, y, 0, y + wh);
    g.addColorStop(0, "rgb(55,55,55)");
    g.addColorStop(0.5, "rgb(235,235,235)");
    g.addColorStop(1, "rgb(55,55,55)");
    hCtx.fillStyle = g;
    hCtx.fillRect(0, y, S, wh);

    const cg = cCtx.createLinearGradient(0, y, 0, y + wh);
    cg.addColorStop(0, "#24201c");
    cg.addColorStop(0.5, "#6e685f");
    cg.addColorStop(1, "#24201c");
    cCtx.fillStyle = cg;
    cCtx.fillRect(0, y, S, wh);

    for (let x = 0; x < S; x += 12) {
      hCtx.fillStyle = "rgba(0,0,0,0.22)";
      hCtx.fillRect(x + ((i * 4) % 12), y + 1, 3, wh - 2);
    }
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 1, 2, aniso),
    normalMap: heightToNormalTexture(hgtC, 2.6, 1, 2, aniso),
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.48,
    metalness: 0.62,
  });
}

function buildRopeMaterial(aniso) {
  const S = 128;
  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  colC.width = hgtC.width = S;
  colC.height = hgtC.height = S;
  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");

  cCtx.fillStyle = "#b89d72";
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(110,110,110)";
  hCtx.fillRect(0, 0, S, S);

  // Diagonal 3-strand Manila/hemp twist
  hCtx.strokeStyle = "rgb(235,235,235)";
  hCtx.lineWidth = 7;
  cCtx.strokeStyle = "#cbb288";
  cCtx.lineWidth = 6;
  for (let x = -S; x < S * 2; x += 16) {
    hCtx.beginPath();
    hCtx.moveTo(x, 0);
    hCtx.lineTo(x + S * 0.75, S);
    hCtx.stroke();

    cCtx.beginPath();
    cCtx.moveTo(x, 0);
    cCtx.lineTo(x + S * 0.75, S);
    cCtx.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 6, 2, aniso),
    normalMap: heightToNormalTexture(hgtC, 2.4, 6, 2, aniso),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.92,
    metalness: 0.0,
  });
}

function buildRubberTireMaterial(aniso) {
  const S = 256;
  const rand = mulberry32(8080);
  const colC = document.createElement("canvas");
  const hgtC = document.createElement("canvas");
  colC.width = hgtC.width = S;
  colC.height = hgtC.height = S;
  const cCtx = colC.getContext("2d");
  const hCtx = hgtC.getContext("2d");

  cCtx.fillStyle = "#1c1f22";
  cCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = "rgb(120,120,120)";
  hCtx.fillRect(0, 0, S, S);

  // Molded tread ribs & salt scuffs
  for (let y = 0; y < S; y += 16) {
    hCtx.fillStyle = "rgb(205,205,205)";
    hCtx.fillRect(0, y, S, 7);
    cCtx.fillStyle = "#25292d";
    cCtx.fillRect(0, y, S, 7);
  }
  for (let i = 0; i < 180; i++) {
    cCtx.fillStyle = `rgba(165, 175, 180, ${0.03 + rand() * 0.06})`;
    cCtx.fillRect(rand() * S, rand() * S, 4 + rand() * 14, 2 + rand() * 8);
  }

  return new THREE.MeshStandardMaterial({
    map: makeColorTex(colC, 4, 2, aniso),
    normalMap: heightToNormalTexture(hgtC, 2.0, 4, 2, aniso),
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.86,
    metalness: 0.04,
  });
}

export function createMaritimeMaterials(aniso = 4) {
  return {
    deckPlanks: buildDeckPlankMaterial(aniso),
    outerHull: buildOuterHullMaterial(aniso),
    cabinSteel: buildPaintedSteelMaterial({
      baseHex: "#e6e4db",
      rustAmt: 0.22,
      chipMetal: 0.18,
      roughBase: 158,
      metalBase: 0.1,
      seed: 101,
      aniso,
    }),
    bulwarkInner: buildPaintedSteelMaterial({
      baseHex: "#dadbcf",
      rustAmt: 0.34,
      chipMetal: 0.22,
      roughBase: 168,
      metalBase: 0.1,
      seed: 202,
      aniso,
    }),
    darkSteel: buildPaintedSteelMaterial({
      baseHex: "#323d46",
      rustAmt: 0.35,
      chipMetal: 0.42,
      roughBase: 142,
      metalBase: 0.52,
      seed: 303,
      aniso,
    }),
    winchOrange: buildPaintedSteelMaterial({
      baseHex: "#c46320",
      rustAmt: 0.38,
      chipMetal: 0.45,
      roughBase: 138,
      metalBase: 0.32,
      seed: 404,
      aniso,
    }),
    funnelRed: buildPaintedSteelMaterial({
      baseHex: "#96281e",
      rustAmt: 0.3,
      chipMetal: 0.35,
      roughBase: 148,
      metalBase: 0.25,
      seed: 505,
      aniso,
    }),
    doorSlate: buildPaintedSteelMaterial({
      baseHex: "#4e616e",
      rustAmt: 0.26,
      chipMetal: 0.32,
      roughBase: 135,
      metalBase: 0.35,
      seed: 606,
      aniso,
    }),
    toolboxRed: buildPaintedSteelMaterial({
      baseHex: "#b52f22",
      rustAmt: 0.2,
      chipMetal: 0.48,
      roughBase: 112,
      metalBase: 0.38,
      seed: 707,
      aniso,
    }),
    viseBlue: buildPaintedSteelMaterial({
      baseHex: "#244e70",
      rustAmt: 0.22,
      chipMetal: 0.52,
      roughBase: 128,
      metalBase: 0.58,
      seed: 808,
      aniso,
    }),
    patchRustSteel: buildPaintedSteelMaterial({
      baseHex: "#5d4938",
      rustAmt: 0.65,
      chipMetal: 0.55,
      roughBase: 185,
      metalBase: 0.45,
      seed: 909,
      aniso,
    }),
    barrelBlue: buildPaintedSteelMaterial({
      baseHex: "#2f536b",
      rustAmt: 0.48,
      chipMetal: 0.45,
      roughBase: 136,
      metalBase: 0.48,
      seed: 950,
      aniso,
    }),
    caprailWood: buildHardwoodMaterial({
      r: 108,
      g: 74,
      b: 48,
      roughBase: 138,
      seed: 111,
      aniso,
    }),
    benchTimber: buildHardwoodMaterial({
      r: 124,
      g: 90,
      b: 58,
      roughBase: 168,
      seed: 222,
      aniso,
    }),
    baitBoardWood: buildHardwoodMaterial({
      r: 198,
      g: 176,
      b: 140,
      roughBase: 145,
      seed: 333,
      aniso,
    }),
    crateWood: buildHardwoodMaterial({
      r: 142,
      g: 106,
      b: 68,
      roughBase: 185,
      slatted: true,
      seed: 444,
      aniso,
    }),
    diamondPlate: buildDiamondPlateMaterial(aniso),
    galvanized: buildGalvanizedMetalMaterial(aniso, "#9ca7af", 104, 0.78),
    stainless: buildGalvanizedMetalMaterial(aniso, "#cfd6dc", 52, 0.9),
    brass: buildGalvanizedMetalMaterial(aniso, "#c29b48", 68, 0.88),
    cable: buildCableMaterial(aniso),
    rope: buildRopeMaterial(aniso),
    rubber: buildRubberTireMaterial(aniso),
    safetyOrange: buildPaintedSteelMaterial({
      baseHex: "#db4d1e",
      rustAmt: 0.12,
      chipMetal: 0.05,
      roughBase: 108,
      metalBase: 0.05,
      seed: 515,
      aniso,
    }),
    coolerWhite: buildPaintedSteelMaterial({
      baseHex: "#e6ecee",
      rustAmt: 0.08,
      chipMetal: 0.02,
      roughBase: 102,
      metalBase: 0.04,
      seed: 616,
      aniso,
    }),
    coolerLidBlue: buildPaintedSteelMaterial({
      baseHex: "#2b6891",
      rustAmt: 0.08,
      chipMetal: 0.02,
      roughBase: 108,
      metalBase: 0.04,
      seed: 617,
      aniso,
    }),
    crateYellow: buildPaintedSteelMaterial({
      baseHex: "#cf9b26",
      rustAmt: 0.14,
      chipMetal: 0.04,
      roughBase: 128,
      metalBase: 0.04,
      seed: 618,
      aniso,
    }),
  };
}
