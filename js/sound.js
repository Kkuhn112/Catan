// Small synthesized sound effects: wooden pieces landing on the board.
// Everything is generated with Web Audio at play time, so there are no
// audio files to load.

let ctx = null;
let master = null;
let noiseBuf = null;
let enabled = true;

export function setSoundEnabled(on) {
  enabled = !!on;
}

// Browsers only allow audio after a user gesture; unlock on the first one.
export function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp);
    comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

function ready() {
  return enabled && ctx && ctx.state === 'running';
}

// A resonant knock: a pitched body that drops in pitch, plus a short
// filtered click for the contact.
function knock(at, { freq = 200, drop = 0.5, decay = 0.16, gain = 0.8, click = 1800, clickGain = 0.5, q = 1.2 } = {}) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const og = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(freq * drop, t + decay);
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  og.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  osc.connect(og).connect(master);
  osc.start(t);
  osc.stop(t + decay + 0.02);

  const n = ctx.createBufferSource();
  n.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = click;
  bp.Q.value = q;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(clickGain, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  n.connect(bp).connect(ng).connect(master);
  n.start(t);
  n.stop(t + 0.06);
}

// A soft scrape, like a wooden stick slid into place.
function slide(at, dur) {
  const t = ctx.currentTime + at;
  const n = ctx.createBufferSource();
  n.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(700, t);
  bp.frequency.linearRampToValueAtTime(1500, t + dur);
  bp.Q.value = 2.5;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.16, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(bp).connect(g).connect(master);
  n.start(t);
  n.stop(t + dur + 0.02);
}

// A ship's bell: a struck metal tone made of inharmonic partials that ring
// out at different rates.
function bell(at, { freq = 660, gain = 0.5, ring = 1.8 } = {}) {
  const t = ctx.currentTime + at;
  const partials = [[1, 1, 1], [2.01, 0.55, 0.6], [2.76, 0.35, 0.45], [5.4, 0.18, 0.2], [8.9, 0.08, 0.1]];
  for (const [ratio, amp, life] of partials) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = freq * ratio;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring * life);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + ring * life + 0.05);
  }
  knock(at, { freq: freq * 2, drop: 0.9, decay: 0.03, gain: 0.08, click: 5200, clickGain: 0.22, q: 3 });
}

// A herder's horn: two slightly detuned reeds through a soft filter, with a
// gentle swell and a little vibrato once the note settles.
function horn(at, freq, dur, gain = 0.2) {
  const t = ctx.currentTime + at;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(freq * 2.2, t);
  lp.frequency.linearRampToValueAtTime(freq * 4, t + 0.12);
  lp.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.07);
  g.gain.setValueAtTime(gain, t + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  lp.connect(g).connect(master);
  const vib = ctx.createOscillator();
  const vibAmt = ctx.createGain();
  vib.frequency.value = 5.2;
  vibAmt.gain.setValueAtTime(0, t);
  vibAmt.gain.linearRampToValueAtTime(freq * 0.006, t + dur * 0.6);
  vib.connect(vibAmt);
  for (const detune of [-6, 5]) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    o.detune.value = detune;
    vibAmt.connect(o.frequency);
    o.connect(lp);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  vib.start(t);
  vib.stop(t + dur + 0.05);
}

// A burst of filtered noise, for gunshots.
function burst(at, { dur = 0.18, freq = 900, q = 0.7, gain = 0.6, sweep = 0.3 } = {}) {
  const t = ctx.currentTime + at;
  const n = ctx.createBufferSource();
  n.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq * 4, t);
  f.frequency.exponentialRampToValueAtTime(freq * sweep, t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(master);
  n.start(t);
  n.stop(t + dur + 0.02);
}

const SOUNDS = {
  // Timed to the board animations: roads draw out, buildings drop and land.
  road() {
    slide(0, 0.32);
    knock(0.3, { freq: 380, drop: 0.55, decay: 0.09, gain: 0.45, click: 2400, clickGain: 0.35 });
  },
  settlement() {
    knock(0.27, { freq: 210, drop: 0.5, decay: 0.2, gain: 0.85, click: 1500, clickGain: 0.55 });
    knock(0.4, { freq: 260, drop: 0.6, decay: 0.08, gain: 0.25, click: 2200, clickGain: 0.15 });
  },
  city() {
    knock(0.27, { freq: 150, drop: 0.45, decay: 0.28, gain: 1, click: 1100, clickGain: 0.7 });
    knock(0.4, { freq: 190, drop: 0.55, decay: 0.12, gain: 0.35, click: 1800, clickGain: 0.2 });
    knock(0.5, { freq: 240, drop: 0.6, decay: 0.07, gain: 0.15, click: 2400, clickGain: 0.1 });
  },
  // Your turn: the harbor bell, then a rising horn call (G, C, then a held E).
  turn() {
    bell(0, { freq: 784, gain: 0.42, ring: 1.6 });
    horn(0.22, 392, 0.2);
    horn(0.4, 523.25, 0.2);
    horn(0.58, 659.25, 0.75, 0.22);
  },
  // Building between turns: just the bell, twice, quieter.
  build() {
    bell(0, { freq: 784, gain: 0.3, ring: 1.2 });
    bell(0.26, { freq: 784, gain: 0.2, ring: 1.2 });
  },
  // Clock tick for the last seconds of a timed turn.
  tick() {
    knock(0, { freq: 1300, drop: 0.8, decay: 0.03, gain: 0.12, click: 4200, clickGain: 0.12, q: 4 });
  },
  // Duel: a pistol crack, a quieter one from the other gun, hit and headshot
  // confirmations, getting hit, and the countdown beeps.
  shot() {
    burst(0, { dur: 0.22, freq: 1100, gain: 0.9 });
    knock(0, { freq: 120, drop: 0.4, decay: 0.12, gain: 0.7, click: 3000, clickGain: 0.4 });
  },
  farShot() {
    burst(0, { dur: 0.3, freq: 600, gain: 0.35, sweep: 0.5 });
  },
  hit() {
    knock(0, { freq: 1600, drop: 0.9, decay: 0.05, gain: 0.25, click: 5000, clickGain: 0.2, q: 3 });
  },
  headshot() {
    bell(0, { freq: 1568, gain: 0.25, ring: 0.5 });
    knock(0, { freq: 1800, drop: 0.9, decay: 0.05, gain: 0.25, click: 5000, clickGain: 0.25, q: 3 });
  },
  hurt() {
    knock(0, { freq: 90, drop: 0.5, decay: 0.2, gain: 0.8, click: 400, clickGain: 0.4 });
  },
  beep() {
    bell(0, { freq: 880, gain: 0.18, ring: 0.3 });
  },
  draw() {
    bell(0, { freq: 1175, gain: 0.3, ring: 0.8 });
  },
};

export function play(name) {
  if (!ready() || !SOUNDS[name]) return;
  try {
    SOUNDS[name]();
  } catch {
    /* audio is best-effort */
  }
}
