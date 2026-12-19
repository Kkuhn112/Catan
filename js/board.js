// Board generation: hex layout, terrain, number tokens, harbors and the
// vertex/edge graph that the rules engine works on.

import { createRng } from './rng.js';
import { PIPS, boardSpec, SEA_SPEC } from './constants.js';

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

export function classicShape(size = 'standard') {
  const cells = [];
  if (size === 'large') {
    // Rows of 3-4-5-6-5-4-3: a hexagon stretched by one tile across.
    for (let r = -3; r <= 3; r++) {
      const lo = Math.max(-3, -3 - r);
      const hi = Math.min(3, 3 - r) - 1;
      for (let q = lo; q <= hi; q++) cells.push([q, r]);
    }
    return cells;
  }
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
export function randomShape(rng, count = 19, size = 'standard') {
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
    const classic = new Set(classicShape(size).map(([q, r]) => cellKey(q, r)));
    const cq = cells.reduce((s, c) => s + c[0], 0) / count;
    const cr = cells.reduce((s, c) => s + c[1], 0) / count;
    const oq = Math.round(cq), or = Math.round(cr);
    const shifted = cells.map(([q, r]) => [q - oq, r - or]);
    const overlap = shifted.filter(([q, r]) => classic.has(cellKey(q, r))).length;
    if (overlap >= count - 1) continue;
    return shifted;
  }
  return classicShape(size);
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
function coastline(board, keep = null) {
  const coastal = board.edges.filter((e) => e.hexes.length === 1 && (!keep || keep(e)));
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

// `fixed` lists hex indices that must hold the barren tiles (deserts, or
// lakes in lakes mode); otherwise they land wherever the shuffle puts them.
function assignTerrain(hexes, adj, rng, counts, fixed) {
  const pool = [];
  for (const [t, n] of Object.entries(counts)) for (let i = 0; i < n; i++) pool.push(t);
  let best = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 60; attempt++) {
    const tiles = rng.shuffle(pool.slice());
    if (fixed) {
      for (const spot of fixed) {
        const d = tiles.findIndex((t, i) => t === 'desert' && !fixed.includes(i));
        if (d >= 0 && tiles[spot] !== 'desert') [tiles[d], tiles[spot]] = [tiles[spot], tiles[d]];
      }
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

// Inland spots for lakes: hexes with land on every side, spread apart.
function lakeSpots(hexes, adj, rng, count) {
  const inland = hexes.filter((h) => adj[h.id].length === 6).map((h) => h.id);
  const pool = inland.length >= count ? inland
    : hexes.map((h) => h.id).sort((a, b) => adj[b].length - adj[a].length).slice(0, Math.max(count, 3));
  for (let attempt = 0; attempt < 40; attempt++) {
    const picks = rng.shuffle(pool.slice()).slice(0, count);
    if (picks.every((a) => picks.every((b) => a === b || !adj[a].includes(b)))) return picks;
  }
  return rng.shuffle(pool.slice()).slice(0, count);
}

const barren = (h) => h.terrain === 'desert' || h.terrain === 'lake';

function assignNumbers(hexes, adj, rng, spec) {
  const productive = hexes.filter((h) => !barren(h));
  let fallback = null;
  for (let attempt = 0; attempt < 2000; attempt++) {
    const nums = rng.shuffle(spec.numbers.slice());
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
    const perTile = Object.entries(byTerrain).map(([t, p]) => p / spec.terrain[t]);
    const spread = Math.max(...perTile) - Math.min(...perTile);
    if (sameNeighbors || spread > 1.6) continue;
    fallback = assign;
    break;
  }
  for (const h of hexes) h.number = barren(h) ? null : fallback.get(h.id);
}

const STANDARD_HARBORS = {
  standard: ['any', 'grain', 'ore', 'any', 'wool', 'any', 'any', 'brick', 'lumber'],
  large: ['any', 'grain', 'ore', 'any', 'wool', 'any', 'wool', 'any', 'brick', 'any', 'lumber'],
};

function assignHarbors(board, rng, shuffleTypes, spec, size, keep = null) {
  const coast = coastline(board, keep);
  // A fixed, evenly mixed order for the standard layout.
  const types = shuffleTypes ? rng.shuffle(spec.harbors.slice()) : STANDARD_HARBORS[size].slice();
  const count = types.length;
  const step = coast.length / count;
  const offset = shuffleTypes ? rng.next() * step : 0.5;
  const harbors = [];
  const used = new Set();
  // Where the harbor badge is drawn: just off the coast, away from its hex.
  const badge = (e) => {
    const hex = board.hexes[e.hexes[0]];
    const a = board.vertices[e.v[0]], b = board.vertices[e.v[1]];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const len = Math.hypot(mx - hex.x, my - hex.y);
    return { x: mx + ((mx - hex.x) / len) * 0.7, y: my + ((my - hex.y) / len) * 0.7 };
  };
  const badges = [];
  // In a notch of a jagged coast a badge can land on other land or on
  // another badge; skip those spots.
  const clear = (e) => {
    const p = badge(e);
    if (badges.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.62)) return false;
    return board.hexes.every((h) => Math.hypot(p.x - h.x, p.y - h.y) > 1.08);
  };
  for (let i = 0; i < count; i++) {
    let idx = Math.floor(offset + i * step) % coast.length;
    // Never let two harbors share a corner; prefer spots with room for the badge.
    let fallback = null;
    for (let tries = 0; tries < coast.length; tries++) {
      const e = board.edges[coast[idx]];
      if (!used.has(e.v[0]) && !used.has(e.v[1])) {
        if (clear(e)) { fallback = null; break; }
        if (fallback === null) fallback = idx;
      }
      idx = (idx + 1) % coast.length;
    }
    if (fallback !== null) idx = fallback;
    badges.push(badge(board.edges[coast[idx]]));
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

// Every corner on a lake shore has a small dock: a 3:1 trade, like a
// generic harbor, unless a sea harbor there already does better.
function lakeDocks(board) {
  const docks = [];
  for (const h of board.hexes) {
    if (h.terrain !== 'lake') continue;
    for (const v of h.vertices) {
      if (!board.vertices[v].harbor) board.vertices[v].harbor = 'any';
      board.vertices[v].lakeside = true;
    }
    docks.push(h.id);
  }
  return docks;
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
 * @param {object} opts
 * @param {'classic'|'random'} [opts.shape]
 * @param {'standard'|'random'} [opts.layout]
 * @param {string} [opts.seed]
 * @param {'standard'|'large'} [opts.size] large seats five or six players
 * @param {boolean} [opts.lakes] turn the deserts into inland lakes
 */
export function generateBoard(opts = {}) {
  if (opts.seas) return generateSeaBoard(opts);
  const shape = opts.shape === 'random' ? 'random' : 'classic';
  const layout = shape === 'classic' && opts.layout === 'standard' ? 'standard' : 'random';
  const size = opts.size === 'large' ? 'large' : 'standard';
  const lakes = !!opts.lakes;
  const spec = boardSpec(size);
  const seed = layout === 'standard' ? STANDARD_SEED : String(opts.seed || 'HEXHAVEN');
  const rng = createRng(`${shape}:${seed}${size === 'large' ? ':large' : ''}${lakes ? ':lakes' : ''}`);

  const cells = shape === 'classic' ? classicShape(size) : randomShape(rng, spec.tiles, size);
  const board = buildGraph(cells);
  const adj = hexAdjacency(board.hexes);
  let fixed = null;
  if (layout === 'standard') {
    // The middle of the island: one tile, or the two central tiles of the large map.
    const centre = size === 'large' ? [[-1, 0], [0, 0]] : [[0, 0]];
    fixed = centre.map(([q, r]) => board.hexes.findIndex((h) => h.q === q && h.r === r));
  } else if (lakes) {
    fixed = lakeSpots(board.hexes, adj, rng, spec.terrain.desert);
  }
  assignTerrain(board.hexes, adj, rng, spec.terrain, fixed);
  if (lakes) for (const h of board.hexes) if (h.terrain === 'desert') h.terrain = 'lake';
  assignNumbers(board.hexes, adj, rng, spec);
  board.harbors = assignHarbors(board, rng, layout !== 'standard', spec, size);
  board.lakes = lakeDocks(board);
  board.water = waterRing(board.hexes);
  board.hexAdj = adj;
  board.shape = shape;
  board.layout = layout;
  board.size = size;
  board.lakeMode = lakes;
  board.seed = layout === 'standard' ? null : seed;
  return board;
}

// ---------------------------------------------------------------------------
// Island seas
//
// A main island where everyone starts, and a few small islands across the
// water that can only be reached by ship. Sea hexes are part of the graph so
// ships can sail along their edges and the pirate can stand on them; they are
// kept apart from the land hexes: `board.hexes` holds land only, and
// `board.seas` the water. Every vertex and edge lists its land hexes in
// `hexes` and its sea hexes in `seas`.

const hexDist = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[0] + a[1] - b[0] - b[1])) / 2;

// Grow a blob of `count` cells from `start`, only into cells `ok` allows.
function growBlob(rng, start, count, ok) {
  const set = new Set([cellKey(...start)]);
  const cells = [start];
  while (cells.length < count) {
    const options = [];
    let total = 0;
    const seen = new Set();
    for (const [q, r] of cells) {
      for (const [nq, nr] of neighbors(q, r)) {
        const k = cellKey(nq, nr);
        if (set.has(k) || seen.has(k) || !ok(nq, nr)) continue;
        seen.add(k);
        const touching = neighbors(nq, nr).filter(([a, b]) => set.has(cellKey(a, b))).length;
        const weight = touching === 1 ? 1 : touching === 2 ? 5 : 9;
        options.push({ q: nq, r: nr, weight });
        total += weight;
      }
    }
    if (!options.length) return null;
    let roll = rng.next() * total;
    let chosen = options[options.length - 1];
    for (const o of options) {
      roll -= o.weight;
      if (roll <= 0) { chosen = o; break; }
    }
    set.add(cellKey(chosen.q, chosen.r));
    cells.push([chosen.q, chosen.r]);
  }
  return cells;
}

function seaLayout(rng) {
  const mainCount = Object.values(SEA_SPEC.mainIsland).reduce((a, b) => a + b, 0);
  for (let attempt = 0; attempt < 400; attempt++) {
    const main = growBlob(rng, [0, 0], mainCount, (q, r) => hexDist([q, r], [0, 0]) <= 3);
    if (!main || hasEnclosedWater(new Set(main.map((c) => cellKey(...c))))) continue;
    const islands = [];
    const taken = () => [main, ...islands].flat();
    // Each small island lies one or two sea hexes off the main island and at
    // least one sea hex from every other island. Seeds are spread around.
    let ok = true;
    for (const size of SEA_SPEC.smallIslands) {
      const others = taken();
      const candidates = [];
      for (let q = -6; q <= 6; q++) {
        for (let r = -6; r <= 6; r++) {
          const c = [q, r];
          if (hexDist(c, [0, 0]) > 6) continue;
          const dMain = Math.min(...main.map((m) => hexDist(c, m)));
          if (dMain < 2 || dMain > 3) continue;
          if (islands.some((isl) => isl.some((m) => hexDist(c, m) < 2))) continue;
          const spread = islands.length ? Math.min(...islands.flat().map((m) => hexDist(c, m))) : 3;
          candidates.push({ c, score: spread + rng.next() * 2.5 });
        }
      }
      if (!candidates.length) { ok = false; break; }
      candidates.sort((a, b) => b.score - a.score);
      const seed = candidates[0].c;
      const blob = growBlob(rng, seed, size, (q, r) => {
        const c = [q, r];
        if (hexDist(c, [0, 0]) > 6) return false;
        if (main.some((m) => hexDist(c, m) < 2)) return false;
        return islands.every((isl) => isl.every((m) => hexDist(c, m) >= 2));
      });
      if (!blob) { ok = false; break; }
      void others;
      islands.push(blob);
    }
    if (!ok) continue;
    return { main, islands };
  }
  throw new Error('Could not lay out the islands.');
}

function assignIslandTerrain(group, rng, counts) {
  const pool = [];
  for (const [t, n] of Object.entries(counts)) for (let i = 0; i < n; i++) pool.push(t);
  const keys = new Map(group.map((h) => [cellKey(h.q, h.r), h]));
  let best = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 80; attempt++) {
    const tiles = rng.shuffle(pool.slice());
    const by = new Map(group.map((h, i) => [h, tiles[i]]));
    let score = 0;
    for (const h of group) {
      for (const [q, r] of neighbors(h.q, h.r)) {
        const o = keys.get(cellKey(q, r));
        if (o && o.id > h.id && by.get(o) === by.get(h)) score += by.get(h) === 'gold' ? 5 : 1;
      }
    }
    // The desert sits inland, not on the main island's coast.
    const desert = group.find((h) => by.get(h) === 'desert');
    if (desert && neighbors(desert.q, desert.r).some(([q, r]) => !keys.has(cellKey(q, r)))) score += 0.5;
    if (score < bestScore) { bestScore = score; best = by; if (score === 0) break; }
  }
  for (const h of group) h.terrain = best.get(h);
}

export function generateSeaBoard(opts = {}) {
  const seed = String(opts.seed || 'HEXHAVEN');
  const rng = createRng(`seas:${seed}`);
  const { main, islands } = seaLayout(rng);
  const land = [...main, ...islands.flat()];
  const landSet = new Set(land.map((c) => cellKey(...c)));
  const seaCells = new Map();
  for (const [q, r] of land) {
    for (const [nq, nr] of neighbors(q, r)) {
      const k = cellKey(nq, nr);
      if (!landSet.has(k)) seaCells.set(k, [nq, nr]);
    }
  }
  // Fill any sea pocket the ring left open between islands, so ships can
  // always sail from one island to the next.
  for (const [q, r] of [...seaCells.values()]) {
    for (const [nq, nr] of neighbors(q, r)) {
      const k = cellKey(nq, nr);
      if (landSet.has(k) || seaCells.has(k)) continue;
      const seaNear = neighbors(nq, nr).filter(([a, b]) => seaCells.has(cellKey(a, b)) || landSet.has(cellKey(a, b))).length;
      if (seaNear >= 4) seaCells.set(k, [nq, nr]);
    }
  }
  const L = land.length;
  const full = buildGraph([...land, ...seaCells.values()]);
  const board = { hexes: full.hexes.slice(0, L), vertices: full.vertices, edges: full.edges };
  board.seas = full.hexes.slice(L).map((h, i) => ({ ...h, id: i, terrain: 'sea' }));
  for (const x of [...board.vertices, ...board.edges]) {
    x.seas = x.hexes.filter((id) => id >= L).map((id) => id - L);
    x.hexes = x.hexes.filter((id) => id < L);
  }
  // Islands: 0 is the main island.
  const islandOf = new Map();
  main.forEach((c) => islandOf.set(cellKey(...c), 0));
  islands.forEach((isl, i) => isl.forEach((c) => islandOf.set(cellKey(...c), i + 1)));
  for (const h of board.hexes) h.island = islandOf.get(cellKey(h.q, h.r));
  const mainHexes = board.hexes.filter((h) => h.island === 0);
  const smallHexes = board.hexes.filter((h) => h.island > 0);
  assignIslandTerrain(mainHexes, rng, SEA_SPEC.mainIsland);
  assignIslandTerrain(smallHexes, rng, SEA_SPEC.smallTerrain);
  const adj = hexAdjacency(board.hexes);
  assignNumbers(board.hexes, adj, rng, SEA_SPEC);
  // Harbors ring the main island only.
  board.harbors = assignHarbors(board, rng, true, SEA_SPEC, 'standard', (e) => board.hexes[e.hexes[0]].island === 0);
  board.lakes = [];
  board.water = board.seas.map((h) => ({ q: h.q, r: h.r, x: h.x, y: h.y }));
  board.hexAdj = adj;
  // The pirate starts far out at sea, away from the main island.
  let pirate = 0;
  let far = -1;
  for (const h of board.seas) {
    const d = Math.min(...main.map((m) => hexDist([h.q, h.r], m)));
    const landNear = neighbors(h.q, h.r).filter(([q, r]) => landSet.has(cellKey(q, r))).length;
    const score = d * 10 - landNear;
    if (score > far) { far = score; pirate = h.id; }
  }
  board.pirateStart = pirate;
  board.islandCount = islands.length + 1;
  board.sea = true;
  board.shape = 'islands';
  board.layout = 'random';
  board.size = 'standard';
  board.lakeMode = false;
  board.seed = seed;
  return board;
}
