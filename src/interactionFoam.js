// Boat-centred interaction foam: hull froth, stern wake turbulence and bow
// impacts are splatted into a wrap-around (toroidal) world-space texture each
// frame, then decay and drift with the wind. Texels that wrap to a new world
// location as the window follows the boat are cleared (see foamMath.texelRemapped).

import * as THREE from "three";
import { positiveMod } from "./foamMath.js?v=0.16.0";

const QUAD_VERT = /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DECAY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uPrev;
uniform vec2 uCentreMod, uCentreDelta, uDriftUv;
uniform float uExtent, uDecay, uN;
out vec4 o;
vec2 wrapSigned(vec2 v) { return v - uExtent * floor(v / uExtent + 0.5); }
void main() {
  vec2 t = gl_FragCoord.xy / uN;
  vec2 m = t * uExtent;
  vec2 cOld = uCentreMod - uCentreDelta;
  vec2 moved = uCentreDelta + wrapSigned(m - uCentreMod) - wrapSigned(m - cOld);
  if (max(abs(moved.x), abs(moved.y)) > 0.5) { o = vec4(0.0); return; }
  o = texture(uPrev, t - uDriftUv) * uDecay;
}`;

const SPLAT_VERT = /* glsl */ `
in float aRadius;
in float aStrength;
out float vStrength;
out float vSeed;
void main() {
  gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = max(1.0, aRadius * 2.0);
  vStrength = aStrength;
  vSeed = position.z;
}`;

const SPLAT_FRAG = /* glsl */ `
precision highp float;
in float vStrength;
in float vSeed;
out vec4 o;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + vSeed * 17.0) * 43758.5453); }
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  // Irregular edge so repeated splats build organic froth, not discs.
  float ang = atan(q.y, q.x);
  float edge = 0.78 + 0.22 * sin(ang * 3.0 + vSeed * 6.2831) * h(floor(q * 6.0));
  float a = (1.0 - smoothstep(0.35 * edge, edge, r)) * vStrength;
  if (a <= 0.002) discard;
  o = vec4(a, 0.0, 0.0, 1.0);
}`;

export function createInteractionFoam(renderer, { size = 256, extent = 128, maxSplats = 192, anisotropy = 4 } = {}) {
  const target = () => {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: true,
    });
    rt.texture.anisotropy = anisotropy;
    return rt;
  };
  const rts = [target(), target()];
  let index = 0;

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();
  const decayMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, fragmentShader: DECAY_FRAG,
    uniforms: {
      uPrev: { value: null }, uCentreMod: { value: new THREE.Vector2() }, uCentreDelta: { value: new THREE.Vector2() },
      uDriftUv: { value: new THREE.Vector2() }, uExtent: { value: extent }, uDecay: { value: 1 }, uN: { value: size },
    },
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), decayMat);
  quad.frustumCulled = false;
  quadScene.add(quad);

  const positions = new Float32Array(maxSplats * 3), radii = new Float32Array(maxSplats), strengths = new Float32Array(maxSplats);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aRadius", new THREE.BufferAttribute(radii, 1));
  geo.setAttribute("aStrength", new THREE.BufferAttribute(strengths, 1));
  const splatMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SPLAT_VERT, fragmentShader: SPLAT_FRAG,
    depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const points = new THREE.Points(geo, splatMat);
  points.frustumCulled = false;
  const splatScene = new THREE.Scene();
  splatScene.add(points);

  let centreX = null, centreZ = null;

  // centre: continuous world coordinates (local + floating origin) of the boat.
  // splats: [{ x, z, r (m), s (0..1) }] in continuous world coordinates.
  function update(dt, cx, cz, splats, { decaySeconds = 6, driftX = 0, driftZ = 0 } = {}) {
    if (centreX === null) { centreX = cx; centreZ = cz; }
    const prevTarget = renderer.getRenderTarget(), prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    const src = rts[index], dst = rts[1 - index];
    const u = decayMat.uniforms;
    u.uPrev.value = src.texture;
    u.uCentreMod.value.set(positiveMod(cx, extent), positiveMod(cz, extent));
    u.uCentreDelta.value.set(cx - centreX, cz - centreZ);
    u.uDriftUv.value.set((driftX * dt) / extent, (driftZ * dt) / extent);
    u.uDecay.value = dt > 0 ? Math.exp(-dt / decaySeconds) : 1;
    renderer.setRenderTarget(dst);
    renderer.render(quadScene, camera);
    const count = Math.min(maxSplats, splats.length);
    for (let i = 0; i < count; i++) {
      const s = splats[i];
      positions[i * 3] = positiveMod(s.x, extent) / extent;
      positions[i * 3 + 1] = positiveMod(s.z, extent) / extent;
      positions[i * 3 + 2] = (i * 0.618) % 1;
      radii[i] = (s.r / extent) * size;
      strengths[i] = Math.min(1, Math.max(0, s.s));
    }
    if (count > 0) {
      geo.setDrawRange(0, count);
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aRadius.needsUpdate = true;
      geo.attributes.aStrength.needsUpdate = true;
      renderer.render(splatScene, camera);
    }
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
    index = 1 - index;
    centreX = cx; centreZ = cz;
  }

  function dispose() { rts.forEach((r) => r.dispose()); decayMat.dispose(); splatMat.dispose(); geo.dispose(); quad.geometry.dispose(); }

  return { update, dispose, extent, get texture() { return rts[index].texture; } };
}
