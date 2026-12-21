import test from "node:test";
import assert from "node:assert/strict";
import { seaSpectrum, slopeVarianceTable } from "../src/oceanSpectrum.js";

test("simulated slope variance stays below the Cox-Munk total for open-ocean winds", () => {
  for (const u10 of [5, 10, 15, 25]) {
    const s = slopeVarianceTable(seaSpectrum({ u10, fetchKm: 300, swellHs: 1, swellTp: 11 }));
    const coxMunk = 0.003 + 0.00512 * u10;
    assert.ok(s.total > 0 && s.total < coxMunk, `U10 ${u10}: simulated ${s.total} vs Cox-Munk ${coxMunk}`);
    assert.ok(Math.abs(s.total + s.capVar - coxMunk) < 1e-9, "simulated plus capillary residual equals the Cox-Munk total");
  }
});

test("slope variance table decreases with wavenumber and ends at zero", () => {
  const s = slopeVarianceTable(seaSpectrum({ u10: 12, fetchKm: 200, swellHs: 1.5, swellTp: 11 }));
  for (let i = 1; i < 16; i++) assert.ok(s.table[i] <= s.table[i - 1] + 1e-12, `entry ${i}`);
  assert.equal(s.table[15], 0);
  assert.ok(Math.abs(s.k0 * Math.exp(15 / s.stepsPerLn) - s.kMax) / s.kMax < 1e-9, "table spans k0..kMax");
});

test("calm seas still keep a capillary roughness floor", () => {
  const s = slopeVarianceTable(seaSpectrum({ u10: 0, swellHs: 0.5, swellTp: 9 }));
  assert.ok(s.capVar >= 0.0006);
});
