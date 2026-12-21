import test from "node:test";
import assert from "node:assert/strict";
import { monahanCoverage, inverseNormalCdf, foamCascadeParams, texelRemapped, wrapSigned } from "../src/foamMath.js";
import { buildSeaSet } from "../src/oceanSpectrum.js";
import { stockhamInverse } from "../src/stockham.js";

test("whitecap coverage follows Monahan's power law", () => {
  assert.equal(monahanCoverage(2), 0);
  assert.ok(Math.abs(monahanCoverage(10) - 3.84e-6 * Math.pow(10, 3.41)) < 1e-12);
  let prev = 0;
  for (let u = 4; u <= 30; u += 2) { const w = monahanCoverage(u); assert.ok(w >= prev); prev = w; }
  assert.ok(monahanCoverage(60) <= 0.35);
});

test("inverse normal CDF matches reference quantiles", () => {
  for (const [p, z] of [[0.5, 0], [0.975, 1.959964], [0.999, 3.090232], [0.01, -2.326348]]) {
    assert.ok(Math.abs(inverseNormalCdf(p) - z) < 1e-5, `p=${p}`);
  }
});

test("cascade breaking fractions add up to the active whitecap share", () => {
  const set = buildSeaSet({ sea: { u10: 18, fetchKm: 300, windDir: 0.5, swellHs: 2, swellTp: 12, swellDir: 1 }, seed: 7, gpuSize: 64 });
  const params = foamCascadeParams({ cascades: set.gpu, chop: 1, u10: 18, activeShare: 0.35 });
  const sum = params.reduce((s, p) => s + p.fraction, 0);
  assert.ok(Math.abs(sum - monahanCoverage(18) * 0.35) < 1e-12);
  for (const p of params) assert.ok(p.sigma > 0 && p.threshold > 0);
  const calm = foamCascadeParams({ cascades: set.gpu, chop: 1, u10: 2 });
  for (const p of calm) assert.ok(p.threshold >= 1e6, "no whitecaps in light air");
});

function compressionGrid(g, L, n, chop, t) {
  const re = new Float64Array(n * n), im = new Float64Array(n * n), re2 = new Float64Array(n * n), im2 = new Float64Array(n * n);
  for (let gz = 0; gz < n; gz++) for (let gx = 0; gx < n; gx++) {
    const i = gz * n + gx, mx = gx < n / 2 ? gx : gx - n, mz = gz < n / 2 ? gz : gz - n;
    const kx = (mx * 2 * Math.PI) / L, kz = (mz * 2 * Math.PI) / L, k = Math.hypot(kx, kz);
    if (!k) continue;
    const w = g.omega[i], c = Math.cos(w * t), s = Math.sin(w * t), h = g.h0;
    const hr = h[i * 4] * c + h[i * 4 + 1] * s + h[i * 4 + 2] * c + h[i * 4 + 3] * s;
    const hi = h[i * 4 + 1] * c - h[i * 4] * s + h[i * 4 + 2] * s - h[i * 4 + 3] * c;
    const fxx = (-kx * kx) / k, fzz = (-kz * kz) / k, fxz = (-kx * kz) / k;
    re[i] = fxx * hr - fzz * hi; im[i] = fxx * hi + fzz * hr; re2[i] = fxz * hr; im2[i] = fxz * hi;
  }
  const ifft2 = (a, b) => {
    for (let z = 0; z < n; z++) { const o = stockhamInverse(a.slice(z * n, z * n + n), b.slice(z * n, z * n + n)); a.set(o.re, z * n); b.set(o.im, z * n); }
    for (let x = 0; x < n; x++) {
      const ca = new Float64Array(n), cb = new Float64Array(n);
      for (let z = 0; z < n; z++) { ca[z] = a[z * n + x]; cb[z] = b[z * n + x]; }
      const o = stockhamInverse(ca, cb);
      for (let z = 0; z < n; z++) { a[z * n + x] = o.re[z]; b[z * n + x] = o.im[z]; }
    }
  };
  ifft2(re, im); ifft2(re2, im2);
  const out = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) out[i] = 1 - ((1 + chop * re[i]) * (1 + chop * im[i]) - chop * chop * re2[i] * re2[i]);
  return out;
}

test("breaking thresholds produce close to the targeted fraction on a real sea", () => {
  const n = 64, u10 = 22, chop = 1;
  const set = buildSeaSet({ sea: { u10, fetchKm: 500, windDir: 0.5, swellHs: 2, swellTp: 13, swellDir: 1 }, seed: 11, gpuSize: n });
  const params = foamCascadeParams({ cascades: set.gpu, chop, u10, activeShare: 0.35 });
  for (const ci of [1, 2]) {
    let hits = 0, samples = 0;
    for (const t of [3, 17, 41, 77]) {
      const c = compressionGrid(set.gpu[ci], set.lengths[ci], n, chop, t);
      for (const v of c) { samples++; if (v > params[ci].threshold) hits++; }
    }
    const measured = hits / samples, target = params[ci].fraction;
    assert.ok(measured > target / 3 && measured < target * 3, `cascade ${ci}: measured ${measured} vs target ${target}`);
  }
});

test("interaction window clears only texels that wrap to new ground", () => {
  const E = 128;
  for (let t = 0; t < E; t += 0.5) assert.equal(texelRemapped(t, 1000.25, 0, E), false, "stationary window keeps all texels");
  let cleared = 0;
  for (let t = 0.25; t < E; t += 0.5) if (texelRemapped(t, 1003.25, 3, E)) cleared++;
  assert.equal(cleared, 6, "a 3 m move clears a 3 m strip (6 half-metre texels)");
  assert.ok(Math.abs(wrapSigned(130, E) - 2) < 1e-12 && Math.abs(wrapSigned(-70, E) - 58) < 1e-12);
});
