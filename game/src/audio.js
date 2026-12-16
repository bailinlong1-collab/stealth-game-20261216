// Moonlit Courier — procedural WebAudio: night pad, footsteps, stings.
// No audio files; everything is synthesised so the game plays fully offline.

let ctx = null;
let master = null;
let muted = false;
let padNodes = null;

export function audioReady() { return !!ctx; }
export function isMuted() { return muted; }
export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.9;
  return muted;
}

export function initAudio() {
  if (ctx) {
    // resume() returns a promise; a rejected one must not surface as an
    // unhandled error just because the browser is being cautious.
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);
    startPad();
  } catch {
    // Audio is decoration; the game must run silently rather than not at all.
    ctx = null;
    master = null;
  }
}

function startPad() {
  // Slow-breathing minor pad: two detuned triangles through a lowpass.
  const gain = ctx.createGain(); gain.gain.value = 0.045;
  const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 520;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 160;
  lfo.connect(lfoGain); lfoGain.connect(filter.frequency);
  const oscs = [110, 164.81, 220].map((f, i) => {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.detune.value = i * 4 - 4;
    o.connect(filter); o.start(); return o;
  });
  filter.connect(gain); gain.connect(master);
  lfo.start();
  padNodes = { oscs, gain };
}

function tone(freq, dur, { type = 'sine', vol = 0.15, slide = 0, delay = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(); const g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

function noise(dur, { vol = 0.12, freq = 900, q = 0.8, delay = 0, type = 'bandpass' } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const len = Math.max(1, (dur * ctx.sampleRate) | 0);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t);
}

export const sfx = {
  step(sneak) { noise(0.07, { vol: sneak ? 0.015 : 0.04, freq: sneak ? 500 : 700 }); },
  pebbleThrow() { noise(0.18, { vol: 0.05, freq: 1800, q: 2 }); },
  pebbleLand() { tone(1400, 0.08, { type: 'triangle', vol: 0.08 }); noise(0.06, { vol: 0.06, freq: 2400 }); },
  smoke() { noise(0.7, { vol: 0.14, freq: 600, type: 'lowpass' }); },
  pickup() { tone(880, 0.14, { vol: 0.12 }); tone(1318, 0.22, { vol: 0.12, delay: 0.09 }); },
  key() { tone(1568, 0.12, { type: 'triangle', vol: 0.12 }); tone(2093, 0.2, { type: 'triangle', vol: 0.1, delay: 0.08 }); },
  door() { noise(0.35, { vol: 0.1, freq: 300, type: 'lowpass' }); tone(196, 0.3, { type: 'triangle', vol: 0.08 }); },
  locked() { tone(220, 0.12, { type: 'square', vol: 0.05 }); tone(220, 0.12, { type: 'square', vol: 0.05, delay: 0.14 }); },
  suspicious() { tone(659, 0.16, { type: 'triangle', vol: 0.1, slide: 120 }); },
  alert() { tone(988, 0.28, { type: 'sawtooth', vol: 0.09, slide: -300 }); tone(740, 0.34, { type: 'sawtooth', vol: 0.07, slide: -200, delay: 0.1 }); },
  caught() { tone(392, 0.5, { type: 'triangle', vol: 0.16, slide: -180 }); noise(0.4, { vol: 0.1, freq: 400, type: 'lowpass' }); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.4, { type: 'triangle', vol: 0.12, delay: i * 0.13 })); },
  ui() { tone(740, 0.07, { type: 'triangle', vol: 0.06 }); },
};
