// SVG board renderer. Pure string output so it works the same in the setup
// preview and in the live game.

import { hexCorners } from './board.js';
import { PIPS, RESOURCE_INFO } from './constants.js';
import { iconGroup } from './icons.js';

const S = 100; // pixels per hex radius
const TERRAIN_FILL = {
  forest: ['#4d7f55', '#36603f'],
  hills: ['#c97a4f', '#a65a36'],
  pasture: ['#a3c46e', '#7fa552'],
  fields: ['#e4bf55', '#cf9f35'],
  mountains: ['#8f939c', '#6b6f79'],
  desert: ['#e3cf9f', '#cdb47e'],
  lake: ['#6db4bf', '#3e8695'],
  gold: ['#f0cf5a', '#b98a1f'],
};

const pts = (arr) => arr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
const hexPoints = (scale = 1) => pts(hexCorners(0, 0, S * scale));

function seeded(id) {
  let a = (id + 1) * 2654435761 >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Spots on a tile that stay clear of the number token.
const SPOTS = [
  [-36, -48], [0, -64], [36, -48], [-62, -12], [62, -12],
  [-52, 30], [52, 30], [-22, 62], [22, 62], [-18, -40], [18, -40],
];

function pickSpots(rand, n) {
  const order = SPOTS.map((s, i) => ({ s, k: rand() + (i % 3) * 0.05 })).sort((a, b) => a.k - b.k);
  return order.slice(0, n).map((o) => o.s).sort((a, b) => a[1] - b[1]);
}

function tree(x, y, k) {
  return `<g transform="translate(${x} ${y}) scale(${k})">
    <rect x="-1.6" y="9" width="3.2" height="6" fill="#4a3424"/>
    <path d="M0-17 10 0H5l9 11H-14l9-11h-5z" fill="#2b5133"/>
    <path d="M0-17 10 0H5l9 11H0z" fill="#22432a"/>
  </g>`;
}

function mound(x, y, k) {
  return `<g transform="translate(${x} ${y}) scale(${k})">
    <path d="M-24 10C-18-8-6-14 0-14S18-8 24 10z" fill="#a95b37"/>
    <path d="M0-14C6-14 18-8 24 10H6C8 0 5-9 0-14z" fill="#934b2c"/>
    <path d="M-12 1h8M-6 5h8M-16 6h6" stroke="#d99069" stroke-width="2" stroke-linecap="round"/>
  </g>`;
}

function sheep(x, y, k, flip) {
  return `<g transform="translate(${x} ${y}) scale(${flip ? -k : k} ${k})">
    <path d="M-5 5v5M4 5v5" stroke="#3a3833" stroke-width="2" stroke-linecap="round"/>
    <ellipse cx="0" cy="0" rx="10" ry="7" fill="#f6f2e7"/>
    <ellipse cx="11" cy="-3" rx="4" ry="3.4" fill="#3a3833"/>
  </g>`;
}

function tuft(x, y) {
  return `<path d="M${x - 5} ${y}l2-7M${x} ${y}v-9M${x + 5} ${y}l-2-7" stroke="#6b9446" stroke-width="2" stroke-linecap="round" fill="none"/>`;
}

function peak(x, y, k) {
  return `<g transform="translate(${x} ${y}) scale(${k})">
    <path d="M-24 14-3-20 20 14z" fill="#6f747e"/>
    <path d="M-3-20 20 14H2z" fill="#585c65"/>
    <path d="M-3-20-11-7l4-2 4 4 3-5 4 1z" fill="#f3f1ea"/>
  </g>`;
}

function terrainArt(hex) {
  const rand = seeded(hex.id * 7 + 3);
  const out = [];
  switch (hex.terrain) {
    case 'forest':
      for (const [x, y] of pickSpots(rand, 8)) out.push(tree(x, y, 0.8 + rand() * 0.35));
      break;
    case 'hills':
      for (const [x, y] of pickSpots(rand, 4)) out.push(mound(x, y, 0.85 + rand() * 0.3));
      break;
    case 'pasture': {
      const spots = pickSpots(rand, 7);
      spots.forEach(([x, y], i) => out.push(i < 2 ? sheep(x, y, 1, rand() > 0.5) : tuft(x, y + 4)));
      break;
    }
    case 'fields': {
      const rows = [];
      for (let i = -9; i <= 9; i++) {
        rows.push(`<path d="M${i * 16 - 120} 120 L${i * 16 + 120} -120" stroke="${i % 2 ? '#d5a83f' : '#ecc865'}" stroke-width="9"/>`);
      }
      out.push(`<g clip-path="url(#hexclip)" opacity=".55">${rows.join('')}</g>`);
      for (const [x, y] of pickSpots(rand, 3)) {
        out.push(`<g transform="translate(${x} ${y})" stroke="#9c7522" stroke-width="1.8" fill="#c99a30" stroke-linecap="round">
          <path d="M0 12V-10" fill="none"/><ellipse cx="-3.5" cy="-4" rx="2.4" ry="4.5" transform="rotate(-25 -3.5 -4)"/>
          <ellipse cx="3.5" cy="-4" rx="2.4" ry="4.5" transform="rotate(25 3.5 -4)"/><ellipse cx="0" cy="-11" rx="2.2" ry="4"/></g>`);
      }
      break;
    }
    case 'mountains':
      for (const [x, y] of pickSpots(rand, 4)) out.push(peak(x, y, 0.85 + rand() * 0.35));
      break;
    case 'gold': {
      // Rocky outcrops with nuggets and a glint: pays any resource.
      for (const [x, y] of pickSpots(rand, 3)) out.push(peak(x, y, 0.7 + rand() * 0.2));
      for (const [x, y] of pickSpots(rand, 5)) {
        out.push(`<g transform="translate(${x} ${y + 10})"><path d="M-7 3l3-7 6-1 5 5-2 5-8 1z" fill="#ffe27a" stroke="#9a6d12" stroke-width="1.6" stroke-linejoin="round"/>
          <path d="M-3-2l3-1" stroke="#fff8d0" stroke-width="1.6" stroke-linecap="round"/></g>`);
      }
      out.push(`<path d="M44-52v12M38-46h12M-52 40v8M-56 44h8" stroke="#fff7cf" stroke-width="2.4" stroke-linecap="round"/>`);
      break;
    }
    case 'desert':
      out.push(`<g fill="none" stroke="#c2a46d" stroke-width="3" stroke-linecap="round">
        <path d="M-60 26c18-12 34-12 52 0"/><path d="M-10 52c16-10 30-10 46 0"/><path d="M8-46c18-10 32-10 48 0"/>
        <path d="M-56-20c14-8 26-8 40 0"/></g>`);
      break;
    case 'lake': {
      // Ripples, reeds along the shore, and a jetty at every corner: the
      // corners of a lake are docks that trade 3:1.
      out.push(`<g fill="none" stroke="#e6f6f5" stroke-opacity=".5" stroke-width="2.4" stroke-linecap="round">
        <path d="M-34-22q8-6 16 0t16 0"/><path d="M6 6q8-6 16 0t16 0"/><path d="M-40 28q7-5 14 0t14 0"/></g>`);
      for (const [x, y] of [[-58, -12], [52, 30], [-22, 62], [30, -58]]) {
        out.push(`<g transform="translate(${x} ${y})" stroke="#4f6b3a" stroke-width="2.2" stroke-linecap="round">
          <path d="M0 6V-8M4 6V-5M-4 6V-4"/><path d="M0-8v-5" stroke="#7a5a33" stroke-width="3.4"/></g>`);
      }
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 180) * (60 * i - 30);
        const x = Math.cos(a) * 74, y = Math.sin(a) * 74;
        out.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${60 * i - 30 + 90})">
          <rect x="-4.5" y="-2" width="9" height="17" rx="1.5" fill="#b58a55" stroke="#6b4b28" stroke-width="1.6"/>
          <path d="M-4.5 4h9M-4.5 9.5h9" stroke="#6b4b28" stroke-width="1"/></g>`);
      }
      out.push(`<g transform="translate(0 44)"><rect x="-19" y="-11" width="38" height="20" rx="10" fill="#f4ecda" stroke="#1e4f5c" stroke-opacity=".35"/>
        <text y="4" text-anchor="middle" class="lake-dock">3:1</text></g>`);
      break;
    }
    default:
      break;
  }
  return out.join('');
}

function numberToken(n) {
  const hot = n === 6 || n === 8;
  const pips = PIPS[n];
  const dots = [];
  for (let i = 0; i < pips; i++) {
    dots.push(`<circle cx="${(i - (pips - 1) / 2) * 5.6}" cy="13" r="2" />`);
  }
  return `<g class="token">
    <circle r="27" fill="#f4ecda" stroke="#2b2a26" stroke-opacity=".25" stroke-width="2"/>
    <text y="5" text-anchor="middle" class="token-num${hot ? ' hot' : ''}">${n}</text>
    <g fill="${hot ? '#b23a2c' : '#2b2a26'}">${dots.join('')}</g>
  </g>`;
}

function harborMarkup(board, h) {
  const edge = board.edges[h.edge];
  const a = board.vertices[edge.v[0]];
  const b = board.vertices[edge.v[1]];
  const cx = (h.x + h.nx * 0.7) * S;
  const cy = (h.y + h.ny * 0.7) * S;
  const plank = (v) => {
    const x1 = v.x * S, y1 = v.y * S;
    const dx = cx - x1, dy = cy - y1;
    const len = Math.hypot(dx, dy);
    const x2 = x1 + (dx / len) * (len - 26), y2 = y1 + (dy / len) * (len - 26);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#7a5a3a" stroke-width="7" stroke-linecap="round"/>
            <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#a88560" stroke-width="3" stroke-linecap="round"/>`;
  };
  const isAny = h.type === 'any';
  const color = isAny ? '#2b2a26' : RESOURCE_INFO[h.type].color;
  const title = isAny ? 'Harbor: trade any 3 identical resources for 1' : `Harbor: trade 2 ${RESOURCE_INFO[h.type].label} for 1 of anything`;
  const label = isAny
    ? `<text x="${cx}" y="${cy + 7}" text-anchor="middle" class="harbor-text big">3:1</text>`
    : `${iconGroup(h.type, cx, cy - 8, 24, color, 2)}<text x="${cx}" y="${cy + 20}" text-anchor="middle" class="harbor-text">2:1</text>`;
  return `<g class="harbor"><title>${title}</title>${plank(a)}${plank(b)}
    <circle cx="${cx}" cy="${cy}" r="31" fill="#f4ecda" stroke="${isAny ? '#2b2a26' : color}" stroke-width="3.5"/>
    ${label}</g>`;
}

// Mix a #rrggbb colour toward white (f > 0) or black (f < 0).
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const to = f > 0 ? 255 : 0;
  const k = Math.abs(f);
  const ch = (v) => Math.round(v + (to - v) * k);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(ch);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

const INK = '#16191c';
const face = (points, fill, extra = '') =>
  `<polygon points="${points}" fill="${fill}" stroke="${INK}" stroke-width="1.7" stroke-linejoin="round"${extra}/>`;

// Pieces are drawn in a three-quarter view: the front faces the viewer,
// the right side recedes up and to the right, light comes from the top left.
function settlementPath(color) {
  const lit = shade(color, 0.28), mid = shade(color, -0.12), dark = shade(color, -0.34);
  return `<ellipse cx="1" cy="12.5" rx="15" ry="3.6" fill="#000" opacity=".28"/>
    ${face('5,12 12,7 12,-4 5,1', dark)}
    ${face('-3,-7 4,-12 12,-4 5,1', mid)}
    ${face('-11,1 -4,-4 4,-12 -3,-7', lit)}
    ${face('-11,12 5,12 5,1 -3,-7 -11,1', color)}
    <path d="M-5.5 12v-5.5a2.5 2.5 0 0 1 5 0V12" fill="${dark}" stroke="${INK}" stroke-width="1.2"/>
    <path d="M-9.5 1.6 -3-5.2" stroke="#fff" stroke-opacity=".35" stroke-width="1.3" stroke-linecap="round"/>`;
}

function cityPath(color) {
  const lit = shade(color, 0.28), mid = shade(color, -0.12), dark = shade(color, -0.34);
  return `<ellipse cx="0" cy="12.5" rx="20" ry="4.2" fill="#000" opacity=".28"/>
    ${face('-16,1 0,1 7,-5 -9,-5', mid)}
    ${face('-16,12 0,12 0,1 -16,1', color)}
    ${face('10,12 17,7 17,-11 10,-6', dark)}
    ${face('5,-12 12,-17 17,-11 10,-6', mid)}
    ${face('0,-6 7,-11 12,-17 5,-12', lit)}
    ${face('0,12 10,12 10,-6 5,-12 0,-6', color)}
    <rect x="-12.5" y="4" width="3.6" height="4.4" rx=".6" fill="${dark}" stroke="${INK}" stroke-width="1"/>
    <rect x="-6" y="4" width="3.6" height="4.4" rx=".6" fill="${dark}" stroke="${INK}" stroke-width="1"/>
    <path d="M3 12V5.5a2 2 0 0 1 4 0V12" fill="${dark}" stroke="${INK}" stroke-width="1.1"/>
    <rect x="3.4" y="-3.5" width="3.2" height="4" rx=".6" fill="${dark}" stroke="${INK}" stroke-width="1"/>
    <path d="M1.2-6.2 5-10.6" stroke="#fff" stroke-opacity=".35" stroke-width="1.3" stroke-linecap="round"/>`;
}

// A ship sails along an edge: a small hull with a sail, in the owner's colour.
function shipPiece(x, y, angle, color, cls, style) {
  return `<g transform="translate(${x} ${y}) rotate(${angle})"><g class="ship${cls}"${style} filter="url(#shadow)">
    <path d="M-24 2h48l-9 13h-30z" fill="${color}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M-22 4h44" stroke="${shade(color, 0.35)}" stroke-width="2.2" stroke-opacity=".8"/>
    <path d="M1-26v28" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
    <path d="M3-24c11 6 13 15 10 22H3z" fill="#f6f0e2" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M-1-20c-8 5-10 12-8 18h8z" fill="#ebe2cf" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
  </g></g>`;
}

function pirate(x, y) {
  return `<g class="pirate" transform="translate(${x} ${y})" filter="url(#shadow)">
    <path d="M-34 4h68l-12 18h-44z" fill="#1d2023" stroke="#0b0c0d" stroke-width="3" stroke-linejoin="round"/>
    <path d="M-30 9h60" stroke="#3b4046" stroke-width="2"/>
    <path d="M-2-40v44M14-30v34" stroke="#0b0c0d" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M0-38c16 8 18 22 14 36H0z" fill="#2c3035" stroke="#0b0c0d" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M-4-34c-14 8-16 20-12 32h12z" fill="#262a2e" stroke="#0b0c0d" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M-2-40h14l-4 4 4 4H-2z" fill="#c8402f"/>
    <circle cx="-8" cy="-16" r="4" fill="#e9e3d6"/><path d="M-11-11h6" stroke="#e9e3d6" stroke-width="2"/>
  </g>`;
}

function bandit(x, y) {
  return `<g class="bandit" transform="translate(${x} ${y})" filter="url(#shadow)">
    <path d="M0-30a10 10 0 0 1 10 10c0 3.8-2 7-4.8 8.8C12.4-8.4 17-1 17 8.5V16h-34V8.5C-17-1-12.4-8.4-5.2-11.2-8-13-10-16.2-10-20A10 10 0 0 1 0-30z" fill="#26282c" stroke="#0e0f11" stroke-width="2"/>
    <ellipse cx="0" cy="16" rx="17" ry="4" fill="#0e0f11"/>
    <path d="M-5-23c2.5-2 6.5-1.5 8 1" stroke="#5c6068" stroke-width="2" fill="none" stroke-linecap="round"/>
  </g>`;
}

/**
 * @param {object} board
 * @param {object|null} state
 * @param {object} [opts]
 */
export function renderBoard(board, state = null, opts = {}) {
  const { targets = {}, targetColor = '#ffffff', production = null, fresh = null } = opts;
  const all = board.sea ? [...board.hexes, ...board.seas] : board.hexes;
  const xs = all.map((h) => h.x * S);
  const ys = all.map((h) => h.y * S);
  const pad = S * (board.sea ? 1.05 : 1.75);
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  const parts = [];

  parts.push(`<defs>
    <clipPath id="hexclip"><polygon points="${hexPoints(0.95)}"/></clipPath>
    ${Object.entries(TERRAIN_FILL).map(([t, [a, b]]) => `
      <radialGradient id="g-${t}" cx="50%" cy="40%" r="65%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`).join('')}
    <filter id="shadow" filterUnits="userSpaceOnUse" x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}"><feDropShadow dx="0" dy="2" stdDeviation="1.6" flood-color="#000" flood-opacity=".4"/></filter>
    <filter id="soft" filterUnits="userSpaceOnUse" x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#061820" flood-opacity=".45"/></filter>
  </defs>`);

  // Sea texture
  const waves = [];
  for (const w of board.water) {
    const r = seeded(Math.round((w.q * 31 + w.r * 17) + 500));
    for (let i = 0; i < 2; i++) {
      const x = w.x * S + (r() - 0.5) * 90;
      const y = w.y * S + (r() - 0.5) * 80;
      waves.push(`<path d="M${x - 10} ${y}q5-5 10 0t10 0" />`);
    }
  }
  parts.push(`<g class="waves" fill="none" stroke="#ffffff" stroke-opacity=".12" stroke-width="2.2" stroke-linecap="round">${waves.join('')}</g>`);
  if (board.sea) {
    // Faint hex lines on the water: ships sail along them.
    parts.push(`<g class="sea-grid" fill="#ffffff" fill-opacity=".035" stroke="#d8f0f4" stroke-opacity=".16" stroke-width="2">${board.seas.map((h) =>
      `<polygon transform="translate(${h.x * S} ${h.y * S})" points="${hexPoints(0.97)}"/>`).join('')}</g>`);
  }

  for (const h of board.harbors) parts.push(harborMarkup(board, h));

  // Island base (beach)
  parts.push(`<g filter="url(#soft)">${board.hexes.map((h) =>
    `<polygon transform="translate(${h.x * S} ${h.y * S})" points="${hexPoints(1.1)}" fill="#e8d7ae" stroke="#e8d7ae" stroke-width="10" stroke-linejoin="round"/>`).join('')}</g>`);

  const robber = state ? state.robber : board.hexes.find((h) => h.terrain === 'desert' || h.terrain === 'lake').id;
  const prodHexes = new Set(production ? production.hexes : []);

  for (const h of board.hexes) {
    const x = h.x * S, y = h.y * S;
    const hit = prodHexes.has(h.id);
    const blocked = hit && h.id === robber;
    parts.push(`<g class="tile ${h.terrain}${hit ? (blocked ? ' blocked' : ' producing') : ''}" transform="translate(${x} ${y})">
      <polygon points="${hexPoints(0.95)}" fill="url(#g-${h.terrain})" stroke="#f3e6c4" stroke-opacity=".55" stroke-width="2"/>
      ${terrainArt(h)}
      ${h.number ? numberToken(h.number) : ''}
      ${hit ? `<polygon class="tile-glow" points="${hexPoints(0.93)}" fill="none" stroke="${blocked ? '#d64a3a' : '#fff6d8'}" stroke-width="6"/>` : ''}
    </g>`);
  }

  if (state) {
    // `fresh` maps piece keys placed moments ago to the ms since placement,
    // so the entrance animation survives re-renders without restarting.
    const anim = (key) => {
      const age = fresh && fresh.get(key);
      return age === undefined ? null : { cls: ' fresh', style: ` style="--age:${-Math.round(age)}ms"` };
    };
    const NO_ANIM = { cls: '', style: '' };
    const touches = (v, pid, eid) => {
      const b = state.buildings[v];
      return (b && b.player === pid) || board.vertices[v].edges.some((e) => e !== Number(eid) && state.roads[e] === pid);
    };
    for (const [eid, pid] of Object.entries(state.roads)) {
      const e = board.edges[eid];
      // Draw from the end that joins the network, so a new road grows outward.
      let [a, b] = [board.vertices[e.v[0]], board.vertices[e.v[1]]];
      if (!touches(e.v[0], pid, eid) && touches(e.v[1], pid, eid)) [a, b] = [b, a];
      const t = 0.2;
      const x1 = (a.x + (b.x - a.x) * t) * S, y1 = (a.y + (b.y - a.y) * t) * S;
      const x2 = (b.x + (a.x - b.x) * t) * S, y2 = (b.y + (a.y - b.y) * t) * S;
      const color = state.players[pid].colorHex;
      const ln = `x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" pathLength="1" stroke-linecap="round"`;
      const ra = anim(`r${eid}`) || NO_ANIM;
      parts.push(`<g class="road${ra.cls}"${ra.style} filter="url(#shadow)">
        <line ${ln} stroke="${INK}" stroke-width="16"/>
        <line ${ln} stroke="${color}" stroke-width="10.5"/>
        <line ${ln} stroke="${shade(color, 0.35)}" stroke-width="3" transform="translate(-1.2 -2)" stroke-opacity=".8"/></g>`);
    }
    for (const [eid, pid] of Object.entries(state.ships || {})) {
      const e = board.edges[eid];
      const a = board.vertices[e.v[0]], b = board.vertices[e.v[1]];
      // Sit the ship a little out on the water, not on the beach.
      const sea = board.seas[e.seas[0]];
      let mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (e.hexes.length) { mx += (sea.x - mx) * 0.18; my += (sea.y - my) * 0.18; }
      let ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      if (ang > 90) ang -= 180;
      if (ang < -90) ang += 180;
      const sa = anim(`s${eid}`) || NO_ANIM;
      const glow = opts.shipMarks && opts.shipMarks.has(Number(eid)) ? `<ellipse cx="${mx * S}" cy="${my * S + 8}" rx="34" ry="12" class="ship-mark"/>` : '';
      parts.push(glow + shipPiece(mx * S, my * S, ang, state.players[pid].colorHex, sa.cls, sa.style));
    }
    for (const [vid, b] of Object.entries(state.buildings)) {
      const v = board.vertices[vid];
      const color = state.players[b.player].colorHex;
      const a = anim(`b${vid}${b.type}`);
      parts.push(`<g transform="translate(${v.x * S} ${v.y * S}) scale(${b.type === 'city' ? 1.5 : 1.55})">
        ${a ? `<ellipse class="dust"${a.style} cx="0" cy="12" rx="16" ry="5"/>` : ''}
        <g class="building ${b.type}${(a || NO_ANIM).cls}"${(a || NO_ANIM).style} filter="url(#shadow)">${b.type === 'city' ? cityPath(color) : settlementPath(color)}</g></g>`);
    }
  }

  const rh = board.hexes[robber];
  parts.push(bandit(rh.x * S + (rh.number ? -46 : 0), rh.y * S + (rh.number ? 6 : 0)));
  if (board.sea) {
    const ph = board.seas[state && state.pirate !== null && state.pirate !== undefined ? state.pirate : board.pirateStart];
    parts.push(pirate(ph.x * S, ph.y * S));
  }
  if (targets.seas && targets.seas.size) {
    for (const id of targets.seas) {
      const h = board.seas[id];
      parts.push(`<polygon class="target hex-target sea-target" data-sea="${id}" transform="translate(${h.x * S} ${h.y * S})" points="${hexPoints(0.9)}"/>`);
    }
  }

  // Interactive targets
  if (targets.hexes && targets.hexes.size) {
    for (const id of targets.hexes) {
      const h = board.hexes[id];
      parts.push(`<polygon class="target hex-target" data-hex="${id}" transform="translate(${h.x * S} ${h.y * S})" points="${hexPoints(0.9)}"/>`);
    }
  }
  if (targets.edges && targets.edges.size) {
    for (const id of targets.edges) {
      const e = board.edges[id];
      const a = board.vertices[e.v[0]], b = board.vertices[e.v[1]];
      const t = 0.22;
      parts.push(`<g class="target edge-target" data-edge="${id}" style="--c:${targetColor}">
        <line class="hit" x1="${a.x * S}" y1="${a.y * S}" x2="${b.x * S}" y2="${b.y * S}"/>
        <line class="mark" x1="${(a.x + (b.x - a.x) * t) * S}" y1="${(a.y + (b.y - a.y) * t) * S}" x2="${(b.x + (a.x - b.x) * t) * S}" y2="${(b.y + (a.y - b.y) * t) * S}"/>
      </g>`);
    }
  }
  if (targets.vertices && targets.vertices.size) {
    for (const id of targets.vertices) {
      const v = board.vertices[id];
      parts.push(`<g class="target vertex-target" data-vertex="${id}" style="--c:${targetColor}" transform="translate(${v.x * S} ${v.y * S})">
        <circle class="hit" r="20"/><circle class="ring" r="11"/><circle class="dot" r="5"/></g>`);
    }
  }

  const w = maxX - minX, hgt = maxY - minY;
  return `<svg class="board-svg" viewBox="${minX} ${minY} ${w} ${hgt}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Game board">${parts.join('')}</svg>`;
}
