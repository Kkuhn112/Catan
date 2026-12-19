// The duel: a 15-second first-person pistol fight between two players, in a
// walled yard with one crate in the middle. Players are drawn as board-game
// pawns. Plain WebGL, no libraries, so it costs nothing until a duel starts.
//
// This module only runs the scene. The game controller decides who duels,
// carries positions and shots between browsers, and keeps score: one body
// shot takes one of three hit points, a headshot takes all three.

const ARENA = 11; // half the side of the yard
const CRATE = { hx: 1.3, h: 2.1, hz: 1.3 };
const RADIUS = 0.38; // a pawn's footprint
const EYE = 1.52; // eye height, also the centre of the pawn's head
const HEAD_R = 0.27;
const BODY_R = 0.34;
const BODY_TOP = 1.27;
const SPEED = 5.2;
const GRAVITY = 15;
const JUMP = 5;
export const FIRE_MS = 700; // a slow pistol
const SEND_MS = 50;
const SPAWNS = [{ x: 0, z: 9, yaw: 0 }, { x: 0, z: -9, yaw: Math.PI }];
// Mouse: degrees turned per count at sensitivity 1 (the scale most shooters use).
const DEG_PER_COUNT = 0.07;

// ---------------------------------------------------------------------------
// Matrices (column-major, as WebGL wants them)

const m4 = {
  ident: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  },
  persp(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const o = new Float32Array(16);
    o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = (2 * far * near) / (near - far);
    return o;
  },
  T(x, y, z) { const o = m4.ident(); o[12] = x; o[13] = y; o[14] = z; return o; },
  S(x, y, z) { const o = m4.ident(); o[0] = x; o[5] = y; o[10] = z; return o; },
  RY(a) { const o = m4.ident(); const c = Math.cos(a); const s = Math.sin(a); o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o; },
  RX(a) { const o = m4.ident(); const c = Math.cos(a); const s = Math.sin(a); o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o; },
  chain(...ms) { return ms.reduce((a, b) => m4.mul(a, b)); },
  // A box from o to e, `w` thick: tracers.
  beam(o, e, w) {
    const d = [e[0] - o[0], e[1] - o[1], e[2] - o[2]];
    const len = Math.hypot(...d) || 1e-6;
    const z = d.map((v) => v / len);
    let x = [z[2], 0, -z[0]];
    const xl = Math.hypot(...x);
    x = xl < 1e-4 ? [1, 0, 0] : x.map((v) => v / xl);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const m = new Float32Array([x[0] * w, x[1] * w, x[2] * w, 0, y[0] * w, y[1] * w, y[2] * w, 0,
      z[0] * len, z[1] * len, z[2] * len, 0, (o[0] + e[0]) / 2, (o[1] + e[1]) / 2, (o[2] + e[2]) / 2, 1]);
    return m;
  },
};

function viewMatrix(eye, yaw, pitch) {
  return m4.chain(m4.RX(-pitch), m4.RY(-yaw), m4.T(-eye[0], -eye[1], -eye[2]));
}

function lookDir(yaw, pitch) {
  return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}

// ---------------------------------------------------------------------------
// Meshes: interleaved position + normal, drawn as triangles.

function cubeMesh() {
  // Unit cube centred on the origin.
  const faces = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const out = [];
  for (const [n, u, v] of faces) {
    const corner = (a, b) => [0, 1, 2].map((i) => n[i] * 0.5 + u[i] * a * 0.5 + v[i] * b * 0.5);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) out.push(...corner(a, b), ...n);
  }
  return new Float32Array(out);
}

// A surface of revolution around the y axis from a (radius, height) profile.
function lathe(profile, seg = 22) {
  const out = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const [r0, y0] = profile[i];
    const [r1, y1] = profile[i + 1];
    let nr = y1 - y0;
    let ny = -(r1 - r0);
    const nl = Math.hypot(nr, ny) || 1;
    nr /= nl; ny /= nl;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2;
      const a1 = ((k + 1) / seg) * Math.PI * 2;
      const v = (r, y, a) => [r * Math.cos(a), y, r * Math.sin(a), nr * Math.cos(a), ny, nr * Math.sin(a)];
      const p00 = v(r0, y0, a0); const p01 = v(r0, y0, a1);
      const p10 = v(r1, y1, a0); const p11 = v(r1, y1, a1);
      out.push(...p00, ...p10, ...p11, ...p00, ...p11, ...p01);
    }
  }
  return new Float32Array(out);
}

// A classic board-game pawn: a flared base, a tapering body, a collar and a
// round head. Its head is the headshot zone.
function pawnProfile() {
  const p = [[0, 0], [0.47, 0], [0.5, 0.05], [0.47, 0.13], [0.37, 0.2], [0.3, 0.36], [0.24, 0.62], [0.2, 0.9],
    [0.18, 1.08], [0.27, 1.12], [0.29, 1.16], [0.26, 1.2], [0.15, 1.23], [0.12, 1.28]];
  const start = Math.asin((1.28 - EYE) / 0.25);
  for (let i = 1; i <= 14; i++) {
    const a = start + (Math.PI / 2 - start) * (i / 14);
    p.push([Math.max(0, 0.25 * Math.cos(a)), EYE + 0.25 * Math.sin(a)]);
  }
  return p;
}

// ---------------------------------------------------------------------------
// Rendering

const VS = `attribute vec3 aP; attribute vec3 aN;
uniform mat4 uVP; uniform mat4 uM;
varying vec3 vN; varying vec3 vW;
void main() { vec4 w = uM * vec4(aP, 1.0); vW = w.xyz; vN = mat3(uM) * aN; gl_Position = uVP * w; }`;

const FS = `precision mediump float;
varying vec3 vN; varying vec3 vW;
uniform vec3 uC; uniform vec3 uEye; uniform vec3 uFog;
uniform float uGrid; uniform float uEmit; uniform float uSpec;
void main() {
  vec3 n = normalize(vN);
  vec3 l = normalize(vec3(0.45, 1.0, 0.3));
  float diff = max(dot(n, l), 0.0);
  vec3 c = uC * (0.42 + 0.22 * (n.y * 0.5 + 0.5) + 0.55 * diff);
  if (uGrid > 0.5) {
    vec2 g = floor(vW.xz / 2.0);
    c *= 0.94 + 0.06 * mod(g.x + g.y, 2.0);
    vec2 f = abs(fract(vW.xz / 2.0) - 0.5);
    c *= 1.0 - 0.07 * smoothstep(0.475, 0.49, max(f.x, f.y));
  }
  vec3 v = normalize(uEye - vW);
  c += uSpec * pow(max(dot(n, normalize(l + v)), 0.0), 36.0);
  c = mix(c, uC, uEmit);
  float d = length(vW - uEye);
  c = mix(c, uFog, smoothstep(22.0, 48.0, d) * 0.7);
  gl_FragColor = vec4(c, 1.0);
}`;

function hexRgb(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function makeRenderer(canvas) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
  if (!gl) return null;
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const loc = {};
  for (const u of ['uVP', 'uM', 'uC', 'uEye', 'uFog', 'uGrid', 'uEmit', 'uSpec']) loc[u] = gl.getUniformLocation(prog, u);
  const aP = gl.getAttribLocation(prog, 'aP');
  const aN = gl.getAttribLocation(prog, 'aN');
  const meshes = {};
  const add = (name, data) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    meshes[name] = { buf, count: data.length / 6 };
  };
  add('cube', cubeMesh());
  add('pawn', lathe(pawnProfile()));
  add('disc', lathe([[1, 0], [0, 0]], 20));
  gl.enable(gl.DEPTH_TEST);
  gl.enableVertexAttribArray(aP);
  gl.enableVertexAttribArray(aN);
  const fog = [0.8, 0.87, 0.9];

  return {
    gl,
    frame(vp, eye) {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...fog, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.camera(vp, eye);
    },
    camera(vp, eye) {
      gl.uniformMatrix4fv(loc.uVP, false, vp);
      gl.uniform3fv(loc.uEye, eye);
      gl.uniform3fv(loc.uFog, fog);
    },
    clearDepth() { gl.clear(gl.DEPTH_BUFFER_BIT); },
    draw(mesh, model, color, { grid = 0, emit = 0, spec = 0 } = {}) {
      const m = meshes[mesh];
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
      gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 24, 12);
      gl.uniformMatrix4fv(loc.uM, false, model);
      gl.uniform3fv(loc.uC, color);
      gl.uniform1f(loc.uGrid, grid);
      gl.uniform1f(loc.uEmit, emit);
      gl.uniform1f(loc.uSpec, spec);
      gl.drawArrays(gl.TRIANGLES, 0, m.count);
    },
    aspect: () => (canvas.clientWidth || 1) / (canvas.clientHeight || 1),
  };
}

// ---------------------------------------------------------------------------
// Collision and shots

function collide(p) {
  const lim = ARENA - RADIUS;
  p.x = Math.max(-lim, Math.min(lim, p.x));
  p.z = Math.max(-lim, Math.min(lim, p.z));
  const cx = Math.max(-CRATE.hx, Math.min(CRATE.hx, p.x));
  const cz = Math.max(-CRATE.hz, Math.min(CRATE.hz, p.z));
  const dx = p.x - cx;
  const dz = p.z - cz;
  const d = Math.hypot(dx, dz);
  if (d >= RADIUS || p.y >= CRATE.h) return;
  if (d > 1e-6) {
    p.x = cx + (dx / d) * RADIUS;
    p.z = cz + (dz / d) * RADIUS;
  } else if (CRATE.hx - Math.abs(p.x) < CRATE.hz - Math.abs(p.z)) {
    p.x = Math.sign(p.x || 1) * (CRATE.hx + RADIUS);
  } else {
    p.z = Math.sign(p.z || 1) * (CRATE.hz + RADIUS);
  }
}

// Ray against an axis-aligned box; returns the entry distance or Infinity.
function rayBox(o, d, min, max) {
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return Infinity;
      continue;
    }
    let a = (min[i] - o[i]) / d[i];
    let b = (max[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return Infinity;
  }
  return t0;
}

function raySphere(o, d, c, r) {
  const ox = o[0] - c[0]; const oy = o[1] - c[1]; const oz = o[2] - c[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const q = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - q;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : Infinity;
}

// Ray against an upright cylinder standing at (x, y0, z).
function rayCylinder(o, d, x, y0, z, r, h) {
  const ox = o[0] - x; const oz = o[2] - z;
  const a = d[0] * d[0] + d[2] * d[2];
  if (a < 1e-9) return Infinity;
  const b = ox * d[0] + oz * d[2];
  const c = ox * ox + oz * oz - r * r;
  const disc = b * b - a * c;
  if (disc < 0) return Infinity;
  const t = (-b - Math.sqrt(disc)) / a;
  if (t <= 0) return Infinity;
  const y = o[1] + d[1] * t;
  return y >= y0 && y <= y0 + h ? t : Infinity;
}

const crateHit = (o, d) => rayBox(o, d, [-CRATE.hx, 0, -CRATE.hz], [CRATE.hx, CRATE.h, CRATE.hz]);

function wallHit(o, d) {
  // Distance to the floor or the yard walls (always hit something).
  let t = rayBox(o, d, [-ARENA, -1, -ARENA], [ARENA, 40, ARENA]);
  if (!Number.isFinite(t)) t = 0;
  // From inside the box rayBox returns 0: find the exit instead.
  let best = 60;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) continue;
    const lo = i === 1 ? 0 : -ARENA;
    const hi = i === 1 ? 40 : ARENA;
    const tt = ((d[i] > 0 ? hi : lo) - o[i]) / d[i];
    if (tt > 0) best = Math.min(best, tt);
  }
  return best;
}

/** Fire from `o` along `d` at a pawn standing at `target`. */
function traceShot(o, d, target) {
  const tWall = Math.min(wallHit(o, d), crateHit(o, d));
  let part = null;
  let t = tWall;
  if (target && target.alive) {
    const th = raySphere(o, d, [target.x, target.y + EYE, target.z], HEAD_R);
    const tb = rayCylinder(o, d, target.x, target.y, target.z, BODY_R, BODY_TOP);
    if (th < t && th <= tb) { t = th; part = 'head'; } else if (tb < t) { t = tb; part = 'body'; }
  }
  return { part, end: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] };
}

function canSee(a, b) {
  const o = [a.x, a.y + EYE, a.z];
  const e = [b.x, b.y + 0.9, b.z];
  const d = [e[0] - o[0], e[1] - o[1], e[2] - o[2]];
  const len = Math.hypot(...d);
  const n = d.map((v) => v / len);
  return crateHit(o, n) > len;
}

const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

// ---------------------------------------------------------------------------
// The scene

/**
 * Open a duel.
 *  seats: [a, b] player seats; a spawns at one end, b at the other.
 *  people: { [seat]: { name, color } }
 *  me: your seat, or null to watch.
 *  bot: a seat this browser plays for (a computer, or an absent player).
 *  startAt: when the countdown starts, in this browser's Date.now().
 *  send(msg): { type: 'pos', seat, s } or { type: 'shot', by, o, e, part }.
 */
export function openDuel(opts) {
  const { seats, people, me, bot } = opts;
  const startAt = opts.startAt;
  const fightAt = startAt + opts.countdownMs;
  const endAt = fightAt + opts.fightMs;
  let sens = opts.sens;
  const watching = me === null || me === undefined;

  const el = document.createElement('div');
  el.className = 'duel';
  const foeOf = (seat) => (seat === seats[0] ? seats[1] : seats[0]);
  const card = (seat) => `<div class="duel-card" data-seat="${seat}" style="--pc:${people[seat].color}">
    <span class="duel-name">${escapeHtml(people[seat].name)}${seat === me ? ' <small>(you)</small>' : ''}</span>
    <span class="duel-hp">${'<i></i>'.repeat(3)}</span></div>`;
  const left = watching ? seats[0] : me;
  el.innerHTML = `<canvas></canvas>
    <div class="duel-top">${card(left)}<div class="duel-clock">0:15</div>${card(foeOf(left))}</div>
    <div class="duel-cross"></div><div class="duel-hitmark"></div><div class="duel-hurt"></div>
    <div class="duel-big"></div>
    <div class="duel-lock" hidden><b>Click to aim</b><span>Your mouse is captured until the duel ends. Esc releases it.</span></div>
    <div class="duel-help"></div>`;
  document.body.appendChild(el);
  const canvas = el.querySelector('canvas');
  const big = el.querySelector('.duel-big');
  const clock = el.querySelector('.duel-clock');
  const help = el.querySelector('.duel-help');
  const lockNote = el.querySelector('.duel-lock');
  const hitmark = el.querySelector('.duel-hitmark');
  const hurt = el.querySelector('.duel-hurt');
  if (watching) el.classList.add('watching');

  let r = null;
  try { r = makeRenderer(canvas); } catch (e) { console.error(e); }
  if (!r) big.innerHTML = '<span class="small">This browser can’t show the duel (WebGL is off).</span>';

  // Pawns. Ones this browser controls move from input or the bot; the rest
  // follow positions sent over the network.
  const pawns = {};
  seats.forEach((seat, i) => {
    const sp = SPAWNS[i];
    pawns[seat] = { seat, x: sp.x, y: 0, z: sp.z, yaw: sp.yaw, pitch: 0, vy: 0, hp: 3, alive: true, fall: 0,
      target: null, color: hexRgb(people[seat].color), local: seat === me || seat === bot };
  });
  const mine = watching ? null : pawns[me];
  const keys = new Set();
  let lastShot = -1e9;
  let recoil = 0;
  let flash = 0;
  const tracers = [];
  let lastSend = 0;
  let view = 0; // spectators: 0 orbit, 1 or 2 a duelist's eyes
  let finished = false;
  let closed = false;
  let raf = 0;
  let dragLook = false;
  const botBrain = bot !== null && bot !== undefined ? { seen: 0, react: 0.45, nextWp: 0, wp: null, strafe: 1 } : null;

  const setHelp = () => {
    help.innerHTML = watching
      ? `Watching · <kbd>1</kbd> <kbd>2</kbd> a duelist’s view · <kbd>0</kbd> overview`
      : `<kbd>W A S D</kbd> move · <kbd>Space</kbd> jump · <kbd>Click</kbd> shoot · Sensitivity <b>${sens.toFixed(2)}</b> <kbd>[</kbd> <kbd>]</kbd>`;
  };
  setHelp();

  // --- input ---
  const locked = () => document.pointerLockElement === canvas;
  const requestLock = () => {
    if (watching || finished) return;
    try {
      const p = canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { try { canvas.requestPointerLock(); } catch { dragLook = true; } });
    } catch {
      try { canvas.requestPointerLock(); } catch { dragLook = true; }
    }
  };
  const turn = (dx, dy) => {
    if (!mine || !mine.alive) return;
    const k = (sens * DEG_PER_COUNT * Math.PI) / 180;
    mine.yaw -= dx * k;
    mine.pitch = Math.max(-1.45, Math.min(1.45, mine.pitch - dy * k));
  };
  let downAt = null;
  const onMouseMove = (e) => {
    if (locked()) turn(e.movementX, e.movementY);
    else if (dragLook && downAt) turn(e.movementX, e.movementY);
  };
  const onMouseDown = (e) => {
    if (watching || e.button !== 0) return;
    if (locked()) { fire(); return; }
    if (dragLook) { downAt = { x: e.clientX, y: e.clientY }; return; }
    requestLock();
  };
  const onMouseUp = (e) => {
    if (dragLook && downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 4) fire();
    downAt = null;
  };
  const onLockChange = () => { lockNote.hidden = watching || locked() || finished || dragLook; };
  const onLockError = () => { dragLook = true; onLockChange(); };
  const onKey = (e) => {
    const down = e.type === 'keydown';
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (down && (k === '[' || k === ']') && !watching) {
      sens = Math.round(Math.max(0.05, Math.min(5, sens + (k === ']' ? 0.05 : -0.05))) * 100) / 100;
      if (opts.onSens) opts.onSens(sens);
      setHelp();
    }
    if (down && watching && ['0', '1', '2'].includes(k)) view = Number(k);
    if (down) keys.add(k); else keys.delete(k);
    // Keep the board game's shortcuts and page scrolling out of the duel.
    e.stopPropagation();
    if (k !== 'Escape' && k !== 'F5' && !e.ctrlKey && !e.metaKey) e.preventDefault();
  };
  const onBlur = () => keys.clear();
  canvas.addEventListener('mousedown', onMouseDown);
  el.addEventListener('mousedown', (e) => { if (e.target !== canvas) onMouseDown(e); });
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onLockChange);
  document.addEventListener('pointerlockerror', onLockError);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', onBlur);
  onLockChange();

  const now = () => Date.now();
  const fighting = () => !finished && now() >= fightAt && now() < endAt;

  function shoot(p, dir) {
    const o = [p.x, p.y + EYE, p.z];
    const foe = pawns[foeOf(p.seat)];
    const { part, end } = traceShot(o, dir, foe);
    // Tracers start at the gun, a little right of and below the eye.
    const right = [Math.cos(p.yaw), 0, -Math.sin(p.yaw)];
    const g = [o[0] + right[0] * 0.25, o[1] - 0.25, o[2] + right[2] * 0.25];
    tracers.push({ o: g, e: end, at: performance.now() });
    opts.send({ type: 'shot', by: p.seat, o: g, e: end, part });
    return part;
  }

  function fire() {
    if (!mine || !mine.alive || !fighting()) return;
    const t = performance.now();
    if (t - lastShot < FIRE_MS) return;
    lastShot = t;
    recoil = 1;
    flash = t;
    opts.sound('shot');
    const part = shoot(mine, lookDir(mine.yaw, mine.pitch));
    if (part) showHit(part);
  }

  function showHit(part) {
    hitmark.className = `duel-hitmark on ${part}`;
    void hitmark.offsetWidth;
    hitmark.className = `duel-hitmark show ${part}`;
    opts.sound(part === 'head' ? 'headshot' : 'hit');
  }

  // --- simulation ---
  function movePawn(p, dt, wish) {
    const f = [-Math.sin(p.yaw), -Math.cos(p.yaw)];
    const rt = [Math.cos(p.yaw), -Math.sin(p.yaw)];
    let mx = f[0] * wish.f + rt[0] * wish.r;
    let mz = f[1] * wish.f + rt[1] * wish.r;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    p.x += mx * SPEED * (wish.speed || 1) * dt;
    p.z += mz * SPEED * (wish.speed || 1) * dt;
    if (wish.jump && p.y <= 0) p.vy = JUMP;
    p.vy -= GRAVITY * dt;
    p.y = Math.max(0, p.y + p.vy * dt);
    if (p.y === 0) p.vy = Math.min(0, p.vy);
    collide(p);
  }

  function stepBot(p, dt) {
    const foe = pawns[foeOf(p.seat)];
    const b = botBrain;
    const t = now();
    const see = foe.alive && canSee(p, foe);
    // Turn to face the other duelist, a little slowly.
    const want = Math.atan2(-(foe.x - p.x), -(foe.z - p.z));
    p.yaw += angleDiff(want, p.yaw) * Math.min(1, dt * 6);
    const dist = Math.hypot(foe.x - p.x, foe.z - p.z);
    p.pitch += (Math.atan2(foe.y + 1.0 - (p.y + EYE), dist) - p.pitch) * Math.min(1, dt * 6);
    // Move: circle the crate towards the other side, strafe once in sight.
    if (!b.wp || t > b.nextWp || Math.hypot(b.wp[0] - p.x, b.wp[1] - p.z) < 0.6) {
      const around = Math.atan2(foe.x, foe.z) + (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.9);
      const rad = 4 + Math.random() * 4;
      b.wp = [Math.sin(around) * rad, Math.cos(around) * rad];
      b.nextWp = t + 1100 + Math.random() * 1200;
      b.strafe = Math.random() < 0.5 ? -1 : 1;
    }
    let wish = { f: 0, r: 0, speed: 0.85 };
    if (see) {
      wish = { f: 0, r: b.strafe, speed: 0.6 };
    } else {
      const dx = b.wp[0] - p.x;
      const dz = b.wp[1] - p.z;
      // Into the pawn's own frame.
      const f = -Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz;
      const rr = Math.cos(p.yaw) * dx - Math.sin(p.yaw) * dz;
      const l = Math.hypot(f, rr) || 1;
      wish = { f: f / l, r: rr / l, speed: 0.85 };
    }
    if (fighting()) movePawn(p, dt, wish);
    // Shoot after a human-ish reaction time, with some spread.
    if (see && fighting()) {
      b.seen += dt;
      if (b.seen > b.react && t - (b.last || 0) > FIRE_MS + 100 + Math.random() * 300) {
        b.last = t;
        const aimY = Math.random() < 0.2 ? foe.y + EYE : foe.y + 0.75;
        const dx = foe.x - p.x; const dz = foe.z - p.z; const dy = aimY - (p.y + EYE);
        const yaw = Math.atan2(-dx, -dz) + gauss() * 0.065;
        const pitch = Math.atan2(dy, Math.hypot(dx, dz)) + gauss() * 0.05;
        opts.sound('farShot');
        shoot(p, lookDir(yaw, pitch));
      }
    } else {
      b.seen = 0;
      b.react = 0.45 + Math.random() * 0.35;
    }
  }

  function step(dt) {
    if (mine && mine.alive) {
      const wish = {
        f: (keys.has('w') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('s') || keys.has('ArrowDown') ? 1 : 0),
        r: (keys.has('d') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('a') || keys.has('ArrowLeft') ? 1 : 0),
        jump: keys.has(' '),
      };
      if (fighting()) movePawn(mine, dt, wish);
    }
    if (botBrain && pawns[bot].alive) stepBot(pawns[bot], dt);
    for (const p of Object.values(pawns)) {
      if (!p.alive) p.fall = Math.min(1, p.fall + dt * 3);
      if (p.local || !p.target) continue;
      const k = Math.min(1, dt * 14);
      const [x, z, yaw, pitch, y] = p.target;
      p.x += (x - p.x) * k; p.z += (z - p.z) * k; p.y += (y - p.y) * k;
      p.yaw += angleDiff(yaw, p.yaw) * k;
      p.pitch += (pitch - p.pitch) * k;
    }
    const t = performance.now();
    if (t - lastSend > SEND_MS) {
      lastSend = t;
      for (const p of Object.values(pawns)) {
        if (p.local) opts.send({ type: 'pos', seat: p.seat, s: [p.x, p.z, p.yaw, p.pitch, p.y].map((v) => Math.round(v * 1000) / 1000) });
      }
    }
    recoil = Math.max(0, recoil - dt * 6);
  }

  // --- drawing ---
  const C = {
    floor: hexRgb('#e7dcc3'), wall: hexRgb('#c4ad8a'), crate: hexRgb('#9a7048'), crateEdge: hexRgb('#6f4d2f'),
    shadow: hexRgb('#9d907a'), gun: hexRgb('#2d2a27'), tracer: hexRgb('#ffe7a3'), flash: hexRgb('#fff1b8'),
  };

  function drawWorld() {
    r.draw('cube', m4.chain(m4.T(0, -0.05, 0), m4.S(ARENA * 2, 0.1, ARENA * 2)), C.floor, { grid: 1 });
    for (const [x, z, sx, sz] of [[0, ARENA + 0.25, ARENA * 2 + 1, 0.5], [0, -ARENA - 0.25, ARENA * 2 + 1, 0.5],
      [ARENA + 0.25, 0, 0.5, ARENA * 2], [-ARENA - 0.25, 0, 0.5, ARENA * 2]]) {
      r.draw('cube', m4.chain(m4.T(x, 1.1, z), m4.S(sx, 2.2, sz)), C.wall);
    }
    // The crate, with darker battens on its edges.
    r.draw('cube', m4.chain(m4.T(0, CRATE.h / 2, 0), m4.S(CRATE.hx * 2, CRATE.h, CRATE.hz * 2)), C.crate);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        r.draw('cube', m4.chain(m4.T(sx * (CRATE.hx - 0.06), CRATE.h / 2, sz * (CRATE.hz - 0.06)), m4.S(0.16, CRATE.h + 0.02, 0.16)), C.crateEdge);
      }
      r.draw('cube', m4.chain(m4.T(sx * (CRATE.hx - 0.06), CRATE.h - 0.06, 0), m4.S(0.16, 0.16, CRATE.hz * 2)), C.crateEdge);
      r.draw('cube', m4.chain(m4.T(0, CRATE.h - 0.06, sx * (CRATE.hz - 0.06)), m4.S(CRATE.hx * 2, 0.16, 0.16)), C.crateEdge);
    }
  }

  function drawPawn(p) {
    r.draw('disc', m4.chain(m4.T(p.x, 0.01, p.z), m4.S(0.55, 1, 0.55)), C.shadow);
    const base = m4.chain(m4.T(p.x, p.y, p.z), m4.RY(p.yaw), m4.RX(-p.fall * Math.PI / 2));
    r.draw('pawn', base, p.color, { spec: 0.35 });
    if (p.alive) {
      // Their pistol shows where they are looking.
      const gun = m4.chain(m4.T(p.x, p.y + 1.0, p.z), m4.RY(p.yaw), m4.RX(p.pitch), m4.T(0.22, 0, -0.38));
      r.draw('cube', m4.chain(gun, m4.S(0.08, 0.09, 0.36)), C.gun);
      r.draw('cube', m4.chain(gun, m4.T(0, -0.1, 0.1), m4.RX(-0.25), m4.S(0.07, 0.18, 0.09)), C.gun);
    }
  }

  function drawTracers(t) {
    for (let i = tracers.length - 1; i >= 0; i--) {
      const age = (t - tracers[i].at) / 160;
      if (age >= 1) { tracers.splice(i, 1); continue; }
      r.draw('cube', m4.beam(tracers[i].o, tracers[i].e, 0.035 * (1 - age)), C.tracer, { emit: 1 });
    }
  }

  function drawViewModel(p, t) {
    r.clearDepth();
    r.camera(m4.persp(1.1, r.aspect(), 0.01, 10), [0, 0, 0]);
    const kick = recoil * recoil;
    const bob = Math.sin(t / 140) * (keys.size ? 0.006 : 0.002);
    const gun = m4.chain(m4.T(0.17, -0.16 + bob + kick * 0.015, -0.44 + kick * 0.05), m4.RY(0.06), m4.RX(kick * 0.3));
    r.draw('cube', m4.chain(gun, m4.S(0.042, 0.05, 0.21)), C.gun, { spec: 0.4 });
    r.draw('cube', m4.chain(gun, m4.T(0, 0.028, 0.01), m4.S(0.018, 0.008, 0.17)), p.color, { emit: 0.3 });
    r.draw('cube', m4.chain(gun, m4.T(0, -0.07, 0.07), m4.RX(-0.28), m4.S(0.038, 0.11, 0.055)), C.gun);
    if (t - flash < 55) r.draw('cube', m4.chain(gun, m4.T(0, 0.005, -0.13), m4.S(0.06, 0.06, 0.06)), C.flash, { emit: 1 });
  }

  function camera(t) {
    if (mine) return { eye: [mine.x, mine.y + EYE - (mine.alive ? 0 : mine.fall * 1.2), mine.z], yaw: mine.yaw, pitch: mine.pitch };
    if (view === 1 || view === 2) {
      const p = pawns[seats[view - 1]];
      return { eye: [p.x, p.y + EYE, p.z], yaw: p.yaw, pitch: p.pitch, pov: p };
    }
    const a = t / 9000;
    const eye = [Math.sin(a) * 15, 10, Math.cos(a) * 15];
    return { eye, yaw: a, pitch: -Math.atan2(10 - 1, 15) };
  }

  function render() {
    if (!r) return;
    const t = performance.now();
    const cam = camera(t);
    const proj = m4.persp(watching && !cam.pov ? 0.9 : 1.25, r.aspect(), 0.05, 80);
    r.frame(m4.mul(proj, viewMatrix(cam.eye, cam.yaw, cam.pitch)), cam.eye);
    drawWorld();
    for (const p of Object.values(pawns)) if (p !== mine && p !== cam.pov) drawPawn(p);
    drawTracers(t);
    if (mine && mine.alive) drawViewModel(mine, t);
  }

  function hud() {
    const t = now();
    if (finished) return;
    if (t < fightAt) {
      const n = Math.ceil((fightAt - t) / 1000);
      if (big.dataset.n !== String(n)) { big.dataset.n = String(n); big.textContent = n; opts.sound('beep'); }
    } else if (t < fightAt + 900) {
      if (big.dataset.n !== 'go') { big.dataset.n = 'go'; big.textContent = 'Draw!'; opts.sound('draw'); }
    } else if (big.dataset.n !== '') { big.dataset.n = ''; big.textContent = ''; }
    const left = Math.max(0, Math.min(opts.fightMs, endAt - Math.max(t, fightAt)));
    const sec = Math.ceil(left / 1000);
    clock.textContent = `0:${String(sec).padStart(2, '0')}`;
    clock.classList.toggle('low', t >= fightAt && sec <= 5);
    // Give up waiting if the result never arrives (the host left).
    if (t > endAt + 6000) close();
  }

  let prev = performance.now();
  function loop() {
    if (closed) return;
    const t = performance.now();
    const dt = Math.min(0.05, (t - prev) / 1000);
    prev = t;
    step(dt);
    render();
    hud();
    raf = requestAnimationFrame(loop);
  }
  raf = requestAnimationFrame(loop);

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    if (locked()) document.exitPointerLock();
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('pointerlockchange', onLockChange);
    document.removeEventListener('pointerlockerror', onLockError);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', onBlur);
    if (r) { const ext = r.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
    el.remove();
    if (opts.onClose) opts.onClose();
  }

  const handle = {
    id: opts.id,
    /** A position for a pawn this browser does not control. */
    remote(seat, s) {
      const p = pawns[seat];
      if (!p || p.local || !Array.isArray(s) || s.length < 5 || !s.every(Number.isFinite)) return;
      p.target = s;
      if (!p.seen) { p.seen = true; [p.x, p.z, p.yaw, p.pitch, p.y] = s; }
    },
    /** A shot fired from another browser (or by the host's bot). */
    shot(by, o, e) {
      if (!pawns[by] || pawns[by].local) return;
      if (![o, e].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))) return;
      tracers.push({ o, e, at: performance.now() });
      opts.sound('farShot');
    },
    /** Hit points from whoever keeps score. */
    hp(map, part) {
      for (const seat of seats) {
        const p = pawns[seat];
        const n = Math.max(0, Math.min(3, Number(map[seat])));
        if (!Number.isFinite(n)) continue;
        if (n < p.hp && p === mine) {
          hurt.className = 'duel-hurt';
          void hurt.offsetWidth;
          hurt.className = 'duel-hurt show';
          opts.sound('hurt');
        } else if (n < p.hp && watching) opts.sound(part === 'head' ? 'headshot' : 'hit');
        p.hp = n;
        p.alive = n > 0;
        const pips = el.querySelectorAll(`.duel-card[data-seat="${seat}"] .duel-hp i`);
        pips.forEach((pip, i) => pip.classList.toggle('gone', i >= n));
      }
    },
    /** The result: show it for a moment, then close. */
    finish(text) {
      if (finished || closed) return;
      finished = true;
      if (locked()) document.exitPointerLock();
      lockNote.hidden = true;
      big.dataset.n = 'end';
      big.innerHTML = `<span class="duel-result">${text}</span>`;
      setTimeout(close, 2600);
    },
    close,
    get closed() { return closed; },
    // For tests: a look at the scene without the mouse.
    debug: { pawns, fire, turn, keys },
  };
  if (/[?&]debug\b/.test(location.search)) window.__duel = handle;
  return handle;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
