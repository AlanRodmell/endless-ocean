// GPU capability detection for the FFT ocean and the ocean-mode decision.

// Flipped to true when the GPU FFT ocean ships (plan Phase 2).
export const FFT_OCEAN_AVAILABLE = false;

// Minimums for the FFT ocean: float render targets for the FFT passes,
// vertex texture fetch for displacement, and MRT for packed cascade outputs.
export const FFT_REQUIREMENTS = Object.freeze({
  maxTextureSize: 2048,
  maxDrawBuffers: 2,
  maxVertexTextureUnits: 4,
});

export function detectOceanCaps(gl) {
  const caps = {
    webgl2: false,
    colorBufferFloat: false,
    floatLinear: false,
    timerQuery: false,
    maxTextureSize: 0,
    maxDrawBuffers: 0,
    maxVertexTextureUnits: 0,
    fftCapable: false,
    missing: [],
  };
  if (!gl || typeof gl.getParameter !== "function") {
    caps.missing.push("WebGL context");
    return caps;
  }
  const version = String(gl.getParameter(gl.VERSION) || "");
  caps.webgl2 = /WebGL 2/.test(version);
  const has = (name) => {
    try { return !!gl.getExtension(name); } catch { return false; }
  };
  caps.colorBufferFloat = has("EXT_color_buffer_float");
  caps.floatLinear = has("OES_texture_float_linear");
  caps.timerQuery = has("EXT_disjoint_timer_query_webgl2");
  caps.maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
  caps.maxDrawBuffers = Number(gl.getParameter(gl.MAX_DRAW_BUFFERS)) || 0;
  caps.maxVertexTextureUnits = Number(gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)) || 0;

  if (!caps.webgl2) caps.missing.push("WebGL2");
  if (!caps.colorBufferFloat) caps.missing.push("EXT_color_buffer_float");
  if (caps.maxTextureSize < FFT_REQUIREMENTS.maxTextureSize) caps.missing.push("texture size");
  if (caps.maxDrawBuffers < FFT_REQUIREMENTS.maxDrawBuffers) caps.missing.push("multiple render targets");
  if (caps.maxVertexTextureUnits < FFT_REQUIREMENTS.maxVertexTextureUnits) caps.missing.push("vertex textures");
  caps.fftCapable = caps.missing.length === 0;
  return caps;
}

// requested: "auto" | "legacy" | "fft"
export function resolveOceanMode(requested, caps, fftImplemented = FFT_OCEAN_AVAILABLE) {
  if (requested === "legacy") return { mode: "legacy", reason: "requested" };
  if (!fftImplemented) return { mode: "legacy", reason: "FFT ocean not built yet" };
  if (!caps?.fftCapable) {
    return { mode: "legacy", reason: "GPU missing " + (caps?.missing?.join(", ") || "capabilities") };
  }
  return { mode: "fft", reason: requested === "fft" ? "requested" : "auto" };
}
