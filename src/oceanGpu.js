// GPU FFT ocean cascades (WebGL2, float render targets).
// Per cascade and frame:
//   1. spectrum pass: h0 (blended between two sea states) -> four packed
//      Hermitian spectra in two RGBA32F targets (MRT)
//   2. log2(N) horizontal + log2(N) vertical Stockham inverse-FFT passes
//   3. the last pass writes the cascade output with mipmaps:
//        disp  = (Dx, Dz, h, Dxz)
//        deriv = (dh/dx, dh/dz, dDx/dx, dDz/dz)
// The CPU physics field (oceanField.js) evaluates the same modes.

import * as THREE from "three";

// The butterfly shader implements stockhamIndices() from ./stockham.js.

const VERT = /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const SPECTRUM_FRAG = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D uH0a, uH0b, uOmega;
uniform float uBlend, uTime, uL;
uniform int uN;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 h0 = mix(texelFetch(uH0a, p, 0), texelFetch(uH0b, p, 0), uBlend);
  float w = texelFetch(uOmega, p, 0).r;
  int half_ = uN / 2;
  vec2 m = vec2(float(p.x < half_ ? p.x : p.x - uN), float(p.y < half_ ? p.y : p.y - uN));
  vec2 k = m * (6.283185307179586 / uL);
  float kl = length(k);
  if (kl <= 0.0) { o0 = vec4(0.0); o1 = vec4(0.0); return; }
  float c = cos(w * uTime), s = sin(w * uTime);
  vec2 P = vec2(h0.x * c + h0.y * s, h0.y * c - h0.x * s);   // h0(k) e^{-iwt}
  vec2 Q = vec2(h0.z * c + h0.w * s, h0.z * s - h0.w * c);   // conj(h0(-k)) e^{+iwt}
  vec2 H = P + Q;
  vec2 u = k / kl;
  // Pack Hermitian spectra A + iB -> (Ar - Bi, Ai + Br); i*f*(x+iy) = (-f*y, f*x)
  vec2 T0 = vec2(-u.x * H.y - u.y * H.x, u.x * H.x - u.y * H.y);          // Dx, Dz
  float fxz = -k.x * k.y / kl;
  vec2 T1 = vec2(H.x - fxz * H.y, H.y + fxz * H.x);                        // h, Dxz
  vec2 T2 = vec2(-k.x * H.y - k.y * H.x, k.x * H.x - k.y * H.y);          // sx, sz
  float fxx = -k.x * k.x / kl, fzz = -k.y * k.y / kl;
  vec2 T3 = vec2(fxx * H.x - fzz * H.y, fxx * H.y + fzz * H.x);            // Dxx, Dzz
  o0 = vec4(T0, T1);
  o1 = vec4(T2, T3);
}`;

const BUTTERFLY_FRAG = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D uIn0, uIn1;
uniform int uSub, uN, uHorizontal;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int i = uHorizontal == 1 ? p.x : p.y;
  int half_ = uSub / 2;
  int e = (i / uSub) * half_ + (i % half_);
  int o = e + uN / 2;
  ivec2 pe = uHorizontal == 1 ? ivec2(e, p.y) : ivec2(p.x, e);
  ivec2 po = uHorizontal == 1 ? ivec2(o, p.y) : ivec2(p.x, o);
  float ang = 6.283185307179586 * float(i) / float(uSub);
  vec2 tw = vec2(cos(ang), sin(ang));
  vec4 a0 = texelFetch(uIn0, pe, 0), b0 = texelFetch(uIn0, po, 0);
  vec4 a1 = texelFetch(uIn1, pe, 0), b1 = texelFetch(uIn1, po, 0);
  o0 = vec4(a0.xy + cmul(tw, b0.xy), a0.zw + cmul(tw, b0.zw));
  o1 = vec4(a1.xy + cmul(tw, b1.xy), a1.zw + cmul(tw, b1.zw));
}`;

const FOAM_FRAG = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D uPrev, uDisp, uDeriv;
uniform float uDt, uChop, uThreshold, uSigma, uDecayActive, uDecayResidual, uResidualRate, uN;
uniform vec2 uDriftUv;
out vec4 o;
// Whitecap accumulation: r = active breaking foam, g = residual foam.
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / uN;
  vec4 prev = texture(uPrev, uv - uDriftUv);
  vec4 d = texelFetch(uDisp, p, 0), g = texelFetch(uDeriv, p, 0);
  float J = (1.0 + uChop * g.z) * (1.0 + uChop * g.w) - uChop * uChop * d.w * d.w;
  float inject = smoothstep(uThreshold - 0.35 * uSigma, uThreshold + 0.35 * uSigma, 1.0 - J);
  float whitecap = max(prev.r * exp(-uDt / uDecayActive), inject);
  float residual = min(1.0, prev.g * exp(-uDt / uDecayResidual) + whitecap * uDt * uResidualRate);
  o = vec4(whitecap, residual, 0.0, 1.0);
}`;

export function createOceanGpu(renderer, { lengths, size = 256, floatLinear = true, anisotropy = 4 }) {
  const n = size;
  const passes = Math.log2(n);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);

  const work = () => new THREE.WebGLRenderTarget(n, n, {
    count: 2, type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  });
  const ping = work(), pong = work();

  const specMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: SPECTRUM_FRAG,
    uniforms: { uH0a: { value: null }, uH0b: { value: null }, uOmega: { value: null }, uBlend: { value: 0 }, uTime: { value: 0 }, uL: { value: 1 }, uN: { value: n } },
    depthTest: false, depthWrite: false,
  });
  const flyMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: BUTTERFLY_FRAG,
    uniforms: { uIn0: { value: null }, uIn1: { value: null }, uSub: { value: 2 }, uN: { value: n }, uHorizontal: { value: 1 } },
    depthTest: false, depthWrite: false,
  });
  const foamMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FOAM_FRAG,
    uniforms: {
      uPrev: { value: null }, uDisp: { value: null }, uDeriv: { value: null }, uDt: { value: 0 }, uChop: { value: 1 },
      uThreshold: { value: 1e6 }, uSigma: { value: 1 }, uDecayActive: { value: 1.4 }, uDecayResidual: { value: 8 },
      uResidualRate: { value: 0.45 }, uN: { value: n }, uDriftUv: { value: new THREE.Vector2() },
    },
    depthTest: false, depthWrite: false,
  });
  const foamTarget = () => {
    const rt = new THREE.WebGLRenderTarget(n, n, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: true,
    });
    rt.texture.anisotropy = anisotropy;
    return rt;
  };

  const dataTex = (data, format) => {
    const t = new THREE.DataTexture(data, n, n, format, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  };

  const outType = floatLinear ? THREE.FloatType : THREE.HalfFloatType;
  const cascades = lengths.map((L) => {
    const out = new THREE.WebGLRenderTarget(n, n, {
      count: 2, type: outType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: true,
    });
    for (const t of out.textures) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = anisotropy;
    }
    return { L, out, h0Cur: null, h0Next: null, omega: null, foam: [foamTarget(), foamTarget()], foamIndex: 0 };
  });

  let blend = 0;

  function setSet(gpuSet) {
    cascades.forEach((c, i) => {
      const g = gpuSet[i];
      c.h0Cur?.dispose(); c.h0Next?.dispose();
      c.h0Cur = dataTex(g.h0, THREE.RGBAFormat);
      c.h0Next = null;
      if (!c.omega) c.omega = dataTex(g.omega, THREE.RedFormat);
    });
    blend = 0;
  }
  function blendTo(gpuSet) {
    cascades.forEach((c, i) => { c.h0Next?.dispose(); c.h0Next = dataTex(gpuSet[i].h0, THREE.RGBAFormat); });
    blend = 0;
  }
  function setBlend(a) {
    blend = Math.min(1, Math.max(0, a));
    if (blend >= 1) {
      for (const c of cascades) if (c.h0Next) { c.h0Cur.dispose(); c.h0Cur = c.h0Next; c.h0Next = null; }
      blend = 0;
    }
  }

  function render(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  }

  // t: simulation time already wrapped to the repeat period (s).
  function update(t) {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    renderer.autoClear = false;
    renderer.xr.enabled = false;
    for (const c of cascades) {
      if (!c.h0Cur) continue;
      const su = specMat.uniforms;
      su.uH0a.value = c.h0Cur; su.uH0b.value = c.h0Next || c.h0Cur; su.uOmega.value = c.omega;
      su.uBlend.value = c.h0Next ? blend : 0; su.uTime.value = t; su.uL.value = c.L;
      render(specMat, ping);
      let src = ping, dst = pong;
      const fu = flyMat.uniforms;
      for (let axis = 1; axis >= 0; axis--) {
        for (let p = 0; p < passes; p++) {
          const last = axis === 0 && p === passes - 1;
          const target = last ? c.out : dst;
          fu.uIn0.value = src.textures[0]; fu.uIn1.value = src.textures[1];
          fu.uSub.value = 2 << p; fu.uHorizontal.value = axis;
          render(flyMat, target);
          if (!last) { const tmp = src; src = dst; dst = tmp; }
        }
      }
    }
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
    renderer.xr.enabled = prevXr;
  }

  // Advance whitecap foam on every cascade.
  //   cascadeParams: [{ threshold, sigma }] per cascade; drift in m/s.
  function updateFoam(dt, { cascadeParams, chop, decayActive, decayResidual, residualRate, driftX, driftZ }) {
    if (!(dt > 0)) return;
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    const u = foamMat.uniforms;
    u.uDt.value = dt; u.uChop.value = chop;
    u.uDecayActive.value = decayActive; u.uDecayResidual.value = decayResidual; u.uResidualRate.value = residualRate;
    cascades.forEach((c, i) => {
      const src = c.foam[c.foamIndex], dst = c.foam[1 - c.foamIndex];
      u.uPrev.value = src.texture; u.uDisp.value = c.out.textures[0]; u.uDeriv.value = c.out.textures[1];
      u.uThreshold.value = cascadeParams[i].threshold; u.uSigma.value = cascadeParams[i].sigma;
      u.uDriftUv.value.set((driftX * dt) / c.L, (driftZ * dt) / c.L);
      render(foamMat, dst);
      c.foamIndex = 1 - c.foamIndex;
    });
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
  }

  // Debug readback of one cascade output texel row block (Float32 outputs only).
  function readHeights(cascade, x, y, w, h) {
    if (outType !== THREE.FloatType) return null;
    const buf = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(cascades[cascade].out, x, y, w, h, buf, undefined, 0);
    return buf;
  }

  function dispose() {
    ping.dispose(); pong.dispose(); specMat.dispose(); flyMat.dispose(); foamMat.dispose(); quad.geometry.dispose();
    for (const c of cascades) { c.out.dispose(); c.h0Cur?.dispose(); c.h0Next?.dispose(); c.omega?.dispose(); c.foam.forEach((f) => f.dispose()); }
  }

  return {
    n, cascades, setSet, blendTo, setBlend, update, updateFoam, readHeights, dispose,
    foamTextures: () => cascades.map((c) => c.foam[c.foamIndex].texture),
    get blend() { return blend; },
    displacementTextures: () => cascades.map((c) => c.out.textures[0]),
    derivativeTextures: () => cascades.map((c) => c.out.textures[1]),
  };
}
