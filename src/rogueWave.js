// Freak (rogue) waves by linear dispersive focusing (NewWave-style).
//
// A rogue event is a group of N directional components drawn from the sea's
// own spectrum whose phases all line up at a focus point and time. Before and
// after focus the group is dispersed; at focus the crests add to a crest of
// height A (a rogue wave by the usual criterion: crest > 1.25 Hs, total
// height > 2 Hs). A smooth space-time window, travelling at the group
// velocity, keeps the event local so the rest of the sea is unaffected.
//
// The same evaluation runs on the CPU (physics) and in the ocean shader.

import { G, TAU, jonswap } from "./oceanSpectrum.js?v=0.16.0";

export const ROGUE_COMPONENTS = 16;

// Field layout shared with oceanField.js accumulators.
export const R_H = 0, R_VY = 1, R_DX = 2, R_DZ = 3, R_VX = 4, R_VZ = 5, R_SX = 6, R_SZ = 7, R_DXX = 8, R_DZZ = 9, R_DXZ = 10;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// spec: seaSpectrum(); hs: total significant height (m).
// focus: continuous world coordinates (m). crestFactor: crest / Hs.
export function createRogueEvent({ spec, hs, focusX, focusZ, crestFactor = 1.45, seed = 1, maxSteepness = 0.5 }) {
  const useWind = spec.wind.hs >= spec.swell.hs;
  const params = useWind ? spec.wind : spec.swell;
  const ux = useWind ? spec.windCos : spec.swellCos, uz = useWind ? spec.windSin : spec.swellSin;
  const baseDir = Math.atan2(uz, ux);
  const wp = params.omegaP, kp = (wp * wp) / G, lambdaP = TAU / kp, tp = TAU / wp;
  const r = rng(seed);
  const n = ROGUE_COMPONENTS, comps = new Float64Array(n * 4);
  const lo = 0.75 * wp, hi = 2.2 * wp, ratio = Math.log(hi / lo);
  let sum = 0;
  const weights = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const w = lo * Math.exp((ratio * (j + 0.5)) / n);
    weights[j] = jonswap(w, params) * w * (ratio / n); // S(w) dw on a log grid
    sum += weights[j];
    const spread = ((((j * 0.6180339887) % 1) - 0.5) * 2 + (r() - 0.5) * 0.3) * 0.35;
    const th = baseDir + spread, k = (w * w) / G;
    comps[j * 4] = k * Math.cos(th);
    comps[j * 4 + 1] = k * Math.sin(th);
    comps[j * 4 + 2] = w;
  }
  let crest = Math.max(0, crestFactor * hs), steep = 0;
  for (let j = 0; j < n; j++) {
    const a = sum > 0 ? (crest * weights[j]) / sum : 0;
    comps[j * 4 + 3] = a;
    steep += a * Math.hypot(comps[j * 4], comps[j * 4 + 1]);
  }
  // Physical limit: a focused group breaks before its slope sum exceeds ~0.5.
  if (steep > maxSteepness) {
    const s = maxSteepness / steep;
    for (let j = 0; j < n; j++) comps[j * 4 + 3] *= s;
    crest *= s;
  }
  return {
    comps, crest, focusX, focusZ, ux, uz,
    cg: (0.5 * wp) / kp,
    sigmaAlong: 1.2 * lambdaP, sigmaAcross: 2.5 * lambdaP,
    sigmaTime: 3 * tp,
    period: tp, wavelength: lambdaP,
  };
}

// Adds the event at undisplaced local position (x, z) into acc (layout above).
// fx, fz: focus in the same local coordinates; tau = t - t_focus (s).
export function rogueAccumulate(ev, x, z, fx, fz, tau, acc, dispOnly = false) {
  const ex = x - fx, ez = z - fz;
  const du = ex * ev.ux + ez * ev.uz - ev.cg * tau, dv = -ex * ev.uz + ez * ev.ux;
  const ip = 1 / (ev.sigmaAlong * ev.sigmaAlong), iq = 1 / (ev.sigmaAcross * ev.sigmaAcross), it = 1 / (ev.sigmaTime * ev.sigmaTime);
  const W = Math.exp(-0.5 * (du * du * ip + dv * dv * iq + tau * tau * it));
  if (W < 1e-4) return acc;
  const c = ev.comps;
  let dx = 0, dz = 0, sc = 0, sxs = 0, szs = 0, vys = 0, dxx = 0, dzz = 0, dxz = 0, vx = 0, vz = 0;
  for (let j = 0; j < ROGUE_COMPONENTS; j++) {
    const kx = c[j * 4], kz = c[j * 4 + 1], w = c[j * 4 + 2], a = c[j * 4 + 3];
    const k = Math.hypot(kx, kz), ph = kx * ex + kz * ez - w * tau;
    const cs = Math.cos(ph) * a, sn = Math.sin(ph) * a;
    dx -= (kx / k) * sn; dz -= (kz / k) * sn;
    if (dispOnly) continue;
    sc += cs; sxs -= kx * sn; szs -= kz * sn; vys += w * sn;
    dxx -= ((kx * kx) / k) * cs; dzz -= ((kz * kz) / k) * cs; dxz -= ((kx * kz) / k) * cs;
    vx += (kx / k) * w * cs; vz += (kz / k) * w * cs;
  }
  acc[R_DX] += W * dx; acc[R_DZ] += W * dz;
  if (dispOnly) return acc;
  const Wx = W * (-ip * du * ev.ux + iq * dv * ev.uz), Wz = W * (-ip * du * ev.uz - iq * dv * ev.ux);
  const Wt = W * (ip * du * ev.cg - tau * it);
  acc[R_H] += W * sc;
  acc[R_SX] += W * sxs + Wx * sc; acc[R_SZ] += W * szs + Wz * sc;
  acc[R_VY] += W * vys + Wt * sc;
  acc[R_DXX] += W * dxx; acc[R_DZZ] += W * dzz; acc[R_DXZ] += W * dxz;
  acc[R_VX] += W * vx; acc[R_VZ] += W * vz;
  return acc;
}

// Waiting time to the next event (s): exponential, frequent or rare.
export const ROGUE_MEAN_INTERVAL_FREQUENT = 55;
export const ROGUE_MEAN_INTERVAL_RARE = 1800;
export function nextRogueDelay(random, frequent) {
  const mean = frequent ? ROGUE_MEAN_INTERVAL_FREQUENT : ROGUE_MEAN_INTERVAL_RARE;
  const min = frequent ? 15 : 300;
  return min + -Math.log(1 - random()) * (mean - min);
}
