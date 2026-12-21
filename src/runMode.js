// URL run options. Imported first by main.js so that a seeded Math.random is
// installed before any other module evaluates (deterministic captures).
//   ?ocean=legacy|fft|auto   ocean implementation request
//   ?seed=N                  deterministic randomness and fixed 1/60 s steps
//   ?scenario=NAME&frames=N  fixed sea/weather/time, stop after N frames

export const SCENARIOS = Object.freeze({
  calm: { sea: "calm", wx: "sunny", hour: 11 },
  moderate: { sea: "moderate", wx: "cloudy", hour: 14 },
  storm: { sea: "storm", wx: "storm", hour: 13 },
  dusk: { sea: "moderate", wx: "sunny", hour: 17.8 },
  night: { sea: "moderate", wx: "cloudy", hour: 23 },
});

const OCEAN_MODES = ["auto", "legacy", "fft"];

export function parseRunOptions(search = "") {
  const q = new URLSearchParams(search);
  const seedRaw = q.get("seed");
  const seedNum = seedRaw === null || seedRaw.trim() === "" ? NaN : Number(seedRaw);
  const seed = Number.isFinite(seedNum) ? seedNum >>> 0 : null;
  const scenarioRaw = q.get("scenario");
  const scenario = scenarioRaw && Object.hasOwn(SCENARIOS, scenarioRaw) ? scenarioRaw : null;
  const framesNum = Number(q.get("frames"));
  const frames = Number.isFinite(framesNum) && framesNum > 0 ? Math.min(10000, Math.floor(framesNum)) : 0;
  const oceanRaw = (q.get("ocean") || "auto").toLowerCase();
  return {
    seed,
    deterministic: seed !== null,
    scenario,
    frames,
    ocean: OCEAN_MODES.includes(oceanRaw) ? oceanRaw : "auto",
  };
}

// Small, fast, well-distributed 32-bit PRNG returning [0, 1).
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const runOptions = parseRunOptions(
  typeof location !== "undefined" ? location.search : "",
);

if (runOptions.deterministic) Math.random = mulberry32(runOptions.seed);
