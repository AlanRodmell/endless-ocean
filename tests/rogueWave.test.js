import test from "node:test";
import assert from "node:assert/strict";
import { createRogueEvent, rogueAccumulate, nextRogueDelay, ROGUE_MEAN_INTERVAL_FREQUENT, ROGUE_MEAN_INTERVAL_RARE, R_H, R_VY, R_SX, R_SZ, R_DX } from "../src/rogueWave.js";
import { seaSpectrum } from "../src/oceanSpectrum.js";
import { createOceanField } from "../src/oceanField.js";

const SEA = { u10: 18, fetchKm: 300, windDir: 0.5, swellHs: 2, swellTp: 12, swellDir: 1 };
const spec = seaSpectrum(SEA);
const sample = (ev, x, z, tau) => rogueAccumulate(ev, x, z, 0, 0, tau, new Float64Array(11));

test("focused group reaches the rogue crest exactly at focus", () => {
  const ev = createRogueEvent({ spec, hs: 4, focusX: 0, focusZ: 0, crestFactor: 1.5, seed: 3, maxSteepness: 5 });
  assert.ok(Math.abs(sample(ev, 0, 0, 0)[R_H] - 6) < 1e-9, "crest = 1.5 Hs");
  assert.ok(ev.crest / 4 >= 1.25, "meets the rogue crest criterion");
});

test("event stays local in space and time", () => {
  const ev = createRogueEvent({ spec, hs: 4, focusX: 0, focusZ: 0, crestFactor: 1.5, seed: 3 });
  const far = 6 * ev.sigmaAcross;
  assert.ok(Math.abs(sample(ev, -ev.uz * far, ev.ux * far, 0)[R_H]) < 1e-3, "far across the crest");
  assert.ok(Math.abs(sample(ev, 0, 0, 5 * ev.sigmaTime)[R_H]) < 1e-3, "long after focus");
  // Before focus the energy is dispersed: no point reaches the focus crest.
  let maxEarly = 0;
  for (let s = -300; s <= 300; s += 3) for (let q = -60; q <= 60; q += 6) {
    maxEarly = Math.max(maxEarly, sample(ev, ev.ux * s - ev.uz * q, ev.uz * s + ev.ux * q, -1.5 * ev.sigmaTime)[R_H]);
  }
  assert.ok(maxEarly < 0.75 * ev.crest, `dispersed before focus (${maxEarly} vs ${ev.crest})`);
});

test("slopes and vertical velocity match numerical derivatives", () => {
  const ev = createRogueEvent({ spec, hs: 4, focusX: 0, focusZ: 0, crestFactor: 1.5, seed: 9 });
  const e = 1e-3;
  for (const [x, z, t] of [[5, -3, -4], [-20, 12, 2], [37, 8, -10]]) {
    const a = sample(ev, x, z, t);
    const dhx = (sample(ev, x + e, z, t)[R_H] - sample(ev, x - e, z, t)[R_H]) / (2 * e);
    const dhz = (sample(ev, x, z + e, t)[R_H] - sample(ev, x, z - e, t)[R_H]) / (2 * e);
    const dht = (sample(ev, x, z, t + e)[R_H] - sample(ev, x, z, t - e)[R_H]) / (2 * e);
    assert.ok(Math.abs(a[R_SX] - dhx) < 1e-5 && Math.abs(a[R_SZ] - dhz) < 1e-5, "slopes");
    assert.ok(Math.abs(a[R_VY] - dht) < 1e-5, "vertical velocity");
  }
});

test("steepness limit caps unphysically steep freak crests", () => {
  const ev = createRogueEvent({ spec, hs: 30, focusX: 0, focusZ: 0, crestFactor: 1.7, seed: 1, maxSteepness: 0.5 });
  let steep = 0;
  for (let j = 0; j < 16; j++) steep += ev.comps[j * 4 + 3] * Math.hypot(ev.comps[j * 4], ev.comps[j * 4 + 1]);
  assert.ok(steep <= 0.5 + 1e-9);
  assert.ok(ev.crest < 1.7 * 30);
});

test("physics field feels the freak wave", () => {
  const field = createOceanField({ seed: 4 });
  field.setSea(SEA); field.setChop(0.8); field.update(30);
  const ev = createRogueEvent({ spec: field.spectrum, hs: field.hs, focusX: 10, focusZ: 20, crestFactor: 1.6, seed: 2 });
  const base = field.sample(10, 20, {}, 3).h;
  field.setExtra((x, z, acc, dispOnly) => rogueAccumulate(ev, x, z, ev.focusX, ev.focusZ, 0, acc, dispOnly));
  const withRogue = field.sample(10, 20, {}, 3);
  assert.ok(withRogue.h - base > 0.7 * ev.crest, `raised by ${withRogue.h - base} (crest ${ev.crest})`);
  assert.ok(withRogue.ny > 0 && withRogue.ny <= 1);
  field.setExtra(null);
  assert.ok(Math.abs(field.sample(10, 20, {}, 3).h - base) < 1e-12);
});

test("freak waves are rare unless frequent mode is on", () => {
  let a = 1;
  const r = () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
  let rare = 0, frequent = 0;
  for (let i = 0; i < 4000; i++) { rare += nextRogueDelay(r, false); frequent += nextRogueDelay(r, true); }
  assert.ok(Math.abs(rare / 4000 - ROGUE_MEAN_INTERVAL_RARE) / ROGUE_MEAN_INTERVAL_RARE < 0.08);
  assert.ok(Math.abs(frequent / 4000 - ROGUE_MEAN_INTERVAL_FREQUENT) / ROGUE_MEAN_INTERVAL_FREQUENT < 0.08);
  void R_DX;
});
