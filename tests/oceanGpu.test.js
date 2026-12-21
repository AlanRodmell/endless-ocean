import test from "node:test";
import assert from "node:assert/strict";
import { stockhamInverse } from "../src/stockham.js";
import { buildSeaSet, quantizeOmega, REPEAT_PERIOD, TAU, G, BAND_INDEX } from "../src/oceanSpectrum.js";
import { createOceanField } from "../src/oceanField.js";

const SEA = { u10: 9.9, fetchKm: 150, windDir: 0.5, swellHs: 1.5, swellTp: 11, swellDir: 1 };

test("GPU Stockham passes compute the unnormalised inverse DFT", () => {
  const n = 64, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { re[i] = Math.sin(i * 1.7) + 0.3; im[i] = Math.cos(i * 0.9); }
  const out = stockhamInverse(re, im);
  for (let x = 0; x < n; x++) {
    let r = 0, q = 0;
    for (let m = 0; m < n; m++) {
      const a = (TAU * m * x) / n;
      r += re[m] * Math.cos(a) - im[m] * Math.sin(a);
      q += re[m] * Math.sin(a) + im[m] * Math.cos(a);
    }
    assert.ok(Math.abs(out.re[x] - r) < 1e-9 && Math.abs(out.im[x] - q) < 1e-9);
  }
});

test("GPU spectrum textures contain exactly the CPU physics modes", () => {
  const set = buildSeaSet({ sea: SEA, seed: 7, gpuSize: 128 });
  set.cpu.forEach((c, ci) => {
    const g = set.gpu[ci], n = g.n;
    for (let i = 0; i < c.index.length; i++) {
      const mx = Math.round(c.kx[i] * c.L / TAU), mz = Math.round(c.kz[i] * c.L / TAU);
      const t = ((mz + n) % n) * n + ((mx + n) % n);
      assert.ok(Math.fround(c.h0r[i]) === g.h0[t * 4], `cascade ${ci} re`);
      assert.ok(Math.fround(c.h0i[i]) === g.h0[t * 4 + 1], `cascade ${ci} im`);
      assert.ok(Math.fround(c.omega[i]) === g.omega[t], `cascade ${ci} omega`);
      const neg = ((n - ((mz + n) % n)) % n) * n + ((n - ((mx + n) % n)) % n);
      assert.ok(g.h0[t * 4 + 2] === g.h0[neg * 4], "h0(-k) packed alongside h0(k)");
    }
  });
});

test("dispersion is quantised to the repeat period", () => {
  const w0 = TAU / REPEAT_PERIOD;
  for (const k of [0.004, 0.1, 1, 30]) {
    const w = quantizeOmega(Math.sqrt(G * k), REPEAT_PERIOD);
    assert.ok(Math.abs(w / w0 - Math.round(w / w0)) < 1e-9);
    assert.ok(Math.abs(w - Math.sqrt(G * k)) <= w0 / 2 + 1e-12);
  }
  const field = createOceanField({ seed: 3 });
  field.setSea(SEA); field.setChop(0);
  field.update(17.5); const a = field.sample(12, 34, {}, 0).h;
  field.update(17.5 + REPEAT_PERIOD); const b = field.sample(12, 34, {}, 0).h;
  assert.ok(Math.abs(a - b) < 1e-9, "surface repeats exactly after the period");
});

test("sea states share mode geometry and blend continuously", () => {
  const a = buildSeaSet({ sea: SEA, seed: 7, gpu: false });
  const b = buildSeaSet({ sea: { ...SEA, u10: 18, swellTp: 13, windDir: 1.4 }, seed: 7, gpu: false });
  a.cpu.forEach((c, i) => assert.deepEqual(Array.from(c.index), Array.from(b.cpu[i].index)));
  const field = createOceanField({ seed: 7 });
  field.setModes(a.cpu, a.spec); field.setChop(0);
  field.blendTo(b.cpu, b.spec);
  let prev = null, maxStep = 0;
  for (let s = 0; s <= 20; s++) {
    field.setBlend(s / 20); field.update(40);
    const h = field.sample(5, 7, {}, 0).h;
    if (prev !== null) maxStep = Math.max(maxStep, Math.abs(h - prev));
    prev = h;
  }
  const target = createOceanField({ seed: 7 });
  target.setModes(b.cpu, b.spec); target.setChop(0); target.update(40);
  assert.ok(Math.abs(prev - target.sample(5, 7, {}, 0).h) < 1e-9, "blend ends exactly on the new sea");
  assert.ok(maxStep < 0.35, `largest blend step ${maxStep}`);
  assert.equal(field.blend, 0, "blend commits at 1");
});

test("CPU band never exceeds the shared band index", () => {
  const set = buildSeaSet({ sea: SEA, seed: 1, gpu: false });
  for (const c of set.cpu) for (let i = 0; i < c.index.length; i++) {
    assert.ok(Math.abs(Math.round(c.kx[i] * c.L / TAU)) <= BAND_INDEX);
    assert.ok(Math.abs(Math.round(c.kz[i] * c.L / TAU)) <= BAND_INDEX);
  }
});
