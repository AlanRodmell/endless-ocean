import test from "node:test";
import assert from "node:assert/strict";
import { detectOceanCaps, resolveOceanMode, FFT_OCEAN_AVAILABLE } from "../src/gpuCaps.js";
import { createGpuTimer } from "../src/gpuTimer.js";
import { parseRunOptions, mulberry32, SCENARIOS } from "../src/runMode.js";

function fakeGl({ version = "WebGL 2.0", extensions = ["EXT_color_buffer_float", "EXT_disjoint_timer_query_webgl2"], maxTex = 8192, drawBuffers = 8, vtu = 16 } = {}) {
  const P = { VERSION: 1, MAX_TEXTURE_SIZE: 2, MAX_DRAW_BUFFERS: 3, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 4 };
  const values = { 1: version, 2: maxTex, 3: drawBuffers, 4: vtu };
  return { ...P, getParameter: (p) => values[p], getExtension: (n) => (extensions.includes(n) ? {} : null) };
}

test("capable WebGL2 GPU qualifies for the FFT ocean", () => {
  const caps = detectOceanCaps(fakeGl());
  assert.equal(caps.webgl2, true);
  assert.equal(caps.fftCapable, true);
  assert.deepEqual(caps.missing, []);
});

test("missing float render targets or WebGL2 disqualifies the FFT ocean", () => {
  const noFloat = detectOceanCaps(fakeGl({ extensions: [] }));
  assert.equal(noFloat.fftCapable, false);
  assert.ok(noFloat.missing.includes("EXT_color_buffer_float"));
  const gl1 = detectOceanCaps(fakeGl({ version: "WebGL 1.0" }));
  assert.ok(gl1.missing.includes("WebGL2"));
  assert.equal(detectOceanCaps(null).fftCapable, false);
});

test("ocean mode resolution honours request, availability and capability", () => {
  const good = detectOceanCaps(fakeGl()), bad = detectOceanCaps(fakeGl({ extensions: [] }));
  assert.equal(resolveOceanMode("legacy", good, true).mode, "legacy");
  assert.equal(resolveOceanMode("fft", good, true).mode, "fft");
  assert.equal(resolveOceanMode("auto", good, true).mode, "fft");
  assert.equal(resolveOceanMode("fft", bad, true).mode, "legacy");
  assert.equal(resolveOceanMode("fft", good, false).mode, "legacy");
  assert.equal(FFT_OCEAN_AVAILABLE, false, "FFT ocean is not shipped before Phase 2");
});

test("run options parse seed, scenario, frames and ocean safely", () => {
  assert.deepEqual(parseRunOptions(""), { seed: null, deterministic: false, scenario: null, frames: 0, ocean: "auto" });
  const o = parseRunOptions("?seed=7&scenario=storm&frames=24&ocean=LEGACY");
  assert.equal(o.seed, 7); assert.equal(o.deterministic, true); assert.equal(o.scenario, "storm"); assert.equal(o.frames, 24); assert.equal(o.ocean, "legacy");
  const bad = parseRunOptions("?seed=abc&scenario=__proto__&frames=-3&ocean=webgpu");
  assert.equal(bad.seed, null); assert.equal(bad.scenario, null); assert.equal(bad.frames, 0); assert.equal(bad.ocean, "auto");
  for (const s of Object.values(SCENARIOS)) assert.ok(s.sea && s.wx && Number.isFinite(s.hour));
});

test("seeded random is repeatable and uniform in [0,1)", () => {
  const a = mulberry32(42), b = mulberry32(42);
  let sum = 0;
  for (let i = 0; i < 10000; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); sum += x; }
  assert.ok(Math.abs(sum / 10000 - 0.5) < 0.02);
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
});

function fakeTimerGl() {
  const ext = { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 };
  const state = { disjoint: false, active: null, queries: [] };
  const gl = {
    QUERY_RESULT_AVAILABLE: 20, QUERY_RESULT: 21,
    getExtension: (n) => (n === "EXT_disjoint_timer_query_webgl2" ? ext : null),
    createQuery: () => { const q = { available: false, ns: 0 }; state.queries.push(q); return q; },
    beginQuery: (_t, q) => { assert.equal(state.active, null, "queries must not nest"); state.active = q; },
    endQuery: () => { state.active = null; },
    getParameter: (p) => (p === ext.GPU_DISJOINT_EXT ? state.disjoint : 0),
    getQueryParameter: (q, p) => (p === 20 ? q.available : q.ns),
  };
  return { gl, state };
}

test("GPU timer records sections without nesting and skips disjoint results", () => {
  const { gl, state } = fakeTimerGl();
  const t = createGpuTimer(gl, { smoothing: 1 });
  assert.equal(t.supported, true);
  t.begin("scene"); t.begin("nested"); t.end("nested"); t.end("scene");
  assert.equal(state.queries.length, 1);
  t.poll(); assert.deepEqual(t.stats(), {}, "results not yet available");
  Object.assign(state.queries[0], { available: true, ns: 4.5e6 });
  t.poll(); assert.equal(t.stats().scene, 4.5);
  t.begin("scene"); t.end("scene");
  Object.assign(state.queries[0], { available: true, ns: 99e6 });
  state.disjoint = true; t.poll(); assert.equal(t.stats().scene, 4.5);
  assert.match(t.summary(), /GPU 4\.5 ms/);
});

test("GPU timer degrades to a no-op without the extension", () => {
  const t = createGpuTimer({ getExtension: () => null });
  assert.equal(t.supported, false);
  t.begin("x"); t.end("x"); t.poll();
  assert.deepEqual(t.stats(), {});
});
