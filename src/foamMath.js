// Whitecap (breaking-wave) foam model shared by the GPU foam passes and tests.
//
// Coverage follows Monahan & O'Muircheartaigh (1980): W = 3.84e-6 U10^3.41,
// the fraction of sea surface covered by whitecaps. A share of that is active
// breaking (stage A); the rest is decaying residual foam (stage B).
//
// Breaking is detected per cascade from surface compression c = 1 - J, where J
// is the Jacobian of the choppy displacement. For a near-Gaussian sea,
// c ~ N(0, sigma) with sigma = chop * sqrt(slope variance) of the cascade, so a
// threshold sigma * Phi^-1(1 - f_i) makes a fraction f_i of the cascade break.
// The active fraction is shared between cascades by their k-weighted energy.

export function monahanCoverage(u10) {
  if (!(u10 > 3)) return 0;
  return Math.min(0.35, 3.84e-6 * Math.pow(u10, 3.41));
}

// Acklam's rational approximation of the inverse standard normal CDF.
export function inverseNormalCdf(p) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -inverseNormalCdf(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// cascades: [{ slopeVariance, firstMoment }] from buildSeaSet().gpu
export function foamCascadeParams({ cascades, chop, u10, activeShare = 0.35 }) {
  const active = monahanCoverage(u10) * activeShare;
  const total = cascades.reduce((s, c) => s + (c.firstMoment || 0), 0);
  return cascades.map((c) => {
    const sigma = Math.max(1e-6, chop * Math.sqrt(Math.max(0, c.slopeVariance || 0)));
    const fraction = total > 0 ? (active * (c.firstMoment || 0)) / total : 0;
    const threshold = fraction > 1e-7 ? sigma * inverseNormalCdf(1 - fraction) : 1e6;
    return { sigma, threshold, fraction };
  });
}

// Foam lifetimes (s): active whitecaps fade quickly; residual foam lingers.
export const FOAM_DECAY_ACTIVE = 1.4;
export const FOAM_DECAY_RESIDUAL = 8.0;
export const FOAM_RESIDUAL_RATE = 0.45;
// Surface drift of foam is ~3% of the wind speed.
export const FOAM_WIND_DRIFT = 0.03;

// Toroidal (wrap-around) window helpers for the boat-centred interaction map.
export function wrapSigned(v, extent) {
  return v - extent * Math.floor(v / extent + 0.5);
}
export function positiveMod(v, extent) {
  return ((v % extent) + extent) % extent;
}
// A texel is re-used for a new world location when the window centre moves;
// returns true if texel coordinate t (metres, 0..extent) must be cleared.
export function texelRemapped(t, centreNew, centreDelta, extent) {
  const cNew = positiveMod(centreNew, extent);
  const cOld = cNew - centreDelta;
  const relNew = wrapSigned(t - cNew, extent), relOld = wrapSigned(t - cOld, extent);
  return Math.abs(centreDelta + relNew - relOld) > 0.5;
}
