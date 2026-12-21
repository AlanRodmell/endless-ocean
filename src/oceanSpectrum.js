// Physical directional ocean spectrum, shared by the CPU physics field and
// the GPU FFT cascades so both evaluate exactly the same waves.
//
//   Wind sea: fetch-limited JONSWAP (Hasselmann et al. 1973), capped at the
//             fully developed Pierson-Moskowitz limit.
//   Swell:    JONSWAP shape scaled to a requested Hs and peak period.
//   Spreading: Mitsuyasu/Hasselmann cos-2s with frequency-dependent s
//             (as used by Horvath 2015 for graphics).
//   Cascades: disjoint wavenumber bands; every cascade except the finest
//             fits inside its central |m| <= BAND_INDEX modes, so a small
//             CPU FFT reproduces it exactly.

export const G = 9.81;
export const TAU = Math.PI * 2;

// Non-commensurate domain sizes (metres) with a ratio of ~4 to hide tiling.
export const CASCADE_LENGTHS = Object.freeze([1531, 383, 97, 23]);
export const BAND_INDEX = 16;
const FULLY_DEVELOPED_FETCH = 2.2e4; // dimensionless gF/U^2

// ---- Wind sea -------------------------------------------------------------
// Growth laws (JONSWAP, Hasselmann et al. 1973):
//   Hs = 0.0016 sqrt(x) U^2/g,  omega_p = 22 x^(-1/3) g/U,  x = gF/U^2,
// capped at the Pierson-Moskowitz fully developed sea (Hs = 0.21 U^2/g,
// omega_p = 0.877 g/U). The JONSWAP shape (gamma 3.3) is scaled so its
// variance reproduces the growth-law Hs exactly.
export function windSeaParams(u10, fetchM) {
  const U = Math.max(0, u10);
  if (U < 0.25) return { u10: U, alpha: 0, omegaP: 1, gamma: 3.3, hs: 0, tp: TAU, peakWavelength: G * TAU, xTilde: 0 };
  const xTilde = Math.min(FULLY_DEVELOPED_FETCH, Math.max(10, (G * Math.max(1, fetchM)) / (U * U)));
  const hs = Math.min(0.0016 * Math.sqrt(xTilde), 0.21) * (U * U) / G;
  const omegaP = Math.max(22 * Math.pow(xTilde, -1 / 3), 0.877) * (G / U);
  const gamma = 3.3;
  const alpha = (hs / 4) ** 2 / moment0({ alpha: 1, omegaP, gamma });
  const tp = TAU / omegaP;
  return { u10: U, alpha, omegaP, gamma, xTilde, hs, tp, peakWavelength: (G * tp * tp) / TAU };
}

// ---- Swell ----------------------------------------------------------------
export function swellParams(hs, tp, gamma = 5) {
  const H = Math.max(0, hs);
  const omegaP = TAU / Math.max(2, tp);
  const unit = moment0({ alpha: 1, omegaP, gamma });
  const alpha = H > 0 ? (H / 4) ** 2 / unit : 0;
  return { alpha, omegaP, gamma, hs: H, tp: TAU / omegaP, peakWavelength: (G * TAU) / (omegaP * omegaP) };
}

// JONSWAP spectral density S(omega) in m^2 s.
export function jonswap(omega, { alpha, omegaP, gamma }) {
  if (omega <= 0 || alpha <= 0) return 0;
  const r = omegaP / omega;
  const sigma = omega <= omegaP ? 0.07 : 0.09;
  const d = (omega - omegaP) / (sigma * omegaP);
  return ((alpha * G * G) / omega ** 5) * Math.exp(-1.25 * r ** 4) * Math.pow(gamma, Math.exp(-0.5 * d * d));
}

// Zeroth moment (variance, m^2): log-spaced trapezoid plus analytic omega^-5 tail.
export function moment0(params, steps = 600) {
  if (params.alpha <= 0) return 0;
  const lo = 0.45 * params.omegaP, hi = 25 * params.omegaP;
  const ratio = Math.log(hi / lo);
  let sum = 0, prevW = lo, prevS = jonswap(lo, params);
  for (let i = 1; i <= steps; i++) {
    const w = lo * Math.exp((ratio * i) / steps), s = jonswap(w, params);
    sum += 0.5 * (s + prevS) * (w - prevW);
    prevW = w; prevS = s;
  }
  return sum + (params.alpha * G * G) / (4 * hi ** 4);
}

// ---- Directional spreading -----------------------------------------------
export function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(TAU) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

// Normalisation so that the integral of Q(s)|cos(theta/2)|^(2s) over 2*pi is 1.
export function cos2sNorm(s) {
  return Math.exp((2 * s - 1) * Math.LN2 + 2 * lgamma(s + 1) - lgamma(2 * s + 1)) / Math.PI;
}

// cosTheta: cosine of the angle between wave travel and the mean direction.
export function spreading(cosTheta, s) {
  const half = Math.max(0, (1 + cosTheta) * 0.5); // cos^2(theta/2)
  return cos2sNorm(s) * Math.pow(half, s);
}

export function windSpreadingExponent(omega, omegaP, u10) {
  const sp = 11.5 * Math.pow(Math.max(0.05, (omegaP * Math.max(0.5, u10)) / G), -2.5);
  const r = omega / omegaP;
  const s = r <= 1 ? sp * r ** 5 : sp * Math.pow(r, -2.5);
  return Math.min(80, Math.max(1, s));
}

// ---- Sea state -------------------------------------------------------------
// sea: { u10 (m/s), fetchKm, windDir (rad), swellHs (m), swellTp (s), swellDir (rad), swellSpread }
export function seaSpectrum(sea) {
  const wind = windSeaParams(sea.u10 ?? 0, (sea.fetchKm ?? 100) * 1000);
  const swell = swellParams(sea.swellHs ?? 0, sea.swellTp ?? 10);
  const wd = sea.windDir ?? 0, sd = sea.swellDir ?? wd;
  return {
    wind, swell,
    windCos: Math.cos(wd), windSin: Math.sin(wd),
    swellCos: Math.cos(sd), swellSin: Math.sin(sd),
    swellSpread: sea.swellSpread ?? 40,
    hs: Math.hypot(wind.hs, swell.hs),
  };
}

// Directional variance density in wavenumber space, S(kx, kz) in m^4.
export function spectrumDensity(spec, kx, kz) {
  const k = Math.hypot(kx, kz);
  if (k <= 0) return 0;
  const omega = Math.sqrt(G * k);
  const jac = (0.5 * Math.sqrt(G / k)) / k; // d(omega)/dk divided by k (polar to Cartesian)
  let s = 0;
  if (spec.wind.alpha > 0) {
    const sw = jonswap(omega, spec.wind);
    if (sw > 0) {
      const cosT = (kx * spec.windCos + kz * spec.windSin) / k;
      s += sw * spreading(cosT, windSpreadingExponent(omega, spec.wind.omegaP, spec.wind.u10));
    }
  }
  if (spec.swell.alpha > 0) {
    const ss = jonswap(omega, spec.swell);
    if (ss > 0) s += ss * spreading((kx * spec.swellCos + kz * spec.swellSin) / k, spec.swellSpread);
  }
  return s * jac;
}

// ---- Cascades --------------------------------------------------------------
export function cascadeBands(lengths = CASCADE_LENGTHS, bandIndex = BAND_INDEX) {
  return lengths.map((L, i) => ({
    index: i,
    L,
    kMin: i === 0 ? 0 : (TAU * bandIndex) / lengths[i - 1],
    kMax: i === lengths.length - 1 ? Infinity : (TAU * bandIndex) / L,
  }));
}

// Integer hash -> two uniforms per (seed, cascade, mx, mz); identical for any grid size.
function hash32(a, b, c, d) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (b + 0x7f4a7c15) ^ (h >>> 15), 0xc2b2ae35);
  h = Math.imul(h ^ (c * 0x27d4eb2f) ^ (h >>> 13), 0x165667b1);
  h = Math.imul(h ^ (d * 0x61c88647) ^ (h >>> 16), 0x85ebca6b);
  h ^= h >>> 15;
  return h >>> 0;
}
export function modeRandom(seed, cascade, mx, mz) {
  const u1 = (hash32(seed, cascade, mx, mz) + 0.5) / 4294967296;
  const u2 = (hash32(seed ^ 0x5bd1e995, cascade + 101, mz, mx) + 0.5) / 4294967296;
  return [u1, u2];
}

// Builds starting amplitudes h0 for one cascade.
//   n: grid size (power of two); maxIndex: only |mx|,|mz| <= maxIndex are filled.
//   amplitudes: "exact" (deterministic variance, random phase) or "rayleigh".
//   keepZero: keep in-band modes with zero energy so mode lists depend only on
//             band geometry (lets successive sea states be blended mode by mode).
//   repeatPeriod: quantise omega to multiples of 2*pi/T so time can wrap at T
//             without discontinuity (keeps GPU float32 phases precise).
// Returns sparse mode arrays plus total variance of the included modes.
export function buildCascade({ band, n, maxIndex = n / 2 - 1, spec, seed = 1, amplitudes = "exact", supersample = 4, keepZero = false, repeatPeriod = 0 }) {
  const { L, kMin, kMax } = band;
  const dk = TAU / L;
  const lim = Math.min(maxIndex, n / 2 - 1);
  const ssLimit = BAND_INDEX + 1;
  const idx = [], kxs = [], kzs = [], h0r = [], h0i = [], om = [];
  let variance = 0, slopeVariance = 0, firstMoment = 0;
  for (let mz = -lim; mz <= lim; mz++) {
    for (let mx = -lim; mx <= lim; mx++) {
      if (mx === 0 && mz === 0) continue;
      const kc = Math.hypot(mx * dk, mz * dk);
      if (keepZero && !cellTouchesBand(mx, mz, dk, kMin, kMax)) continue;
      let v = 0;
      if (Math.max(Math.abs(mx), Math.abs(mz)) <= ssLimit) {
        // Cell-integrated variance: keeps narrow spectral peaks and band edges energy-exact.
        const q = supersample, w = (dk * dk) / (q * q);
        for (let sz = 0; sz < q; sz++) for (let sx = 0; sx < q; sx++) {
          const kx = (mx + (sx + 0.5) / q - 0.5) * dk, kz = (mz + (sz + 0.5) / q - 0.5) * dk;
          const k = Math.hypot(kx, kz);
          if (k >= kMin && k < kMax) v += spectrumDensity(spec, kx, kz) * w;
        }
      } else {
        const kx = mx * dk, kz = mz * dk, k = Math.hypot(kx, kz);
        if (k >= kMin && k < kMax) v = spectrumDensity(spec, kx, kz) * dk * dk;
      }
      if (!(v > 0) && !keepZero) continue;
      if (!(v > 0)) v = 0;
      const [u1, u2] = modeRandom(seed, band.index, mx, mz);
      let re, im;
      if (amplitudes === "rayleigh") {
        const r = Math.sqrt(-2 * Math.log(u1)) * Math.sqrt(v / 4);
        re = r * Math.cos(TAU * u2); im = r * Math.sin(TAU * u2);
      } else {
        const a = Math.sqrt(v / 2);
        re = a * Math.cos(TAU * u2); im = a * Math.sin(TAU * u2);
      }
      idx.push(((mz + n) % n) * n + ((mx + n) % n));
      kxs.push(mx * dk); kzs.push(mz * dk);
      h0r.push(re); h0i.push(im);
      om.push(quantizeOmega(Math.sqrt(G * kc), repeatPeriod));
      variance += v;
      slopeVariance += v * kc * kc;
      firstMoment += v * kc;
    }
  }
  return {
    band, n, L,
    index: Int32Array.from(idx),
    kx: Float64Array.from(kxs), kz: Float64Array.from(kzs),
    h0r: Float64Array.from(h0r), h0i: Float64Array.from(h0i),
    omega: Float64Array.from(om),
    variance, slopeVariance, firstMoment,
  };
}

export function quantizeOmega(omega, repeatPeriod) {
  if (!(repeatPeriod > 0)) return omega;
  const w0 = TAU / repeatPeriod;
  return Math.max(1, Math.round(omega / w0)) * w0;
}

// True when any part of grid cell (mx, mz) can fall inside [kMin, kMax).
function cellTouchesBand(mx, mz, dk, kMin, kMax) {
  const nearX = Math.max(0, Math.abs(mx) - 0.5), nearZ = Math.max(0, Math.abs(mz) - 0.5);
  const kNear = Math.hypot(nearX, nearZ) * dk, kFar = Math.hypot(Math.abs(mx) + 0.5, Math.abs(mz) + 0.5) * dk;
  return kFar >= kMin && kNear < kMax;
}

// Default time-repeat period (s) shared by CPU and GPU.
export const REPEAT_PERIOD = 1000;

// One complete sea state for both consumers.
//   cpu: per-cascade sparse modes (|m| <= bandIndex, keepZero) for oceanField
//   gpu: per-cascade dense RGBA texture data (h0(k).re, h0(k).im, h0(-k).re, h0(-k).im)
//        and omega, on a gpuSize^2 grid in FFT storage order.
export function buildSeaSet({ sea, lengths = CASCADE_LENGTHS, bandIndex = BAND_INDEX, gpuSize = 256, seed = 1, repeatPeriod = REPEAT_PERIOD, amplitudes = "exact", gpu = true }) {
  const spec = seaSpectrum(sea);
  const bands = cascadeBands(lengths, bandIndex);
  const cpu = bands.map((band) => buildCascade({ band, n: 64, maxIndex: bandIndex, spec, seed, amplitudes, keepZero: true, repeatPeriod }));
  const gpuData = !gpu ? null : bands.map((band) => {
    const n = gpuSize, m = buildCascade({ band, n, spec, seed, amplitudes, repeatPeriod });
    const h0 = new Float32Array(n * n * 4), omega = new Float32Array(n * n), dk = TAU / band.L;
    for (let i = 0; i < m.index.length; i++) { const g = m.index[i]; h0[g * 4] = m.h0r[i]; h0[g * 4 + 1] = m.h0i[i]; }
    for (let g = 0; g < n * n; g++) {
      const gx = g % n, gz = (g - gx) / n, neg = ((n - gz) % n) * n + ((n - gx) % n);
      h0[g * 4 + 2] = h0[neg * 4]; h0[g * 4 + 3] = h0[neg * 4 + 1];
      const mx = gx < n / 2 ? gx : gx - n, mz = gz < n / 2 ? gz : gz - n;
      omega[g] = g === 0 ? 0 : quantizeOmega(Math.sqrt(G * Math.hypot(mx * dk, mz * dk)), repeatPeriod);
    }
    return { n, h0, omega, variance: m.variance, slopeVariance: m.slopeVariance, firstMoment: m.firstMoment };
  });
  return { spec, cpu, gpu: gpuData, lengths: [...lengths], bandIndex, seed, repeatPeriod };
}

// Omnidirectional slope variance of waves with wavenumber in [k, kMax], sampled
// on 16 log-spaced k, plus the capillary residual up to the Cox-Munk total
// mean-square slope (0.003 + 0.00512 U10) for waves beyond the finest cascade.
export function slopeVarianceTable(spec, lengths = CASCADE_LENGTHS, size = 256) {
  const k0 = TAU / lengths[0], kMax = (Math.PI * size) / lengths[lengths.length - 1];
  const stepsPerLn = 15 / Math.log(kMax / k0);
  const density = (k) => {
    const w = Math.sqrt(G * k);
    return k * k * (jonswap(w, spec.wind) + jonswap(w, spec.swell)) * 0.5 * Math.sqrt(G / k);
  };
  const table = new Float32Array(16);
  for (let i = 0; i < 16; i++) {
    const ka = k0 * Math.exp(i / stepsPerLn), n = 240, r = Math.log(kMax / ka);
    let sum = 0, prevK = ka, prevD = density(ka);
    for (let j = 1; j <= n; j++) { const k = ka * Math.exp((r * j) / n), d = density(k); sum += 0.5 * (d + prevD) * (k - prevK); prevK = k; prevD = d; }
    table[i] = i === 15 ? 0 : sum;
  }
  const coxMunk = 0.003 + 0.00512 * (spec.wind.u10 || 0);
  return { table, k0, kMax, stepsPerLn, capVar: Math.max(0.0006, coxMunk - table[0]), total: table[0] };
}

// ---- Readouts --------------------------------------------------------------
const BEAUFORT = [
  [0.5, "Calm"], [1.6, "Light air"], [3.4, "Light breeze"], [5.5, "Gentle breeze"],
  [8.0, "Moderate breeze"], [10.8, "Fresh breeze"], [13.9, "Strong breeze"], [17.2, "Near gale"],
  [20.8, "Gale"], [24.5, "Strong gale"], [28.5, "Storm"], [32.7, "Violent storm"],
];
export function beaufort(u10) {
  for (let i = 0; i < BEAUFORT.length; i++) if (u10 < BEAUFORT[i][0]) return { force: i, name: BEAUFORT[i][1] };
  return { force: 12, name: "Hurricane force" };
}
