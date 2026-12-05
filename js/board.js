// Board generation: hex layout, terrain, number tokens, harbors and the
// vertex/edge graph that the rules engine works on.

import { createRng } from './rng.js';
import { TERRAIN_COUNTS, NUMBER_TOKENS, HARBOR_TYPES, PIPS } from './constants.js';

export const SQRT3 = Math.sqrt(3);
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const STANDARD_SEED = 'HEXHAVEN-STANDARD';

const cellKey = (q, r) => `${q},${r}`;

export function hexCenter(q, r) {
  return { x: SQRT3 * (q + r / 2), y: 1.5 * r };
}

// Pointy-top corners, clockwise from the upper right.
export function hexCorners(cx, cy, size = 1) {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    out.push({ x: cx + size * Math.cos(a), y: cy + size * Math.sin(a) });
  }
  return out;
}

export function neighbors(q, r) {
  return DIRS.map(([dq, dr]) => [q + dq, r + dr]);
}

// ---------------------------------------------------------------------------
// Shapes

export function classicShape() {
  const cells = [];
  for (let r = -2; r <= 2; r++) {
    for (let q = -2; q <= 2; q++) {
      if (Math.abs(q + r) <= 2) cells.push([q, r]);
    }
  }
  return cells;
}

function hasEnclosedWater(set) {
  let minQ = Infinity, maxQ = -Infinity, minR = Infinity, maxR = -Infinity;
  for (const k of set) {
    const [q, r] = k.split(',').map(Number);
    minQ = Math.min(minQ, q); maxQ = Math.max(maxQ, q);
    minR = Math.min(minR, r); maxR = Math.max(maxR, r);
  }
  minQ -= 2; maxQ += 2; minR -= 2; maxR += 2;
  const inBox = (q, r) => q >= minQ && q <= maxQ && r >= minR && r <= maxR;
  const seen = new Set([cellKey(minQ, minR)]);
  const stack = [[minQ, minR]];
  while (stack.length) {
    const [q, r] = stack.pop();
    for (const [nq, nr] of neighbors(q, r)) {
      const k = cellKey(nq, nr);
      if (!inBox(nq, nr) || seen.has(k) || set.has(k)) continue;
      seen.add(k);
      stack.push([nq, nr]);
    }
  }
  for (let q = minQ; q <= maxQ; q++) {
    for (let r = minR; r <= maxR; r++) {
      const k = cellKey(q, r);
      if (!set.has(k) && !seen.has(k)) return true;
    }
  }
  return false;
}

// Grows an island one hex at a time. Cells touching more of the existing
// island are favoured, which keeps coastlines believable instead of stringy.
export function randomShape(rng, count = 19) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const set = new Set([cellKey(0, 0)]);
    const cells = [[0, 0]];
    while (cells.length < count) {
      const frontier = new Map();
      for (const [q, r] of cells) {
        for (const [nq, nr] of neighbors(q, r)) {
          const k = cellKey(nq, nr);
          if (set.has(k)) continue;
          frontier.set(k, [nq, nr]);
        }
      }
      const options = [];
      let total = 0;
      for (const [k, [q, r]] of frontier) {
        const touching = neighbors(q, r).filter(([a, b]) => set.has(cellKey(a, b))).length;
        const weight = touching === 1 ? 1 : touching === 2 ? 5 : 9;
        options.push({ k, q, r, weight });
        total += weight;
      }
      let roll = rng.next() * total;
      let chosen = options[options.length - 1];
      for (const o of options) {
        roll -= o.weight;
        if (roll <= 0) { chosen = o; break; }
      }
      set.add(chosen.k);
      cells.push([chosen.q, chosen.r]);
    }
    if (hasEnclosedWater(set)) continue;
    // Reject shapes that are nearly identical to the classic hexagon.
    const classic = new Set(classicShape().map(([q, r]) => cellKey(q, r)));
    const cq = cells.reduce((s, c) => s + c[0], 0) / count;
    const cr = cells.reduce((s, c) => s + c[1], 0) / count;
    const oq = Math.round(cq), or = Math.round(cr);
    const shifted = cells.map(([q, r]) => [q - oq, r - or]);
    const overlap = shifted.filter(([q, r]) => classic.has(cellKey(q, r))).length;
    if (overlap >= count - 1) continue;
    return shifted;
  }
  return classicShape();
}

// ---------------------------------------------------------------------------
// Graph

function buildGraph(cells) {
  const hexes = cells.map(([q, r], id) => {
    const { x, y } = hexCenter(q, r);
    return { id, q, r, x, y, terrain: null, number: null, vertices: [], edges: [] };
  });
  const vertices = [];
  const edges = [];
  const vIndex = new Map();
  const eIndex = new Map();
  const vKey = (p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;

  for (const hex of hexes) {
    const corners = hexCorners(hex.x, hex.y);
    for (const c of corners) {
      const k = vKey(c);
      let id = vIndex.get(k);
      if (id === undefined) {
        id = vertices.length;
        vIndex.set(k, id);
        vertices.push({ id, x: c.x, y: c.y, hexes: [], adj: [], edges: [], harbor: null });
      }
      vertices[id].hexes.push(hex.id);
      hex.vertices.push(id);
    }
    for (let i = 0; i < 6; i++) {
      const a = hex.vertices[i];
      const b = hex.vertices[(i + 1) % 6];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      let id = eIndex.get(k);
      if (id === undefined) {
        id = edges.length;
        eIndex.set(k, id);
        edges.push({ id, v: [Math.min(a, b), Math.max(a, b)], hexes: [] });
        vertices[a].edges.push(id);
        vertices[b].edges.push(id);
        vertices[a].adj.push(b);
        vertices[b].adj.push(a);
      }
      edges[id].hexes.push(hex.id);
      hex.edges.push(id);
    }
  }
  return { hexes, vertices, edges };
}

// Coastal edges ordered as one continuous walk around the island.
function coastline(board) {
  const coastal = board.edges.filter((e) => e.hexes.length === 1);
  if (!coastal.length) return [];
  const isCoastal = new Set(coastal.map((e) => e.id));
  // Start at the top-most edge for a stable order.
  let start = coastal[0];
  for (const e of coastal) {
    const y = (board.vertices[e.v[0]].y + board.vertices[e.v[1]].y) / 2;
    const sy = (board.vertices[start.v[0]].y + board.vertices[start.v[1]].y) / 2;
    if (y < sy - 1e-6) start = e;
  }
  const order = [start.id];
  let prevEdge = start.id;
  let vertex = start.v[1];
  for (let guard = 0; guard < coastal.length + 2; guard++) {
    const next = board.vertices[vertex].edges.find((id) => isCoastal.has(id) && id !== prevEdge);
    if (next === undefined || next === start.id) break;
    order.push(next);
    const e = board.edges[next];
    vertex = e.v[0] === vertex ? e.v[1] : e.v[0];
    prevEdge = next;
  }
  return order;
}

// ---------------------------------------------------------------------------
// Terrain and numbers

function hexAdjacency(hexes) {
  const byKey = new Map(hexes.map((h) => [cellKey(h.q, h.r), h.id]));
  return hexes.map((h) =>
    neighbors(h.q, h.r)
      .map(([q, r]) => byKey.get(cellKey(q, r)))
      .filter((id) => id !== undefined)
  );
}

function assignTerrain(hexes, adj, rng, desertCenter) {
  const pool = [];
  for (const [t, n] of Object.entries(TERRAIN_COUNTS)) for (let i = 0; i < n; i++) pool.push(t);
  let best = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 60; attempt++) {
    const tiles = rng.shuffle(pool.slice());
    if (desertCenter) {
      const center = hexes.findIndex((h) => h.q === 0 && h.r === 0);
      const d = tiles.indexOf('desert');
      [tiles[d], tiles[center]] = [tiles[center], tiles[d]];
    }
    // Penalise clumps of the same terrain so resources are spread out.
    let score = 0;
    for (let i = 0; i < hexes.length; i++) {
      for (const j of adj[i]) if (j > i && tiles[i] === tiles[j]) score++;
    }
    if (score < bestScore) {
      bestScore = score;
      best = tiles;
      if (score === 0) break;
    }
  }
  hexes.forEach((h, i) => { h.terrain = best[i]; });
}

function assignNumbers(hexes, adj, rng) {
  const productive = hexes.filter((h) => h.terrain !== 'desert');
  let fallback = null;
  for (let attempt = 0; attempt < 2000; attempt++) {
    const nums = rng.shuffle(NUMBER_TOKENS.slice());
    const assign = new Map(productive.map((h, i) => [h.id, nums[i]]));
    let ok = true;
    let sameNeighbors = false;
    for (const h of productive) {
      const n = assign.get(h.id);
      for (const j of adj[h.id]) {
        const m = assign.get(j);
        if (m === undefined) continue;
        // The red numbers (6 and 8) never touch.
        if ((n === 6 || n === 8) && (m === 6 || m === 8)) ok = false;
        if (n === m) sameNeighbors = true;
      }
      if (!ok) break;
    }
    if (!ok) continue;
    if (!fallback) fallback = assign;
    // Also avoid one terrain type hogging the best numbers.
    const byTerrain = {};
    for (const h of productive) byTerrain[h.terrain] = (byTerrain[h.terrain] || 0) + PIPS[assign.get(h.id)];
    const perTile = Object.entries(byTerrain).map(([t, p]) => p / TERRAIN_COUNTS[t]);
    const spread = Math.max(...perTile) - Math.min(...perTile);
    if (sameNeighbors || spread > 1.6) continue;
    fallback = assign;
    break;
  }
  for (const h of hexes) h.number = h.terrain === 'desert' ? null : fallback.get(h.id);
}

function assignHarbors(board, rng, shuffleTypes) {
  const coast = coastline(board);
  const types = HARBOR_TYPES.slice();
  if (shuffleTypes) rng.shuffle(types);
  else {
    // A fixed, evenly mixed order for the standard map.
    types.splice(0, types.length, 'any', 'grain', 'ore', 'any', 'wool', 'any', 'any', 'brick', 'lumber');
  }
  const count = types.length;
  const step = coast.length / count;
  const offset = shuffleTypes ? rng.next() * step : 0.5;
  const harbors = [];
  const used = new Set();
  for (let i = 0; i < count; i++) {
    let idx = Math.floor(offset + i * step) % coast.length;
    // Never let two harbors share a corner.
    for (let tries = 0; tries < coast.length; tries++) {
      const e = board.edges[coast[idx]];
      if (!used.has(e.v[0]) && !used.has(e.v[1])) break;
      idx = (idx + 1) % coast.length;
    }
    const edge = board.edges[coast[idx]];
    used.add(edge.v[0]);
    used.add(edge.v[1]);
    const hex = board.hexes[edge.hexes[0]];
    const a = board.vertices[edge.v[0]];
    const b = board.vertices[edge.v[1]];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const len = Math.hypot(mx - hex.x, my - hex.y);
    const harbor = {
      edge: edge.id,
      type: types[i],
      x: mx,
      y: my,
      nx: (mx - hex.x) / len,
      ny: (my - hex.y) / len,
    };
    harbors.push(harbor);
    a.harbor = harbor.type;
    b.harbor = harbor.type;
  }
  return harbors;
}

function waterRing(hexes) {
  const land = new Set(hexes.map((h) => cellKey(h.q, h.r)));
  const water = new Map();
  for (const h of hexes) {
    for (const [q, r] of neighbors(h.q, h.r)) {
      const k = cellKey(q, r);
      if (!land.has(k) && !water.has(k)) water.set(k, { q, r, ...hexCenter(q, r) });
    }
  }
  return [...water.values()];
}

/**
 * @param {{shape?: 'classic'|'random', layout?: 'standard'|'random', seed?: string}} opts
 */
export function generateBoard(opts = {}) {
  const shape = opts.shape === 'random' ? 'random' : 'classic';
  const layout = shape === 'classic' && opts.layout === 'standard' ? 'standard' : 'random';
  const seed = layout === 'standard' ? STANDARD_SEED : String(opts.seed || 'HEXHAVEN');
  const rng = createRng(`${shape}:${seed}`);

  const cells = shape === 'classic' ? classicShape() : randomShape(rng, 19);
  const board = buildGraph(cells);
  const adj = hexAdjacency(board.hexes);
  assignTerrain(board.hexes, adj, rng, layout === 'standard');
  assignNumbers(board.hexes, adj, rng);
  board.harbors = assignHarbors(board, rng, layout !== 'standard');
  board.water = waterRing(board.hexes);
  board.hexAdj = adj;
  board.shape = shape;
  board.layout = layout;
  board.seed = layout === 'standard' ? null : seed;
  return board;
}
