// Builds a complete sea set off the main thread (CPU physics modes + GPU h0 textures).
import { buildSeaSet } from "./oceanSpectrum.js?v=0.15.1";

self.onmessage = (event) => {
  const { id, args } = event.data;
  try {
    const set = buildSeaSet(args);
    const transfer = [];
    for (const g of set.gpu || []) transfer.push(g.h0.buffer, g.omega.buffer);
    for (const c of set.cpu) transfer.push(c.index.buffer, c.kx.buffer, c.kz.buffer, c.h0r.buffer, c.h0i.buffer, c.omega.buffer);
    self.postMessage({ id, set }, transfer);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
