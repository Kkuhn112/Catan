// Computer opponents. They play by the same rules and only use information a
// careful human at the table would have (public card counts, the board).

import { RESOURCES, COSTS, PIPS } from './constants.js';
import * as G from './game.js';

const RARITY = { lumber: 1.0, brick: 1.1, wool: 0.85, grain: 1.05, ore: 1.15 };

function production(state, pid) {
  const out = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  for (const [vid, b] of Object.entries(state.buildings)) {
    if (b.player !== pid) continue;
    for (const h of state.board.vertices[vid].hexes) {
      const hex = state.board.hexes[h];
      const r = G.terrainResource(hex.terrain);
      if (r && hex.number) out[r] += PIPS[hex.number] * (b.type === 'city' ? 2 : 1);
    }
  }
  return out;
}

export function vertexValue(state, pid, vid) {
  const v = state.board.vertices[vid];
  const prod = production(state, pid);
  let score = 0;
  const seen = new Set();
  for (const h of v.hexes) {
    const hex = state.board.hexes[h];
    // Gold pays whatever we need, and a new island is worth bonus points.
    if (hex.terrain === 'gold' && hex.number) { score += PIPS[hex.number] * 1.35; continue; }
    const r = G.terrainResource(hex.terrain);
    if (!r || !hex.number) continue;
    let pips = PIPS[hex.number];
    if (h === state.robber) pips *= 0.5;
    // Resources we don't produce yet are worth more.
    const scarcity = prod[r] === 0 ? 1.45 : prod[r] < 4 ? 1.15 : 0.9;
    score += pips * RARITY[r] * scarcity * (seen.has(r) ? 0.85 : 1);
    seen.add(r);
  }
  if (v.harbor) {
    if (v.harbor === 'any') score += 1.5;
    else score += prod[v.harbor] >= 5 ? 3 : 0.8;
  }
  if (G.isSea(state)) {
    const island = v.hexes.length ? state.board.hexes[v.hexes[0]].island : 0;
    if (island > 0 && !state.players[pid].islands.includes(island)) score += 7;
  }
  return score;
}

function goal(state, pid) {
  const p = state.players[pid];
  const settleSpots = G.validSettlementSpots(state, pid);
  if (p.pieces.city > 0 && G.validCitySpots(state, pid).length) {
    const prod = production(state, pid);
    // Prefer cities when we can make ore and grain.
    if (prod.ore + prod.grain >= 6 || !settleSpots.length || p.pieces.settlement === 0) return 'city';
  }
  if (p.pieces.settlement > 0 && settleSpots.length) return 'settlement';
  if (p.pieces.city > 0 && G.validCitySpots(state, pid).length) return 'city';
  if (p.pieces.settlement > 0) {
    const plan = roadPlan(state, pid);
    if (plan && p.pieces[plan.kind] > 0) return plan.kind;
  }
  if (state.deck.length) return 'dev';
  return 'road';
}

function missing(hand, cost) {
  const out = {};
  for (const [r, n] of Object.entries(cost)) if (hand[r] < n) out[r] = n - hand[r];
  return out;
}

function needWeights(state, pid) {
  const g = goal(state, pid);
  const cost = COSTS[g];
  const hand = state.players[pid].resources;
  const w = Object.fromEntries(RESOURCES.map((r) => [r, 1]));
  for (const r of RESOURCES) {
    const need = cost[r] || 0;
    if (hand[r] < need) w[r] = 1.8;
    else if (hand[r] >= need + 2) w[r] = 0.6;
  }
  return w;
}

// Breadth-first search from our network to the best reachable settlement
// spot. With island seas a route is all roads or all ships from where it
// leaves a building; the plan says which piece to build first.
function roadPlan(state, pid) {
  if (G.isSea(state)) return seaPlan(state, pid);
  const { vertices, edges } = state.board;
  const network = new Set();
  for (const [e, owner] of Object.entries(state.roads)) {
    if (owner !== pid) continue;
    for (const v of edges[e].v) {
      const b = state.buildings[v];
      if (!b || b.player === pid) network.add(v);
    }
  }
  for (const [v, b] of Object.entries(state.buildings)) if (b.player === pid) network.add(Number(v));
  if (!network.size) return null;

  const dist = new Map();
  const firstEdge = new Map();
  const queue = [];
  for (const v of network) { dist.set(v, 0); queue.push(v); }
  let best = null;
  while (queue.length) {
    const v = queue.shift();
    const d = dist.get(v);
    if (d > 0 && state.buildings[v]) continue;
    if (d > 0 && G.canPlaceSettlement(state, pid, v, { setup: true })) {
      const score = vertexValue(state, pid, v) - d * 2.2;
      if (!best || score > best.score) best = { score, vertex: v, edge: firstEdge.get(v), dist: d };
    }
    if (d >= 4) continue;
    for (const e of vertices[v].edges) {
      if (state.roads[e] !== undefined) continue;
      const [a, b] = edges[e].v;
      const w = a === v ? b : a;
      const occ = state.buildings[w];
      if (occ && occ.player !== pid) continue;
      if (dist.has(w)) continue;
      dist.set(w, d + 1);
      firstEdge.set(w, d === 0 ? e : firstEdge.get(v));
      queue.push(w);
    }
  }
  if (!best || best.edge === undefined) return null;
  if (!G.canPlaceRoad(state, pid, best.edge)) return null;
  best.kind = 'road';
  return best;
}

function seaPlan(state, pid) {
  const { vertices, edges } = state.board;
  const free = (e) => state.roads[e] === undefined && state.ships[e] === undefined;
  const roadOk = (e) => free(e) && edges[e].hexes.length > 0;
  const shipOk = (e) => free(e) && edges[e].seas.length > 0 && edges[e].seas.length + edges[e].hexes.length === 2 &&
    !(state.pirate !== null && edges[e].seas.includes(state.pirate));
  const own = (v) => state.buildings[v] && state.buildings[v].player === pid;
  const start = [];
  for (const [v, b] of Object.entries(state.buildings)) if (b.player === pid) start.push([Number(v), 'any']);
  for (const [kind, map] of [['road', state.roads], ['ship', state.ships]]) {
    for (const [e, owner] of Object.entries(map)) {
      if (owner !== pid) continue;
      for (const v of edges[e].v) if (!state.buildings[v]) start.push([v, kind]);
    }
  }
  if (!start.length) return null;
  const seen = new Set();
  const queue = [];
  for (const [v, k] of start) {
    const key = `${v}|${k}`;
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push({ v, k, d: 0, first: null, kind: null });
  }
  let best = null;
  while (queue.length) {
    const n = queue.shift();
    if (n.d > 0 && state.buildings[n.v]) continue;
    if (n.d > 0 && vertices[n.v].hexes.length && vertices[n.v].adj.every((a) => !state.buildings[a])) {
      const score = vertexValue(state, pid, n.v) - n.d * 2;
      if (!best || score > best.score) best = { score, vertex: n.v, edge: n.first, kind: n.kind, dist: n.d };
    }
    if (n.d >= 6) continue;
    for (const e of vertices[n.v].edges) {
      for (const kind of ['road', 'ship']) {
        if (n.k !== 'any' && n.k !== kind && !own(n.v)) continue;
        if (kind === 'road' ? !roadOk(e) : !shipOk(e)) continue;
        const [a, b] = edges[e].v;
        const w = a === n.v ? b : a;
        const occ = state.buildings[w];
        if (occ && occ.player !== pid) continue;
        const key = `${w}|${kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ v: w, k: kind, d: n.d + 1, first: n.first === null ? e : n.first, kind: n.kind || kind });
      }
    }
  }
  if (!best || best.edge === null) return null;
  const ok = best.kind === 'road' ? G.canPlaceRoad(state, pid, best.edge) : G.canPlaceShip(state, pid, best.edge);
  return ok ? best : null;
}

function bestSettlementSpot(state, pid, opts) {
  let best = null;
  for (const v of G.validSettlementSpots(state, pid, opts)) {
    const s = vertexValue(state, pid, v);
    if (!best || s > best.s) best = { v, s };
  }
  return best && best.v;
}

function bestCitySpot(state, pid) {
  let best = null;
  for (const v of G.validCitySpots(state, pid)) {
    let s = 0;
    for (const h of state.board.vertices[v].hexes) {
      const hex = state.board.hexes[h];
      if (hex.number && h !== state.robber) s += PIPS[hex.number];
    }
    if (!best || s > best.s) best = { v, s };
  }
  return best && best.v;
}

function anyRoad(state, pid) {
  const plan = roadPlan(state, pid);
  if (plan && plan.kind === 'road') return plan.edge;
  // Otherwise extend toward longest road: pick any legal edge.
  const spots = G.validRoadSpots(state, pid);
  if (!spots.length) return null;
  let best = spots[0];
  let bestLen = -1;
  for (const e of spots) {
    state.roads[e] = pid;
    const len = G.longestRoadLength(state, pid);
    delete state.roads[e];
    if (len > bestLen) { bestLen = len; best = e; }
  }
  return best;
}

// Try one bank or harbor trade that moves us toward `cost`.
function tradeToward(state, pid, cost) {
  const p = state.players[pid];
  const lack = missing(p.resources, cost);
  const lacking = Object.keys(lack);
  if (!lacking.length) return null;
  const totalLack = Object.values(lack).reduce((a, b) => a + b, 0);
  const ratios = G.tradeRatios(state, pid);
  let spareTrades = 0;
  const options = [];
  for (const r of RESOURCES) {
    const spare = p.resources[r] - (cost[r] || 0);
    if (spare >= ratios[r]) {
      spareTrades += Math.floor(spare / ratios[r]);
      options.push({ r, ratio: ratios[r], spare });
    }
  }
  if (spareTrades < totalLack || !options.length) return null;
  options.sort((a, b) => a.ratio - b.ratio || b.spare - a.spare);
  const get = lacking.find((r) => state.bank[r] > 0);
  if (!get) return null;
  return { give: options[0].r, get };
}

export function wantsEarlyKnight(state, pid) {
  const robberHex = state.board.hexes[state.robber];
  const hurtsMe = robberHex.vertices.some((v) => state.buildings[v] && state.buildings[v].player === pid);
  const p = state.players[pid];
  const holder = state.largestArmy;
  const wouldTakeArmy = p.knights + 1 >= 3 && holder !== pid &&
    (holder === null || p.knights + 1 > state.players[holder].knights);
  return hurtsMe || wouldTakeArmy || p.dev.filter((c) => c.type === 'knight').length >= 2;
}

/** With island seas: the best sea hex for the pirate, and how good it is. */
export function choosePirateHex(state, pid) {
  let best = null;
  for (const sea of state.board.seas) {
    if (sea.id === state.pirate) continue;
    let score = 0;
    const owners = new Set();
    for (const e of sea.edges) {
      const o = state.ships[e];
      if (o === undefined) continue;
      if (o === pid) { score -= 3; continue; }
      owners.add(o);
      score += 1.5;
    }
    for (const o of owners) {
      const vp = G.victoryPoints(state, o, { includeHidden: false });
      if (G.handTotal(state.players[o].resources) > 0) score += 2 + vp * 0.4;
    }
    if (!best || score > best.score) best = { id: sea.id, score };
  }
  return best;
}

function robberScore(state, pid, id) {
  const hex = state.board.hexes[id];
  let score = 0;
  for (const v of hex.vertices) {
    const b = state.buildings[v];
    if (!b) continue;
    if (b.player === pid) return -100;
    const vp = G.victoryPoints(state, b.player, { includeHidden: false });
    const cards = G.handTotal(state.players[b.player].resources);
    score += (b.type === 'city' ? 2 : 1) * (hex.number ? PIPS[hex.number] : 0) * (1 + vp * 0.25) + (cards > 0 ? 1 : 0);
  }
  return score;
}

export function chooseRobberHex(state, pid) {
  let best = null;
  for (const hex of state.board.hexes) {
    if (hex.id === state.robber) continue;
    let mine = false;
    let score = 0;
    for (const v of hex.vertices) {
      const b = state.buildings[v];
      if (!b) continue;
      if (b.player === pid) { mine = true; continue; }
      const vp = G.victoryPoints(state, b.player, { includeHidden: false });
      const cards = G.handTotal(state.players[b.player].resources);
      score += (b.type === 'city' ? 2 : 1) * (hex.number ? PIPS[hex.number] : 0) * (1 + vp * 0.25) + (cards > 0 ? 1 : 0);
    }
    if (mine) score -= 100;
    if (!best || score > best.score) best = { id: hex.id, score };
  }
  return best.id;
}

export function chooseStealTarget(state, pid, candidates) {
  return candidates.slice().sort((a, b) => {
    const va = G.victoryPoints(state, a, { includeHidden: false });
    const vb = G.victoryPoints(state, b, { includeHidden: false });
    if (vb !== va) return vb - va;
    return G.handTotal(state.players[b].resources) - G.handTotal(state.players[a].resources);
  })[0];
}

export function chooseDiscard(state, pid) {
  const need = state.discards[pid];
  const p = state.players[pid];
  const hand = { ...p.resources };
  const w = needWeights(state, pid);
  const out = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  for (let i = 0; i < need; i++) {
    let pick = null;
    for (const r of RESOURCES) {
      if (hand[r] <= 0) continue;
      const keepScore = w[r] / hand[r];
      if (!pick || keepScore < pick.s) pick = { r, s: keepScore };
    }
    hand[pick.r]--;
    out[pick.r]++;
  }
  return out;
}

/** Would `pid` accept: they receive `receive` and pay `pay`. */
/**
 * A computer asked to swap one random development card each. It keeps its
 * hidden victory points safe, and won't help a player close to winning.
 */
export function evaluateDevSwap(state, pid, proposer) {
  const p = state.players[pid];
  if (!p.dev.length) return false;
  if (p.dev.some((c) => c.type === 'victory')) return false;
  return G.victoryPoints(state, proposer, { includeHidden: false }) < state.config.target - 2;
}

export function evaluateOffer(state, pid, receive, pay, proposer) {
  const p = state.players[pid];
  for (const r of RESOURCES) if ((pay[r] || 0) > p.resources[r]) return false;
  // A gift costs nothing: always take it.
  if (G.handTotal(receive) > 0 && G.handTotal(pay) === 0) return true;
  const proposerVp = G.victoryPoints(state, proposer, { includeHidden: false });
  if (proposerVp >= state.config.target - 2) return false;
  const w = needWeights(state, pid);
  let gain = 0;
  let loss = 0;
  for (const r of RESOURCES) {
    gain += (receive[r] || 0) * w[r];
    loss += (pay[r] || 0) * w[r];
  }
  return gain > loss + 0.15 && gain >= 1;
}

export function setupMove(state, pid) {
  if (state.step === 'settlement') {
    return { type: 'setupSettlement', vertex: bestSettlementSpot(state, pid, { setup: true }) };
  }
  const from = state.setup.lastVertex;
  let best = null;
  for (const e of G.validRoadSpots(state, pid, { fromVertex: from })) {
    const [a, b] = state.board.edges[e].v;
    const far = a === from ? b : a;
    let s = 0;
    for (const w of state.board.vertices[far].adj) {
      if (w === from) continue;
      if (G.canPlaceSettlement(state, pid, w, { setup: true })) s = Math.max(s, vertexValue(state, pid, w));
    }
    if (!best || s > best.s) best = { e, s };
  }
  if (!best) {
    // A spot with no land edge left: sail out instead.
    const ships = G.validShipSpots(state, pid, { fromVertex: from });
    return { type: 'setupShip', edge: ships[0] };
  }
  return { type: 'setupRoad', edge: best.e };
}

/** Gold: take what the current goal is short of, else what is scarce. */
export function chooseGold(state, pid) {
  const n = G.goldOwed(state, pid);
  const w = needWeights(state, pid);
  const out = G.emptyHand();
  const bank = { ...state.bank };
  for (let i = 0; i < n; i++) {
    const r = RESOURCES.filter((x) => bank[x] > 0).sort((a, b) => w[b] * RARITY[b] - w[a] * RARITY[a])[0];
    if (!r) break;
    out[r]++;
    bank[r]--;
    w[r] *= 0.6;
  }
  return out;
}

/**
 * Decide and perform one action for the AI that must act. Returns a short
 * description of what it did, or null if it ended its turn.
 */
export function act(state, pid) {
  if (state.phase === 'setup') {
    const m = setupMove(state, pid);
    if (m.type === 'setupSettlement') G.placeSetupSettlement(state, pid, m.vertex);
    else if (m.type === 'setupShip') G.placeSetupShip(state, pid, m.edge);
    else G.placeSetupRoad(state, pid, m.edge);
    return m.type;
  }
  if (state.step === 'discard') {
    G.discard(state, pid, chooseDiscard(state, pid));
    return 'discard';
  }
  if (state.step === 'gold' && state.goldPicks[pid]) {
    G.chooseGold(state, pid, chooseGold(state, pid));
    return 'gold';
  }
  if (state.current !== pid) return null;
  const p = state.players[pid];
  const playable = G.playableDevCards(state, pid);

  switch (state.step) {
    case 'preroll':
      if (playable.includes('knight') && wantsEarlyKnight(state, pid)) {
        G.playKnight(state, pid);
        return 'knight';
      }
      G.rollDice(state, pid);
      return 'roll';
    case 'robber':
      if (G.isSea(state)) {
        const land = chooseRobberHex(state, pid);
        const sea = choosePirateHex(state, pid);
        if (sea && sea.score > robberScore(state, pid, land)) {
          G.movePirate(state, pid, sea.id);
          return 'pirate';
        }
        G.moveRobber(state, pid, land);
        return 'robber';
      }
      G.moveRobber(state, pid, chooseRobberHex(state, pid));
      return 'robber';
    case 'steal':
      G.steal(state, pid, chooseStealTarget(state, pid, state.stealFrom));
      return 'steal';
    case 'roadBuilding': {
      if (G.isSea(state)) {
        const plan = roadPlan(state, pid);
        if (plan && p.pieces[plan.kind] > 0) {
          if (plan.kind === 'ship') G.buildShip(state, pid, plan.edge); else G.buildRoad(state, pid, plan.edge);
          return plan.kind;
        }
      }
      const e = p.pieces.road > 0 ? anyRoad(state, pid) : null;
      if (e === null) {
        const ship = p.pieces.ship > 0 ? G.validShipSpots(state, pid)[0] : undefined;
        if (ship !== undefined) { G.buildShip(state, pid, ship); return 'ship'; }
        G.skipFreeRoads(state, pid);
        return 'skip';
      }
      G.buildRoad(state, pid, e);
      return 'road';
    }
    default:
      break;
  }

  // Main step.
  if (playable.length) {
    if (playable.includes('knight') && wantsEarlyKnight(state, pid)) {
      G.playKnight(state, pid);
      return 'knight';
    }
    const g = goal(state, pid);
    const lack = missing(p.resources, COSTS[g]);
    const lackList = Object.entries(lack).flatMap(([r, n]) => Array(n).fill(r));
    if (playable.includes('yearOfPlenty') && lackList.length >= 1 && lackList.length <= 2) {
      const r1 = lackList[0];
      const r2 = lackList[1] || lackList[0];
      if (state.bank[r1] > 0 && state.bank[r2] > (r1 === r2 ? 1 : 0)) {
        G.playYearOfPlenty(state, pid, r1, r2);
        return 'yearOfPlenty';
      }
    }
    if (playable.includes('monopoly')) {
      let best = null;
      for (const r of RESOURCES) {
        const others = state.players.reduce((s, o) => s + (o.id === pid ? 0 : o.resources[r]), 0);
        if (!best || others > best.n) best = { r, n: others };
      }
      if (best.n >= 4) {
        G.playMonopoly(state, pid, best.r);
        return 'monopoly';
      }
    }
    if (playable.includes('roadBuilding') && (g === 'road' || g === 'ship' || roadPlan(state, pid))) {
      if (G.freePieceSpots(state, pid)) {
        G.playRoadBuilding(state, pid);
        return 'roadBuilding';
      }
    }
  }

  if (p.pieces.city > 0 && G.canAfford(p.resources, COSTS.city)) {
    const v = bestCitySpot(state, pid);
    if (v !== null) { G.buildCity(state, pid, v); return 'city'; }
  }
  if (p.pieces.settlement > 0 && G.canAfford(p.resources, COSTS.settlement)) {
    const v = bestSettlementSpot(state, pid);
    if (v !== null) { G.buildSettlement(state, pid, v); return 'settlement'; }
  }
  const g = goal(state, pid);
  if (G.isSea(state) && p.pieces.ship > 0 && p.pieces.settlement > 0 && G.canAfford(p.resources, COSTS.ship) &&
      (g === 'ship' || !G.canAfford(p.resources, COSTS[g]))) {
    // Sail toward a new island whenever the main goal is out of reach.
    const plan = roadPlan(state, pid);
    if (plan && plan.kind === 'ship') { G.buildShip(state, pid, plan.edge); return 'ship'; }
  }
  if (p.pieces.road > 0 && G.canAfford(p.resources, COSTS.road)) {
    const needRoad = !G.validSettlementSpots(state, pid).length && p.pieces.settlement > 0;
    const plan = needRoad ? roadPlan(state, pid) : null;
    const settlementShort = !G.canAfford(p.resources, { ...COSTS.road, ...COSTS.settlement, lumber: 2, brick: 2 });
    if (plan && plan.kind === 'road' && (settlementShort || needRoad)) { G.buildRoad(state, pid, plan.edge); return 'road'; }
    // Late game: push for Longest Road when we have spare wood and brick.
    if (!needRoad && p.resources.lumber >= 2 && p.resources.brick >= 2 && p.pieces.settlement === 0) {
      const e = anyRoad(state, pid);
      if (e !== null) { G.buildRoad(state, pid, e); return 'road'; }
    }
  }
  if (state.deck.length && G.canAfford(p.resources, COSTS.dev) &&
      (g === 'dev' || (g !== 'city' && !G.canAfford(p.resources, COSTS[g]) && G.handTotal(p.resources) >= 6))) {
    G.buyDevCard(state, pid);
    return 'dev';
  }
  // Between turns (special building phase) only building is allowed.
  if (state.step === 'specialBuild') {
    G.endTurn(state, pid);
    return null;
  }
  // Once per turn, offer another computer a 1-for-1 swap for a missing card.
  if (state.aiTradeTurn !== state.turn) {
    state.aiTradeTurn = state.turn;
    const lack = missing(p.resources, COSTS[g]);
    const lackList = Object.keys(lack);
    if (lackList.length === 1 && lack[lackList[0]] === 1) {
      const want = lackList[0];
      const spare = RESOURCES.filter((r) => r !== want && p.resources[r] > (COSTS[g][r] || 0))
        .sort((a, b) => (p.resources[b] - (COSTS[g][b] || 0)) - (p.resources[a] - (COSTS[g][a] || 0)));
      for (const give of spare) {
        const offer = { [give]: 1 };
        const ask = { [want]: 1 };
        const partner = state.players.find((o) => o.ai && o.id !== pid && evaluateOffer(state, o.id, offer, ask, pid));
        if (partner) {
          G.playerTrade(state, pid, partner.id, offer, ask);
          return 'playerTrade';
        }
      }
    }
  }

  // Trade toward the main goal, or failing that toward anything else useful.
  const fallbacks = [g];
  if (p.pieces.settlement > 0 && G.validSettlementSpots(state, pid).length) fallbacks.push('settlement');
  if (p.pieces.city > 0 && G.validCitySpots(state, pid).length) fallbacks.push('city');
  if (state.deck.length) fallbacks.push('dev');
  for (const target of fallbacks) {
    const t = tradeToward(state, pid, COSTS[target]);
    if (t) { G.bankTrade(state, pid, t.give, t.get); return 'trade'; }
  }
  // Too many cards and a 7 is coming eventually: convert surplus.
  if (G.handTotal(p.resources) > 7 && state.deck.length && G.canAfford(p.resources, COSTS.dev)) {
    G.buyDevCard(state, pid);
    return 'dev';
  }
  G.endTurn(state, pid);
  return null;
}
