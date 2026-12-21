// Index math of one Stockham radix-2 inverse-FFT pass, mirrored exactly by the
// butterfly shader in oceanGpu.js (kept three-free so it can be unit tested).
//   i: output index along the axis, sub: 2, 4, ..., n, n: transform size.
// output[i] = input[even] + e^{+i*angle} * input[odd]
export function stockhamIndices(i, sub, n) {
  const half = sub >> 1;
  const even = Math.floor(i / sub) * half + (i % half);
  return { even, odd: even + n / 2, angle: (2 * Math.PI * i) / sub };
}

// Reference implementation of the full GPU transform on one complex line.
export function stockhamInverse(re, im) {
  const n = re.length;
  let ar = Float64Array.from(re), ai = Float64Array.from(im);
  for (let sub = 2; sub <= n; sub *= 2) {
    const br = new Float64Array(n), bi = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const { even, odd, angle } = stockhamIndices(i, sub, n);
      const c = Math.cos(angle), s = Math.sin(angle);
      br[i] = ar[even] + c * ar[odd] - s * ai[odd];
      bi[i] = ai[even] + c * ai[odd] + s * ar[odd];
    }
    ar = br; ai = bi;
  }
  return { re: ar, im: ai };
}
