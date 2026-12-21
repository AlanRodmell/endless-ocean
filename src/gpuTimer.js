// Non-blocking GPU section timing with EXT_disjoint_timer_query_webgl2.
// WebGL2 allows one TIME_ELAPSED query at a time, so sections must not nest.
// Results arrive a few frames late; poll() once per frame collects them.

const MAX_IN_FLIGHT = 48;

export function createGpuTimer(gl, { smoothing = 0.1 } = {}) {
  let ext = null;
  try { ext = gl?.getExtension?.("EXT_disjoint_timer_query_webgl2") || null; } catch { ext = null; }
  const ms = new Map();
  if (!ext) {
    return {
      supported: false,
      begin() {},
      end() {},
      poll() {},
      stats: () => ({}),
      summary: () => "GPU timing unavailable",
    };
  }

  const pending = [];
  const free = [];
  let active = null;

  function record(name, value) {
    const prev = ms.get(name);
    ms.set(name, prev === undefined ? value : prev + (value - prev) * smoothing);
  }

  return {
    supported: true,
    begin(name) {
      if (active || pending.length >= MAX_IN_FLIGHT) return;
      const query = free.pop() || gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      active = { name, query };
    },
    end(name) {
      if (!active || active.name !== name) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(active);
      active = null;
    },
    poll() {
      const disjoint = !!gl.getParameter(ext.GPU_DISJOINT_EXT);
      while (pending.length) {
        const item = pending[0];
        if (!gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE)) break;
        pending.shift();
        if (!disjoint) record(item.name, gl.getQueryParameter(item.query, gl.QUERY_RESULT) / 1e6);
        free.push(item.query);
      }
    },
    stats() {
      const out = {};
      for (const [name, value] of ms) out[name] = value;
      return out;
    },
    summary() {
      if (!ms.size) return "GPU timing pending…";
      let total = 0;
      const parts = [];
      for (const [name, value] of ms) { total += value; parts.push(`${name} ${value.toFixed(1)}`); }
      return `GPU ${total.toFixed(1)} ms · ${parts.join(" · ")}`;
    },
  };
}
