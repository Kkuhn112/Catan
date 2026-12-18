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
  // Clock tick for the last seconds of a timed turn.
  tick() {
    knock(0, { freq: 1300, drop: 0.8, decay: 0.03, gain: 0.12, click: 4200, clickGain: 0.12, q: 4 });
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
