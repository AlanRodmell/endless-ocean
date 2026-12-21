// CPU ocean field for physics. Evaluates the low-band modes of every cascade
// (|mx|,|mz| <= BAND_INDEX) on small periodic grids with packed inverse FFTs.
// Cascades 0..n-2 are reproduced exactly; only waves shorter than about
// L_last / BAND_INDEX (~1.4 m) are omitted. No GPU readback is required.
//
// sample(x, z, out, iterations) matches the legacy ocean.sampleWaveField API:
//   { h, nx, ny, nz, vx, vy, vz, compression }

import { CASCADE_LENGTHS, BAND_INDEX, cascadeBands, buildCascade, seaSpectrum } from "./oceanSpectrum.js";

// Field layout per grid point.
const F_H = 0, F_VY = 1, F_DX = 2, F_DZ = 3, F_VX = 4, F_VZ = 5, F_SX = 6, F_SZ = 7, F_DXX = 8, F_DZZ = 9, F_DXZ = 10;
const STRIDE = 11;

function makeFFT(n) {
  const bits = Math.log2(n);
  if (!Number.isInteger(bits)) throw Error("FFT size must be a power of two");
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  const tr = new Float64Array(n), ti = new Float64Array(n);
  // Unnormalised inverse transform (e^{+i...}) on a strided line.
  function line(re, im, offset, step) {
    for (let i = 0; i < n; i++) { const j = offset + rev[i] * step; tr[i] = re[j]; ti[i] = im[j]; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, tstep = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * tstep], wi = sin[k * tstep];
          const a = start + k, b = a + half;
          const xr = tr[b] * wr - ti[b] * wi, xi = tr[b] * wi + ti[b] * wr;
          tr[b] = tr[a] - xr; ti[b] = ti[a] - xi;
          tr[a] += xr; ti[a] += xi;
        }
      }
    }
    for (let i = 0; i < n; i++) { const j = offset + i * step; re[j] = tr[i]; im[j] = ti[i]; }
  }
  // 2D: only rows with |mz| <= band are non-zero before the first pass.
  return function inverse2(re, im, band) {
    for (let mz = -band; mz <= band; mz++) line(re, im, ((mz + n) % n) * n, 1);
    for (let x = 0; x < n; x++) line(re, im, x, n);
  };
}

function cubicWeights(t, w) {
  const t2 = t * t, t3 = t2 * t;
  w[0] = -0.5 * t3 + t2 - 0.5 * t;
  w[1] = 1.5 * t3 - 2.5 * t2 + 1;
  w[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
  w[3] = 0.5 * t3 - 0.5 * t2;
}

export function createOceanField({ lengths = CASCADE_LENGTHS, n = 64, bandIndex = BAND_INDEX, seed = 1, amplitudes = "exact" } = {}) {
  if (bandIndex >= n / 2) throw Error("bandIndex must be below the grid Nyquist index");
  const inverse2 = makeFFT(n);
  const count = n * n;
  const mask = n - 1;
  const bands = cascadeBands(lengths, bandIndex);
  const cascades = bands.map((band) => ({ band, L: band.L, offX: 0, offZ: 0, modes: null, fields: new Float32Array(count * STRIDE) }));
  const work = Array.from({ length: 12 }, () => new Float64Array(count));
  const wx = new Float64Array(4), wz = new Float64Array(4);
  const acc = new Float64Array(STRIDE);
  let chop = 1, time = 0, spec = null, variance = 0, slopeVariance = 0;

  function setSea(sea) {
    spec = seaSpectrum(sea);
    variance = 0; slopeVariance = 0;
    for (const c of cascades) {
      c.modes = buildCascade({ band: c.band, n, maxIndex: bandIndex, spec, seed, amplitudes });
      variance += c.modes.variance;
      const m = c.modes;
      for (let i = 0; i < m.index.length; i++) slopeVariance += 2 * (m.h0r[i] ** 2 + m.h0i[i] ** 2) * (m.kx[i] ** 2 + m.kz[i] ** 2);
    }
    return spec;
  }

  function update(t) {
    time = t;
    for (const c of cascades) {
      const m = c.modes;
      if (!m) continue;
      for (const w of work) w.fill(0);
      const [r0, i0, r1, i1, r2, i2, r3, i3, r4, i4, r5, i5] = work;
      const N = m.index.length;
      // Locate -k for each mode (band is symmetric, so it is always present).
      if (!m.neg) {
        const lookup = new Map();
        for (let i = 0; i < N; i++) lookup.set(m.index[i], i);
        m.neg = new Int32Array(N);
        for (let i = 0; i < N; i++) {
          const g = m.index[i], gx = g % n, gz = (g - gx) / n;
          m.neg[i] = lookup.get(((n - gz) % n) * n + ((n - gx) % n));
        }
      }
      for (let i = 0; i < N; i++) {
        const j = m.neg[i], g = m.index[i];
        const w = m.omega[i], c0 = Math.cos(w * t), s0 = Math.sin(w * t);
        // P = h0(k) e^{-iwt}, Q = conj(h0(-k)) e^{+iwt}
        const pr = m.h0r[i] * c0 + m.h0i[i] * s0, pi = m.h0i[i] * c0 - m.h0r[i] * s0;
        const qr = m.h0r[j] * c0 + m.h0i[j] * s0, qi = m.h0r[j] * s0 - m.h0i[j] * c0;
        const hr = pr + qr, hi = pi + qi;                 // h~(k,t)
        const tr = w * (pi - qi), ti = w * (qr - pr);     // d/dt h~
        const kx = m.kx[i], kz = m.kz[i], k = Math.hypot(kx, kz);
        const ux = kx / k, uz = kz / k;
        // Pack two Hermitian spectra A + iB -> real fields a, b.
        // i*f*(x+iy) = -f*y + i f*x
        r0[g] = hr - ti; i0[g] = hi + tr;                                   // h, vy
        r1[g] = -ux * hi - uz * hr; i1[g] = ux * hr - uz * hi;              // dx, dz
        r2[g] = -ux * ti - uz * tr; i2[g] = ux * tr - uz * ti;              // vx, vz
        r3[g] = -kx * hi - kz * hr; i3[g] = kx * hr - kz * hi;              // sx, sz
        const fxx = -(kx * kx) / k, fzz = -(kz * kz) / k, fxz = -(kx * kz) / k;
        r4[g] = fxx * hr - fzz * hi; i4[g] = fxx * hi + fzz * hr;           // dxx, dzz
        r5[g] = fxz * hr; i5[g] = fxz * hi;                                 // dxz
      }
      for (let p = 0; p < 6; p++) inverse2(work[2 * p], work[2 * p + 1], bandIndex);
      const f = c.fields;
      for (let g = 0, o = 0; g < count; g++, o += STRIDE) {
        f[o + F_H] = r0[g]; f[o + F_VY] = i0[g];
        f[o + F_DX] = r1[g]; f[o + F_DZ] = i1[g];
        f[o + F_VX] = r2[g]; f[o + F_VZ] = i2[g];
        f[o + F_SX] = r3[g]; f[o + F_SZ] = i3[g];
        f[o + F_DXX] = r4[g]; f[o + F_DZZ] = i4[g];
        f[o + F_DXZ] = r5[g];
      }
    }
  }

  // Periodic Catmull-Rom interpolation of fields [first, first+len) into acc.
  function accumulate(c, x, z, first, len) {
    const scale = n / c.L;
    const u = (x + c.offX) * scale, v = (z + c.offZ) * scale;
    const ix = Math.floor(u), iz = Math.floor(v);
    cubicWeights(u - ix, wx); cubicWeights(v - iz, wz);
    const f = c.fields;
    for (let b = 0; b < 4; b++) {
      const row = ((iz - 1 + b) & mask) * n, wb = wz[b];
      for (let a = 0; a < 4; a++) {
        const o = (row + ((ix - 1 + a) & mask)) * STRIDE + first, w = wb * wx[a];
        for (let q = 0; q < len; q++) acc[first + q] += f[o + q] * w;
      }
    }
  }

  function sample(x, z, out = {}, iterations = 3) {
    let px = x, pz = z;
    for (let it = 0; it < iterations && chop > 0; it++) {
      acc[F_DX] = 0; acc[F_DZ] = 0;
      for (const c of cascades) accumulate(c, px, pz, F_DX, 2);
      px = x - chop * acc[F_DX];
      pz = z - chop * acc[F_DZ];
    }
    acc.fill(0);
    for (const c of cascades) accumulate(c, px, pz, 0, STRIDE);
    const jxx = 1 + chop * acc[F_DXX], jzz = 1 + chop * acc[F_DZZ], jxz = chop * acc[F_DXZ];
    const sx = acc[F_SX], sz = acc[F_SZ];
    // Tangents tx = (jxx, sx, jxz), tz = (jxz, sz, jzz); normal = tz x tx.
    const nx = sz * jxz - jzz * sx, ny = jzz * jxx - jxz * jxz, nz = jxz * sx - sz * jxx;
    const len = Math.hypot(nx, ny, nz) || 1;
    out.h = acc[F_H];
    out.nx = nx / len; out.ny = ny / len; out.nz = nz / len;
    out.vx = chop * acc[F_VX]; out.vy = acc[F_VY]; out.vz = chop * acc[F_VZ];
    out.compression = 1 - (jxx * jzz - jxz * jxz);
    out.x0 = px; out.z0 = pz;
    return out;
  }

  // Floating origin: world coordinates shift by -(dx, dz); keep phase continuous.
  function rebase(dx, dz) {
    for (const c of cascades) {
      c.offX = (((c.offX + dx) % c.L) + c.L) % c.L;
      c.offZ = (((c.offZ + dz) % c.L) + c.L) % c.L;
    }
  }

  // Largest chop that keeps surface folding (J < 0) rare for this sea.
  function chopLimit() {
    return slopeVariance > 0 ? Math.min(1.2, 1 / (2.2 * Math.sqrt(slopeVariance))) : 1.2;
  }

  return {
    setSea, update, sample, rebase, chopLimit,
    setChop(value) { chop = Math.max(0, value); },
    get chop() { return chop; },
    get time() { return time; },
    get spectrum() { return spec; },
    get hs() { return 4 * Math.sqrt(variance); },
    get cascades() { return cascades; },
    n, bandIndex,
  };
}
