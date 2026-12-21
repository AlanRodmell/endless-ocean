import test from "node:test";
import assert from "node:assert/strict";
import {
  G, TAU, windSeaParams, swellParams, moment0, spreading, cascadeBands, buildCascade,
  seaSpectrum, beaufort, CASCADE_LENGTHS, BAND_INDEX,
} from "../src/oceanSpectrum.js";
import { createOceanField } from "../src/oceanField.js";

const MODERATE = { u10: 9.9, fetchKm: 150, windDir: 0.5, swellHs: 1.5, swellTp: 11, swellDir: 1 };
const STORM = { u10: 25, fetchKm: 800, windDir: 0.5, swellHs: 4, swellTp: 14, swellDir: 0.8 };

// Exact reference: direct summation of every mode in the field.
function directSum(field, x, z, t) {
  let h = 0, vy = 0;
  for (const c of field.cascades) {
    const m = c.modes;
    for (let i = 0; i < m.index.length; i++) {
      const j = m.neg[i], w = m.omega[i], c0 = Math.cos(w * t), s0 = Math.sin(w * t);
      const pr = m.h0r[i] * c0 + m.h0i[i] * s0, pi = m.h0i[i] * c0 - m.h0r[i] * s0;
      const qr = m.h0r[j] * c0 + m.h0i[j] * s0, qi = m.h0r[j] * s0 - m.h0i[j] * c0;
      const ph = m.kx[i] * (x + c.offX) + m.kz[i] * (z + c.offZ), cp = Math.cos(ph), sp = Math.sin(ph);
      h += (pr + qr) * cp - (pi + qi) * sp;
      vy += w * (pi - qi) * cp - w * (qr - pr) * sp;
    }
  }
  return { h, vy };
}

function rng(seed) { let a = seed >>> 0; return () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296); }

test("wind sea follows JONSWAP fetch-limited growth and the fully developed limit", () => {
  for (const [u, fetchKm] of [[8, 20], [12, 100], [18, 200]]) {
    const w = windSeaParams(u, fetchKm * 1000), x = (G * fetchKm * 1000) / (u * u);
    assert.ok(Math.abs(w.hs - (0.0016 * Math.sqrt(x) * u * u) / G) < 1e-9, "growth-law Hs");
    assert.ok(Math.abs(4 * Math.sqrt(moment0(w)) - w.hs) / w.hs < 0.002, "spectrum variance reproduces Hs");
  }
  const full = windSeaParams(20, 1e7);
  assert.ok(Math.abs(full.hs - (0.21 * 400) / G) < 1e-9, "Pierson-Moskowitz Hs cap");
  assert.ok(Math.abs(full.omegaP - (0.877 * G) / 20) < 1e-9, "Pierson-Moskowitz peak frequency");
  assert.ok(windSeaParams(10, 200e3).hs > windSeaParams(10, 50e3).hs, "Hs grows with fetch");
  assert.ok(windSeaParams(14, 100e3).hs > windSeaParams(10, 100e3).hs, "Hs grows with wind");
  assert.ok(windSeaParams(10, 200e3).tp > windSeaParams(10, 50e3).tp, "period grows with fetch");
  assert.equal(windSeaParams(0, 100e3).hs, 0);
});

test("swell spectrum reproduces the requested Hs and period", () => {
  const s = swellParams(2.5, 12);
  assert.ok(Math.abs(4 * Math.sqrt(moment0(s)) - 2.5) < 1e-3);
  assert.ok(Math.abs(s.tp - 12) < 1e-9);
  assert.ok(Math.abs(s.peakWavelength - (G * 144) / TAU) < 1e-6);
});

test("directional spreading integrates to one", () => {
  for (const s of [1, 3, 12, 40, 80]) {
    let sum = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) sum += (spreading(Math.cos(-Math.PI + (TAU * (i + 0.5)) / N), s) * TAU) / N;
    assert.ok(Math.abs(sum - 1) < 1e-3, `s=${s}: ${sum}`);
  }
});

test("cascade bands are contiguous, disjoint and fit the CPU band", () => {
  const bands = cascadeBands();
  assert.equal(bands.length, CASCADE_LENGTHS.length);
  assert.equal(bands[0].kMin, 0);
  assert.equal(bands.at(-1).kMax, Infinity);
  for (let i = 1; i < bands.length; i++) assert.equal(bands[i].kMin, bands[i - 1].kMax);
  for (const b of bands.slice(0, -1)) assert.ok(b.kMax * b.L / TAU <= BAND_INDEX + 1e-9);
});

test("full-resolution cascades conserve total sea variance", () => {
  for (const sea of [MODERATE, STORM]) {
    const spec = seaSpectrum(sea);
    let variance = 0;
    for (const band of cascadeBands()) variance += buildCascade({ band, n: 256, spec, seed: 3 }).variance;
    const hs = 4 * Math.sqrt(variance);
    assert.ok(Math.abs(hs - spec.hs) / spec.hs < 0.02, `Hs ${hs} vs ${spec.hs}`);
  }
});

test("CPU and GPU grid sizes produce identical low-band modes", () => {
  const spec = seaSpectrum(MODERATE), band = cascadeBands()[1];
  const small = buildCascade({ band, n: 64, maxIndex: BAND_INDEX, spec, seed: 9 });
  const big = buildCascade({ band, n: 256, spec, seed: 9 });
  const lookup = new Map();
  for (let i = 0; i < big.index.length; i++) lookup.set(`${big.kx[i]},${big.kz[i]}`, i);
  assert.equal(small.index.length, big.index.length, "middle cascades lie entirely in the CPU band");
  for (let i = 0; i < small.index.length; i++) {
    const j = lookup.get(`${small.kx[i]},${small.kz[i]}`);
    assert.ok(j !== undefined);
    assert.equal(small.h0r[i], big.h0r[j]);
    assert.equal(small.h0i[i], big.h0i[j]);
  }
});

test("CPU field omits less than 3% of the sea's variance", () => {
  for (const sea of [MODERATE, STORM]) {
    const field = createOceanField({ seed: 5 });
    const spec = field.setSea(sea);
    assert.ok(field.hs / spec.hs > 0.985, `${field.hs} / ${spec.hs}`);
  }
});

test("CPU field heights match exact mode summation", () => {
  for (const sea of [MODERATE, STORM]) {
    const field = createOceanField({ seed: 7 });
    field.setSea(sea); field.setChop(0); field.update(83.25);
    const r = rng(11), out = {};
    let sumSq = 0, maxErr = 0;
    for (let p = 0; p < 150; p++) {
      const x = (r() - 0.5) * 900, z = (r() - 0.5) * 900;
      field.sample(x, z, out, 0);
      const e = Math.abs(out.h - directSum(field, x, z, 83.25).h);
      sumSq += e * e; maxErr = Math.max(maxErr, e);
    }
    const rms = Math.sqrt(sumSq / 150);
    assert.ok(rms < 0.004 * field.hs, `rms ${rms} for Hs ${field.hs}`);
    assert.ok(maxErr < 0.012 * field.hs, `max ${maxErr} for Hs ${field.hs}`);
  }
});

test("vertical velocity matches the time derivative of height", () => {
  const field = createOceanField({ seed: 2 });
  field.setSea(MODERATE); field.setChop(0);
  const out = {}, dt = 1e-3, r = rng(4);
  for (let p = 0; p < 40; p++) {
    const x = r() * 500, z = r() * 500;
    field.update(50 + dt); const hp = field.sample(x, z, out, 0).h;
    field.update(50 - dt); const hm = field.sample(x, z, out, 0).h;
    field.update(50); field.sample(x, z, out, 0);
    assert.ok(Math.abs(out.vy - (hp - hm) / (2 * dt)) < 0.01 + 0.01 * Math.abs(out.vy));
    assert.ok(Math.abs(out.vy - directSum(field, x, z, 50).vy) < 0.03);
  }
});

test("surface normals agree with exact slopes", () => {
  const field = createOceanField({ seed: 6 });
  field.setSea(MODERATE); field.setChop(0); field.update(20);
  const out = {}, e = 0.01, r = rng(8);
  let sumSq = 0, maxErr = 0;
  for (let p = 0; p < 30; p++) {
    const x = r() * 400, z = r() * 400;
    const dhx = (directSum(field, x + e, z, 20).h - directSum(field, x - e, z, 20).h) / (2 * e);
    const dhz = (directSum(field, x, z + e, 20).h - directSum(field, x, z - e, 20).h) / (2 * e);
    field.sample(x, z, out, 0);
    const ex = -out.nx / out.ny - dhx, ez = -out.nz / out.ny - dhz;
    sumSq += ex * ex + ez * ez; maxErr = Math.max(maxErr, Math.abs(ex), Math.abs(ez));
  }
  // Interpolation of the shortest CPU waves (4 grid samples per wavelength) limits slope accuracy.
  assert.ok(Math.sqrt(sumSq / 60) < 0.005, `slope rms ${Math.sqrt(sumSq / 60)}`);
  assert.ok(maxErr < 0.015, `slope max ${maxErr}`);
});

test("choppy displacement sharpens crests and inverts to the queried point", () => {
  const field = createOceanField({ seed: 1 });
  field.setSea({ u10: 0, swellHs: 3, swellTp: 10, swellDir: 0, swellSpread: 80 });
  field.setChop(1); field.update(10);
  const out = {}, r = rng(3);
  let corr = 0, maxResidual = 0;
  for (let p = 0; p < 400; p++) {
    const x = r() * 600, z = r() * 600;
    field.sample(x, z, out, 6);
    corr += out.h * out.compression;
  }
  assert.ok(corr > 0, "compression is concentrated at crests");
  // Inversion residual via displacement fields.
  for (let p = 0; p < 50; p++) {
    const x = r() * 600, z = r() * 600;
    field.sample(x, z, out, 8);
    let dx = 0, dz = 0;
    for (const c of field.cascades) {
      const m = c.modes;
      for (let i = 0; i < m.index.length; i++) {
        const j = m.neg[i], w = m.omega[i], c0 = Math.cos(w * 10), s0 = Math.sin(w * 10);
        const hr = m.h0r[i] * c0 + m.h0i[i] * s0 + m.h0r[j] * c0 + m.h0i[j] * s0;
        const hi = m.h0i[i] * c0 - m.h0r[i] * s0 + m.h0r[j] * s0 - m.h0i[j] * c0;
        const k = Math.hypot(m.kx[i], m.kz[i]), ph = m.kx[i] * (out.x0 + c.offX) + m.kz[i] * (out.z0 + c.offZ);
        // D = Re(i k/|k| h~ e^{ik.x}) = -(k/|k|)(hr sin + hi cos)
        const s = -(hr * Math.sin(ph) + hi * Math.cos(ph));
        dx += (m.kx[i] / k) * s; dz += (m.kz[i] / k) * s;
      }
    }
    maxResidual = Math.max(maxResidual, Math.hypot(out.x0 + dx - x, out.z0 + dz - z));
  }
  assert.ok(maxResidual < 0.05, `inversion residual ${maxResidual}`);
});

test("floating-origin rebase leaves the surface unchanged", () => {
  const field = createOceanField({ seed: 4 });
  field.setSea(MODERATE); field.update(12);
  const before = field.sample(437.5, -218.25, {}, 3);
  field.rebase(400, -200);
  const after = field.sample(37.5, -18.25, {}, 3);
  assert.ok(Math.abs(before.h - after.h) < 1e-4);
  assert.ok(Math.abs(before.vx - after.vx) < 1e-4 && Math.abs(before.vz - after.vz) < 1e-4);
});

test("small sea-state changes produce small surface changes (no popping)", () => {
  const a = createOceanField({ seed: 8 }), b = createOceanField({ seed: 8 });
  a.setSea(MODERATE); b.setSea({ ...MODERATE, u10: MODERATE.u10 * 1.01 });
  a.update(30); b.update(30);
  const r = rng(5);
  let maxDiff = 0;
  for (let p = 0; p < 200; p++) {
    const x = r() * 800, z = r() * 800;
    maxDiff = Math.max(maxDiff, Math.abs(a.sample(x, z, {}, 3).h - b.sample(x, z, {}, 3).h));
  }
  assert.ok(maxDiff < 0.04 * a.hs, `max change ${maxDiff}`);
});

test("sampled surface statistics match the field's Hs", () => {
  const field = createOceanField({ seed: 12 });
  field.setSea(STORM); field.setChop(0); field.update(40);
  const r = rng(9);
  let s = 0, s2 = 0;
  const N = 6000;
  for (let p = 0; p < N; p++) { const h = field.sample(r() * 3000, r() * 3000, {}, 0).h; s += h; s2 += h * h; }
  const hs = 4 * Math.sqrt(s2 / N - (s / N) ** 2);
  assert.ok(Math.abs(hs - field.hs) / field.hs < 0.12, `${hs} vs ${field.hs}`);
});

test("CPU field update is fast enough for per-frame physics", () => {
  const field = createOceanField({ seed: 1 });
  field.setSea(STORM);
  field.update(0);
  const t0 = performance.now();
  for (let i = 0; i < 30; i++) field.update(i / 60);
  const ms = (performance.now() - t0) / 30;
  assert.ok(ms < 25, `update ${ms.toFixed(2)} ms`); // ~2 ms on an idle desktop; loose bound for shared CI runners
});

test("Beaufort scale readout", () => {
  assert.equal(beaufort(0.2).force, 0);
  assert.equal(beaufort(9.9).name, "Fresh breeze");
  assert.equal(beaufort(25).force, 10);
  assert.equal(beaufort(40).force, 12);
});
