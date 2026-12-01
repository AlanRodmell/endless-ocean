// Procedural Web Audio soundscape for Endless Ocean (zero external audio files)
export function createAudioSystem() {
  let ctx = null;
  let master = null;
  let surfGain = null;
  let surfFilter = null;
  let windGain = null;
  let windFilter = null;
  let rainGain = null;
  let engineGain = null;
  let engineOsc = null;
  let engineLfo = null;
  let enabled = false;
  let creakCooldown = 0;
  let splashCooldown = 0;

  function makeNoiseBuffer(audioCtx, seconds = 3) {
    const len = audioCtx.sampleRate * seconds;
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    // Pink-ish noise via simple 3-pole filter
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.08) * 1.8;
    }
    return buf;
  }

  function init() {
    if (ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();

    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    const noiseBuf = makeNoiseBuffer(ctx, 4);

    // 1. Ocean Surf (low-passed pink noise)
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = noiseBuf;
    surfSrc.loop = true;
    surfFilter = ctx.createBiquadFilter();
    surfFilter.type = "lowpass";
    surfFilter.frequency.value = 260;
    surfFilter.Q.value = 0.7;
    surfGain = ctx.createGain();
    surfGain.gain.value = 0.25;
    surfSrc.connect(surfFilter).connect(surfGain).connect(master);
    surfSrc.start();

    // 2. Wind (band-passed noise)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.frequency.value = 480;
    windFilter.Q.value = 2.2;
    windGain = ctx.createGain();
    windGain.gain.value = 0.08;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();

    // 3. Rain patter (high-passed noise)
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuf;
    rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = "highpass";
    rainFilter.frequency.value = 1800;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0.0;
    rainSrc.connect(rainFilter).connect(rainGain).connect(master);
    rainSrc.start();

    // 4. Diesel Engine chug (low sawtooth + LFO amplitude throb)
    engineOsc = ctx.createOscillator();
    engineOsc.type = "sawtooth";
    engineOsc.frequency.value = 34;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = "lowpass";
    engFilter.frequency.value = 110;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0.0;

    engineLfo = ctx.createOscillator();
    engineLfo.frequency.value = 5.5;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.025;
    engineLfo.connect(lfoGain).connect(engineGain.gain);

    engineOsc.connect(engFilter).connect(engineGain).connect(master);
    engineOsc.start();
    engineLfo.start();
  }

  function triggerSplash(intensity) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const osc = ctx.createBufferSource();
    osc.buffer = makeNoiseBuffer(ctx, 0.7);
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(650 + intensity * 400, now);
    f.frequency.exponentialRampToValueAtTime(180, now + 0.55);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22 * intensity, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(f).connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.65);
  }

  function triggerCreak(intensity) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    const base = 95 + Math.random() * 45;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.linearRampToValueAtTime(base * 0.76, now + 0.35);
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 320;
    f.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055 * intensity, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    osc.connect(f).connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  function setEnabled(on) {
    enabled = on;
    if (on) {
      init();
      if (ctx && ctx.state === "suspended") ctx.resume();
    }
    if (master && ctx) {
      master.gain.setTargetAtTime(on ? 0.55 : 0.0, ctx.currentTime, 0.25);
    }
  }

  function update(dt, { amp, rain, wind, boatState, engineMode }) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;

    // Swell-modulated surf
    const swellPulse = 0.8 + 0.2 * Math.sin(now * 0.45);
    surfFilter.frequency.setTargetAtTime(180 + amp * 220 * swellPulse, now, 0.2);
    surfGain.gain.setTargetAtTime(0.18 + amp * 0.16, now, 0.2);

    // Wind
    windFilter.frequency.setTargetAtTime(320 + wind * 260, now, 0.25);
    windGain.gain.setTargetAtTime(0.03 + wind * 0.075, now, 0.25);

    // Rain
    rainGain.gain.setTargetAtTime(rain * 0.18, now, 0.25);

    // Engine
    if (engineMode === "dead") {
      engineGain.gain.setTargetAtTime(0, now, 0.2);
    } else {
      const spdNorm = Math.min(1, Math.abs(boatState.spd) / 8);
      const baseVol = engineMode === "sputter" ? 0.055 : 0.065;
      engineGain.gain.setTargetAtTime(baseVol + spdNorm * 0.05, now, 0.15);
      engineOsc.frequency.setTargetAtTime(30 + spdNorm * 28, now, 0.15);
      engineLfo.frequency.setTargetAtTime(
        engineMode === "sputter" ? 3.5 + Math.sin(now * 7) * 1.5 : 5.5 + spdNorm * 6,
        now,
        0.15,
      );
    }

    // Hull creaks on strong roll rate
    creakCooldown -= dt;
    if (creakCooldown <= 0 && Math.abs(boatState.vr) > 0.22) {
      creakCooldown = 1.4 + Math.random() * 2.2;
      triggerCreak(Math.min(1, Math.abs(boatState.vr) * 2));
    }

    // Bow slam splash
    splashCooldown -= dt;
    if (splashCooldown <= 0 && boatState.slam > 0.35) {
      splashCooldown = 0.85;
      triggerSplash(boatState.slam);
    }
  }

  function playCastWhoosh() {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = makeNoiseBuffer(ctx, 0.45);
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 3.2;
    f.frequency.setValueAtTime(280, now);
    f.frequency.exponentialRampToValueAtTime(1350, now + 0.16);
    f.frequency.exponentialRampToValueAtTime(420, now + 0.36);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(f).connect(g).connect(master);
    src.start(now);
    src.stop(now + 0.4);
  }

  function playBobberPlop(big = false) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(big ? 190 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(big ? 580 : 740, now + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(big ? 0.16 : 0.1, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.18);
    if (big) triggerSplash(0.55);
  }

  let reelTickTimer = 0;
  function tickReel(dt, speed = 1, tension = 0.3) {
    if (!ctx || !enabled) return;
    reelTickTimer -= dt * (8 + speed * 14);
    if (reelTickTimer > 0) return;
    reelTickTimer = 1;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(900 + tension * 950, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  function playCatchChime() {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      const t0 = now + idx * 0.085;
      osc.frequency.setValueAtTime(freq, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.11, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.42);
      osc.connect(g).connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    });
  }

  function playBiteAlert() {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    // Crisp Stardew-inspired two-note "!" alert chirp
    for (const [offset, f0, f1] of [
      [0, 660, 880],
      [0.085, 880, 1175],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f0, now + offset);
      osc.frequency.exponentialRampToValueAtTime(f1, now + offset + 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(0.16, now + offset + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08);
      osc.connect(g).connect(master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.09);
    }
  }

  function playChestDing() {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1046.5, now);
    osc.frequency.exponentialRampToValueAtTime(1567.98, now + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  return {
    setEnabled,
    isEnabled: () => enabled,
    update,
    playCastWhoosh,
    playBobberPlop,
    playBiteAlert,
    playChestDing,
    tickReel,
    playCatchChime,
  };
}
