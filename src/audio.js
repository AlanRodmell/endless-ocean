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
  let enginePulse=null, eventNoise=null, washGain=null, washFilter=null;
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

    const noiseBuf = makeNoiseBuffer(ctx, 12);
    eventNoise=makeNoiseBuffer(ctx,4);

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
    windSrc.start(0,3.1);
    const wash=ctx.createBufferSource();wash.buffer=noiseBuf;wash.loop=true;washFilter=ctx.createBiquadFilter();washFilter.type='bandpass';washFilter.frequency.value=520;washFilter.Q.value=0.7;washGain=ctx.createGain();washGain.gain.value=0;wash.connect(washFilter).connect(washGain).connect(master);wash.start(0,6.2);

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
    rainSrc.start(0,8.2);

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
    enginePulse=ctx.createGain();enginePulse.gain.value=0.75;
    engineLfo.connect(lfoGain).connect(enginePulse.gain);

    engineOsc.connect(engFilter).connect(enginePulse).connect(engineGain).connect(master);
    engineOsc.start();
    engineLfo.start();
  }

  function triggerSplash(intensity) {
    if (!ctx || !enabled) return;
    const now = ctx.currentTime;
    const osc = ctx.createBufferSource();
    osc.buffer = eventNoise;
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
    const energy=Math.min(1,Math.sqrt(Math.max(0,amp)/10));
    const swellPulse=0.8+0.12*Math.sin(now*0.45)+0.08*Math.sin(now*0.71);
    surfFilter.frequency.setTargetAtTime(180+energy*650*swellPulse,now,0.35);
    surfGain.gain.setTargetAtTime(0.08+energy*0.24,now,0.35);
    const wash=Math.min(1,Math.abs(boatState.vy)*0.24+Math.abs(boatState.vr)*0.8+boatState.slam*0.5+(boatState.deckWash||0)*0.65);
    washGain.gain.setTargetAtTime(wash*0.22,now,0.18);
    washFilter.frequency.setTargetAtTime(350+wash*800,now,0.25);

    // Wind
    windFilter.frequency.setTargetAtTime(320 + wind * 260, now, 0.25);
    windGain.gain.setTargetAtTime(Math.min(0.24,0.025+wind*0.055)*(0.85+0.15*Math.sin(now*0.81)), now, 0.25);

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

  function thunder(){
    if(!ctx||!enabled)return;const t=ctx.currentTime;
    const s=ctx.createBufferSource();s.buffer=eventNoise;
    const f=ctx.createBiquadFilter();f.type="lowpass";f.frequency.setValueAtTime(210,t);f.frequency.exponentialRampToValueAtTime(45,t+3.4);
    const g=ctx.createGain();g.gain.setValueAtTime(0.001,t);g.gain.linearRampToValueAtTime(0.23,t+0.18);g.gain.exponentialRampToValueAtTime(0.001,t+3.8);
    s.connect(f).connect(g).connect(master);s.start();s.stop(t+3.9);
  }
  return {setEnabled,isEnabled:()=>enabled,update,thunder};
}
