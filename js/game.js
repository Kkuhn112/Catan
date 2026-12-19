// Rules engine. All game state lives in one plain, JSON-serialisable object
// so it can be saved, restored and inspected. Every action validates itself
// and throws a RuleError with a player-facing message when it is not allowed.

import {
  RESOURCES, RESOURCE_INFO, TERRAIN_INFO, COSTS, PIECES, DEV_INFO, PIPS, PLAYER_COLORS, boardSpec, SEA_SPEC,
} from './constants.js';
import { generateBoard } from './board.js';
import { mathRng } from './rng.js';

export class RuleError extends Error {}
const fail = (msg) => { throw new RuleError(msg); };

export const emptyHand = () => Object.fromEntries(RESOURCES.map((r) => [r, 0]));
export const handTotal = (hand) => RESOURCES.reduce((s, r) => s + (hand[r] || 0), 0);
export const canAfford = (hand, cost) => Object.entries(cost).every(([r, n]) => hand[r] >= n);

function formatHand(hand) {
  return RESOURCES.filter((r) => hand[r] > 0)
    .map((r) => `${hand[r]} ${RESOURCE_INFO[r].label}`)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Creation

/**
 * @param {object} config
 * @param {{name:string, color:string, ai:boolean}[]} config.players
 * @param {'classic'|'random'} [config.shape]
 * @param {'standard'|'random'} [config.layout]
 * @param {string} [config.seed]
 * @param {number} [config.target]
 * @param {'standard'|'large'} [config.size]
 * @param {boolean} [config.lakes]
 * @param {number} [config.firstPlayer] seat that starts; drawn at random if omitted
 */
export function createGame(config, rng = mathRng) {
  const seas = !!config.seas;
  const board = generateBoard({ shape: config.shape, layout: config.layout, seed: config.seed, size: seas ? 'standard' : config.size, lakes: !seas && config.lakes, seas });
  const spec = boardSpec(board.size);
  const maxPlayers = seas ? SEA_SPEC.maxPlayers : spec.maxPlayers;
  if (config.players.length > maxPlayers) throw new RuleError(`This map seats at most ${maxPlayers} players.`);
  const deck = [];
  for (const [type, n] of Object.entries(spec.deck)) for (let i = 0; i < n; i++) deck.push(type);
  rng.shuffle(deck);

  const players = config.players.map((p, id) => ({
    id,
    name: p.name,
    color: p.color,
    colorHex: (PLAYER_COLORS.find((c) => c.id === p.color) || PLAYER_COLORS[id % PLAYER_COLORS.length]).hex,
    colorInk: (PLAYER_COLORS.find((c) => c.id === p.color) || PLAYER_COLORS[id % PLAYER_COLORS.length]).ink,
    ai: !!p.ai,
    resources: emptyHand(),
    dev: [],
    knights: 0,
    pieces: { ...PIECES },
    roadLength: 0,
    islands: [], // small islands this player has settled (island seas)
  }));
  // The first player is drawn at random; play then goes round the table.
  const n = players.length;
  const first = Number.isInteger(config.firstPlayer) && config.firstPlayer >= 0 && config.firstPlayer < n
    ? config.firstPlayer : rng.int(n);
  const round = Array.from({ length: n }, (_, i) => (first + i) % n);
  const order = [...round, ...round.slice().reverse()];

  const robber = board.hexes.find((h) => h.terrain === 'desert' || h.terrain === 'lake').id;
  const state = {
    version: 1,
    config: {
      shape: board.shape,
      layout: board.layout,
      seed: board.seed,
      size: board.size,
      lakes: board.lakeMode,
      seas,
      target: config.target || (seas ? SEA_SPEC.target : 10),
      turnTime: Math.max(0, Number(config.turnTime) || 0), // seconds per turn, 0 = untimed
    },
    board,
    players,
    buildings: {}, // vertexId -> { player, type: 'settlement'|'city' }
    ships: {}, // edgeId -> playerId (island seas)
    shipBuilt: {}, // edgeId -> turn the ship was built
    shipMoved: 0, // the last turn a ship was moved; one move a turn
    pirate: seas ? board.pirateStart : null, // sea hex id
    goldPicks: {}, // playerId -> resources owed from gold fields
    roads: {}, // edgeId -> playerId
    robber,
    bank: Object.fromEntries(RESOURCES.map((r) => [r, spec.bank])),
    deck,
    phase: 'setup', // setup | play | over
    step: 'settlement', // setup: settlement|road ; play: preroll|discard|robber|steal|main|roadBuilding
    setup: { order, index: 0, lastVertex: null },
    current: order[0],
    turn: 1,
    dice: null,
    devPlayed: false,
    discards: {},
    stealFrom: [],
    resume: null,
    freeRoads: 0,
    specialBuild: null, // { from, queue } between turns with five or six players
    duel: null, // { id, a, b, startAt, bot } while two players duel
    duelTurn: 0, // the last turn a duel was fought, one per turn
    lastDuel: null, // { seq, winner, loser, resource } for the result toast
    longestRoad: null,
    largestArmy: null,
    winner: null,
    lastProduction: null,
    log: [],
    seq: 0,
  };
  log(state, `${players[first].name} is drawn to go first. Each player places a settlement and a road, then again in reverse order.`, first, 'system');
  return state;
}

export function log(state, text, player = null, kind = 'info') {
  state.log.push({ id: ++state.seq, text, player, kind, turn: state.turn });
  if (state.log.length > 250) state.log.splice(0, state.log.length - 250);
}

// ---------------------------------------------------------------------------
// Queries

export const currentPlayer = (state) => state.players[state.current];

export function victoryPoints(state, pid, { includeHidden = true } = {}) {
  let vp = 0;
  for (const b of Object.values(state.buildings)) {
    if (b.player === pid) vp += b.type === 'city' ? 2 : 1;
  }
  if (state.longestRoad === pid) vp += 2;
  if (state.largestArmy === pid) vp += 2;
  if (includeHidden) vp += state.players[pid].dev.filter((c) => c.type === 'victory').length;
  vp += islandBonus(state, pid);
  return vp;
}

/** Bonus points for the first settlement on each small island (island seas). */
export function islandBonus(state, pid) {
  const islands = state.players[pid].islands;
  return islands && islands.length ? islands.length * SEA_SPEC.islandBonus : 0;
}

export const routeAward = (state) => (isSea(state) ? 'Longest Trade Route' : 'Longest Road');

export const isSea = (state) => !!(state.board && state.board.sea);

export function tradeRatios(state, pid) {
  const ratios = Object.fromEntries(RESOURCES.map((r) => [r, 4]));
  for (const [vid, b] of Object.entries(state.buildings)) {
    if (b.player !== pid) continue;
    const h = state.board.vertices[vid].harbor;
    if (!h) continue;
    if (h === 'any') for (const r of RESOURCES) ratios[r] = Math.min(ratios[r], 3);
    else ratios[h] = 2;
  }
  return ratios;
}

function vertexFreeByDistance(state, vid) {
  if (state.buildings[vid]) return false;
  return state.board.vertices[vid].adj.every((a) => !state.buildings[a]);
}

export function canPlaceSettlement(state, pid, vid, { setup = false } = {}) {
  const vertex = state.board.vertices[vid];
  if (!vertex || !vertex.hexes.length) return false; // open sea
  if (!vertexFreeByDistance(state, vid)) return false;
  if (setup) {
    // With island seas everyone starts on the main island.
    return !isSea(state) || vertex.hexes.some((h) => state.board.hexes[h].island === 0);
  }
  return vertex.edges.some((e) => state.roads[e] === pid || (state.ships && state.ships[e] === pid));
}

const edgeTaken = (state, eid) => state.roads[eid] !== undefined || (state.ships && state.ships[eid] !== undefined);

export function canPlaceRoad(state, pid, eid, { fromVertex = null } = {}) {
  const edge = state.board.edges[eid];
  if (!edge || !edge.hexes.length || edgeTaken(state, eid)) return false; // roads need land beside them
  if (fromVertex !== null) return edge.v.includes(fromVertex);
  // A road joins your roads or buildings. It never joins a ship directly:
  // that takes a settlement or city where they meet.
  return edge.v.some((v) => {
    const b = state.buildings[v];
    if (b) return b.player === pid;
    return state.board.vertices[v].edges.some((e) => e !== eid && state.roads[e] === pid);
  });
}

/** Ships sail on edges with water beside them, never next to the pirate. */
export function canPlaceShip(state, pid, eid, { fromVertex = null } = {}) {
  if (!isSea(state)) return false;
  const edge = state.board.edges[eid];
  if (!edge || !edge.seas.length || edge.seas.length + edge.hexes.length < 2 || edgeTaken(state, eid)) return false;
  if (state.pirate !== null && edge.seas.includes(state.pirate)) return false;
  if (fromVertex !== null) return edge.v.includes(fromVertex);
  return edge.v.some((v) => {
    const b = state.buildings[v];
    if (b) return b.player === pid;
    return state.board.vertices[v].edges.some((e) => e !== eid && state.ships[e] === pid);
  });
}

export function validShipSpots(state, pid, opts) {
  if (!isSea(state)) return [];
  return state.board.edges.filter((e) => canPlaceShip(state, pid, e.id, opts)).map((e) => e.id);
}

/**
 * Ships that may move this turn: at the open end of a route (one end touches
 * none of your buildings or other ships), not built this turn, and not next
 * to the pirate. One ship moves per turn.
 */
export function movableShips(state, pid) {
  if (!isSea(state) || state.shipMoved === state.turn) return [];
  const { edges, vertices } = state.board;
  return Object.keys(state.ships).map(Number).filter((eid) => {
    if (state.ships[eid] !== pid || state.shipBuilt[eid] === state.turn) return false;
    if (state.pirate !== null && edges[eid].seas.includes(state.pirate)) return false;
    return edges[eid].v.some((v) => {
      const b = state.buildings[v];
      if (b && b.player === pid) return false;
      return !vertices[v].edges.some((e) => e !== eid && state.ships[e] === pid);
    });
  });
}

/** Where a ship could go if moved (it leaves its current edge first). */
export function shipMoveTargets(state, pid, from) {
  if (state.ships[from] !== pid) return [];
  delete state.ships[from];
  try {
    return validShipSpots(state, pid).filter((e) => e !== from);
  } finally {
    state.ships[from] = pid;
  }
}

export function canPlaceCity(state, pid, vid) {
  const b = state.buildings[vid];
  return !!b && b.player === pid && b.type === 'settlement';
}

export function validSettlementSpots(state, pid, opts) {
  return state.board.vertices.filter((v) => canPlaceSettlement(state, pid, v.id, opts)).map((v) => v.id);
}

export function validRoadSpots(state, pid, opts) {
  return state.board.edges.filter((e) => canPlaceRoad(state, pid, e.id, opts)).map((e) => e.id);
}

export function validCitySpots(state, pid) {
  return Object.keys(state.buildings).map(Number).filter((v) => canPlaceCity(state, pid, v));
}

// Longest Road, or with island seas the longest trade route: roads and ships
// count together, but a road and a ship only join where you have a
// settlement or city.
export function longestRoadLength(state, pid) {
  const { vertices, edges } = state.board;
  const ships = state.ships || {};
  const kind = (e) => (state.roads[e] === pid ? 'road' : ships[e] === pid ? 'ship' : null);
  const mine = [...Object.keys(state.roads), ...Object.keys(ships)].map(Number).filter((e) => kind(e));
  if (!mine.length) return 0;
  const blocked = (v) => {
    const b = state.buildings[v];
    return b && b.player !== pid;
  };
  const own = (v) => {
    const b = state.buildings[v];
    return b && b.player === pid;
  };
  let best = 0;
  const used = new Set();
  const walk = (v, len, last) => {
    if (len > best) best = len;
    if (len > 0 && blocked(v)) return;
    for (const e of vertices[v].edges) {
      const k = kind(e);
      if (!k || used.has(e)) continue;
      if (last && k !== last && !own(v)) continue;
      used.add(e);
      const [a, b] = edges[e].v;
      walk(a === v ? b : a, len + 1, k);
      used.delete(e);
    }
  };
  const starts = new Set();
  for (const e of mine) edges[e].v.forEach((v) => starts.add(v));
  for (const v of starts) walk(v, 0, null);
  return best;
}

export function playableDevCards(state, pid) {
  if (state.phase !== 'play' || state.current !== pid || state.devPlayed) return [];
  if (state.step !== 'preroll' && state.step !== 'main') return [];
  return [...new Set(
    state.players[pid].dev.filter((c) => c.type !== 'victory' && c.turn < state.turn).map((c) => c.type)
  )];
}

export function stealCandidates(state, hexId, pid) {
  const hex = state.board.hexes[hexId];
  const ids = new Set();
  for (const v of hex.vertices) {
    const b = state.buildings[v];
    if (b && b.player !== pid && handTotal(state.players[b.player].resources) > 0) ids.add(b.player);
  }
  return [...ids];
}

/** Players with a ship beside sea hex `seaId` that the pirate can rob. */
export function pirateCandidates(state, seaId, pid) {
  const sea = state.board.seas[seaId];
  const ids = new Set();
  for (const e of sea.edges) {
    const owner = state.ships[e];
    if (owner !== undefined && owner !== pid && handTotal(state.players[owner].resources) > 0) ids.add(owner);
  }
  return [...ids];
}

export function discardAmount(state, pid) {
  const total = handTotal(state.players[pid].resources);
  return total > 7 ? Math.floor(total / 2) : 0;
}

// ---------------------------------------------------------------------------
// Internal mutation helpers

function pay(state, pid, cost) {
  const p = state.players[pid];
  for (const [r, n] of Object.entries(cost)) {
    p.resources[r] -= n;
    state.bank[r] += n;
  }
}

export function updateLongestRoad(state) {
  const lens = state.players.map((p) => longestRoadLength(state, p.id));
  state.players.forEach((p, i) => { p.roadLength = lens[i]; });
  const prev = state.longestRoad;
  const max = Math.max(...lens);
  if (prev !== null && lens[prev] >= 5 && lens[prev] >= max) return;
  const leaders = lens.map((l, i) => (l === max ? i : -1)).filter((i) => i >= 0);
  const next = max >= 5 && leaders.length === 1 ? leaders[0] : null;
  if (next === prev) return;
  state.longestRoad = next;
  const award = routeAward(state);
  if (next !== null) log(state, `${state.players[next].name} takes ${award} (${max}).`, next, 'award');
  else if (prev !== null) log(state, `${award} is set aside: no single player holds it.`, null, 'award');
}

function updateLargestArmy(state, pid) {
  const k = state.players[pid].knights;
  if (k < 3 || state.largestArmy === pid) return;
  const holder = state.largestArmy;
  if (holder === null || k > state.players[holder].knights) {
    state.largestArmy = pid;
    log(state, `${state.players[pid].name} takes Largest Army (${k} knights).`, pid, 'award');
  }
}

function checkWinner(state) {
  // Points built in the special building phase count from your own turn.
  if (state.phase !== 'play' || state.step === 'specialBuild') return;
  const pid = state.current;
  const vp = victoryPoints(state, pid);
  if (vp >= state.config.target) {
    state.phase = 'over';
    state.winner = pid;
    log(state, `${state.players[pid].name} wins with ${vp} victory points!`, pid, 'win');
  }
}

function requireTurn(state, pid, steps) {
  if (state.phase !== 'play') fail('The game is not in progress.');
  if (state.current !== pid) fail("It's not your turn.");
  if (state.duel) fail('Wait for the duel to finish.');
  if (steps && !steps.includes(state.step)) {
    const hint = {
      preroll: 'Roll the dice first.',
      discard: 'Waiting for players to discard.',
      robber: 'Move the bandit first.',
      gold: 'Waiting for players to choose their gold.',
      steal: 'Choose who to steal from first.',
      roadBuilding: 'Place your free roads first.',
      main: 'You have already rolled.',
      specialBuild: 'Between turns you can only build or buy development cards.',
    }[state.step];
    fail(hint || 'You cannot do that right now.');
  }
}

// ---------------------------------------------------------------------------
// Setup phase

export function placeSetupSettlement(state, pid, vid) {
  if (state.phase !== 'setup' || state.step !== 'settlement') fail('Place a road next.');
  if (state.current !== pid) fail("It's not your turn.");
  if (!canPlaceSettlement(state, pid, vid, { setup: true })) {
    fail('Settlements must be at least two corners away from any other building.');
  }
  const p = state.players[pid];
  state.buildings[vid] = { player: pid, type: 'settlement' };
  p.pieces.settlement--;
  state.setup.lastVertex = vid;
  state.step = 'road';
  const second = state.setup.index >= state.players.length;
  if (second) {
    const gained = emptyHand();
    for (const h of state.board.vertices[vid].hexes) {
      const r = terrainResource(state.board.hexes[h].terrain);
      if (r && state.bank[r] > 0) {
        p.resources[r]++;
        state.bank[r]--;
        gained[r]++;
      }
    }
    const text = handTotal(gained) ? ` and collects ${formatHand(gained)}` : '';
    log(state, `${p.name} builds a settlement${text}.`, pid, 'build');
  } else {
    log(state, `${p.name} builds a settlement.`, pid, 'build');
  }
}

export function placeSetupRoad(state, pid, eid) {
  if (state.phase !== 'setup' || state.step !== 'road') fail('Place a settlement first.');
  if (state.current !== pid) fail("It's not your turn.");
  if (!canPlaceRoad(state, pid, eid, { fromVertex: state.setup.lastVertex })) {
    fail('Your road must touch the settlement you just placed.');
  }
  state.roads[eid] = pid;
  state.players[pid].pieces.road--;
  log(state, `${state.players[pid].name} builds a road.`, pid, 'build');
  finishSetupTurn(state);
}

function finishSetupTurn(state) {
  state.setup.index++;
  state.setup.lastVertex = null;
  if (state.setup.index >= state.setup.order.length) {
    state.phase = 'play';
    state.step = 'preroll';
    state.current = state.setup.order[0];
    state.turn = 1;
    log(state, `Setup complete. ${currentPlayer(state).name} rolls first.`, null, 'system');
  } else {
    state.step = 'settlement';
    state.current = state.setup.order[state.setup.index];
  }
}

/** With island seas, the second piece of a setup turn can be a ship instead of a road. */
export function placeSetupShip(state, pid, eid) {
  if (state.phase !== 'setup' || state.step !== 'road') fail('Place a settlement first.');
  if (state.current !== pid) fail("It's not your turn.");
  if (!canPlaceShip(state, pid, eid, { fromVertex: state.setup.lastVertex })) {
    fail('Your ship must touch the settlement you just placed, on the water.');
  }
  state.ships[eid] = pid;
  state.shipBuilt[eid] = 0;
  state.players[pid].pieces.ship--;
  log(state, `${state.players[pid].name} builds a ship.`, pid, 'build');
  finishSetupTurn(state);
}

function terrainResource(terrain) {
  return { forest: 'lumber', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'ore' }[terrain] || null;
}
export { terrainResource };

// ---------------------------------------------------------------------------
// Rolling and production

export function rollDice(state, pid, dice = null, rng = mathRng) {
  requireTurn(state, pid, ['preroll']);
  const d = dice || [1 + rng.int(6), 1 + rng.int(6)];
  const total = d[0] + d[1];
  state.dice = d;
  state.rollId = (state.rollId || 0) + 1;
  state.lastProduction = null;
  log(state, `${state.players[pid].name} rolls ${total}.`, pid, 'roll');
  if (total === 7) {
    state.discards = {};
    for (const p of state.players) {
      const n = discardAmount(state, p.id);
      if (n > 0) state.discards[p.id] = n;
    }
    state.resume = 'main';
    if (Object.keys(state.discards).length) {
      state.step = 'discard';
      const names = Object.keys(state.discards).map((id) => state.players[id].name).join(', ');
      log(state, `Seven! ${names} must discard half their hand.`, null, 'robber');
    } else {
      state.step = 'robber';
      log(state, `Seven! ${state.players[pid].name} moves the bandit.`, pid, 'robber');
    }
    return d;
  }
  produce(state, total);
  state.step = 'main';
  if (Object.keys(state.goldPicks || {}).length) state.step = 'gold';
  return d;
}

function produce(state, total) {
  const demand = Object.fromEntries(RESOURCES.map((r) => [r, {}]));
  const hexes = [];
  for (const hex of state.board.hexes) {
    if (hex.number !== total) continue;
    hexes.push(hex.id);
    if (hex.id === state.robber) continue;
    if (hex.terrain === 'gold') {
      // Gold pays any resource: owed now, chosen in the 'gold' step.
      for (const v of hex.vertices) {
        const b = state.buildings[v];
        if (b) state.goldPicks[b.player] = (state.goldPicks[b.player] || 0) + (b.type === 'city' ? 2 : 1);
      }
      continue;
    }
    const r = terrainResource(hex.terrain);
    for (const v of hex.vertices) {
      const b = state.buildings[v];
      if (!b) continue;
      demand[r][b.player] = (demand[r][b.player] || 0) + (b.type === 'city' ? 2 : 1);
    }
  }
  const gained = state.players.map(() => emptyHand());
  for (const r of RESOURCES) {
    const entries = Object.entries(demand[r]);
    if (!entries.length) continue;
    const need = entries.reduce((s, [, n]) => s + n, 0);
    if (need <= state.bank[r]) {
      for (const [pid, n] of entries) gained[pid][r] += n;
    } else if (entries.length === 1) {
      gained[entries[0][0]][r] += state.bank[r];
      if (state.bank[r] < need) log(state, `The bank is short of ${RESOURCE_INFO[r].label}.`, null, 'system');
    } else {
      log(state, `The bank is short of ${RESOURCE_INFO[r].label}; no one receives any.`, null, 'system');
    }
  }
  gained.forEach((hand, pid) => {
    for (const r of RESOURCES) {
      state.players[pid].resources[r] += hand[r];
      state.bank[r] -= hand[r];
    }
    if (handTotal(hand)) log(state, `${state.players[pid].name} collects ${formatHand(hand)}.`, pid, 'produce');
  });
  state.lastProduction = { total, hexes, blocked: hexes.includes(state.robber) ? state.robber : null, gained };
  const gold = Object.keys(state.goldPicks || {});
  if (gold.length) log(state, `Gold! ${gold.map((id) => state.players[id].name).join(', ')} choose${gold.length === 1 ? 's' : ''} resources.`, null, 'produce');
  else if (!gained.some((h) => handTotal(h))) log(state, 'No one collects anything.', null, 'produce');
}

/** How many gold resources `pid` can take now (the bank may run short). */
export function goldOwed(state, pid) {
  const n = (state.goldPicks || {})[pid] || 0;
  return Math.min(n, handTotal(state.bank));
}

/** A player paid by a gold field picks the resources they want. */
export function chooseGold(state, pid, hand) {
  if (state.phase !== 'play' || state.step !== 'gold' || !state.goldPicks[pid]) fail('You have no gold to spend.');
  const n = goldOwed(state, pid);
  if (handTotal(hand) !== n) fail(`Choose ${n} resource${n === 1 ? '' : 's'}.`);
  for (const r of RESOURCES) if ((hand[r] || 0) > state.bank[r]) fail(`The bank does not have enough ${RESOURCE_INFO[r].label}.`);
  const p = state.players[pid];
  for (const r of RESOURCES) {
    p.resources[r] += hand[r] || 0;
    state.bank[r] -= hand[r] || 0;
  }
  delete state.goldPicks[pid];
  log(state, n ? `${p.name} takes ${formatHand(hand)} from the gold field.` : `${p.name} finds the bank empty.`, pid, 'produce');
  if (!Object.keys(state.goldPicks).length) state.step = 'main';
}

export function discard(state, pid, hand) {
  if (state.phase !== 'play' || state.step !== 'discard') fail('No discard is needed now.');
  const need = state.discards[pid];
  if (!need) fail('You do not need to discard.');
  const p = state.players[pid];
  if (handTotal(hand) !== need) fail(`Choose exactly ${need} cards to discard.`);
  for (const r of RESOURCES) if ((hand[r] || 0) > p.resources[r] || (hand[r] || 0) < 0) fail('You do not have those cards.');
  for (const r of RESOURCES) {
    p.resources[r] -= hand[r] || 0;
    state.bank[r] += hand[r] || 0;
  }
  delete state.discards[pid];
  log(state, `${p.name} discards ${need} cards.`, pid, 'robber');
  if (!Object.keys(state.discards).length) {
    state.step = 'robber';
    log(state, `${currentPlayer(state).name} moves the bandit.`, state.current, 'robber');
  }
}

export function moveRobber(state, pid, hexId) {
  requireTurn(state, pid, ['robber']);
  if (hexId === state.robber) fail('The bandit must move to a different hex.');
  if (!state.board.hexes[hexId]) fail('That is not a land hex.');
  state.robber = hexId;
  const hex = state.board.hexes[hexId];
  const where = hex.number ? `${TERRAIN_INFO[hex.terrain].label} (${hex.number})` : 'the Desert';
  log(state, `${state.players[pid].name} moves the bandit to ${where}.`, pid, 'robber');
  stealFromOne(state, pid, stealCandidates(state, hexId, pid));
}

/** With island seas, a 7 or a Knight can move the pirate instead of the bandit. */
export function movePirate(state, pid, seaId) {
  requireTurn(state, pid, ['robber']);
  if (!isSea(state) || !state.board.seas[seaId]) fail('The pirate sails on sea hexes only.');
  if (seaId === state.pirate) fail('The pirate must move to a different sea hex.');
  state.pirate = seaId;
  log(state, `${state.players[pid].name} moves the pirate.`, pid, 'robber');
  stealFromOne(state, pid, pirateCandidates(state, seaId, pid));
}

function stealFromOne(state, pid, targets) {
  if (targets.length === 0) {
    state.step = state.resume || 'main';
    state.resume = null;
  } else if (targets.length === 1) {
    steal(state, pid, targets[0], true);
  } else {
    state.step = 'steal';
    state.stealFrom = targets;
  }
}

export function steal(state, pid, targetId, internal = false, rng = mathRng) {
  if (!internal) {
    requireTurn(state, pid, ['steal']);
    if (!state.stealFrom.includes(targetId)) fail('You cannot steal from that player.');
  }
  const target = state.players[targetId];
  const pool = [];
  for (const r of RESOURCES) for (let i = 0; i < target.resources[r]; i++) pool.push(r);
  if (pool.length) {
    const r = pool[rng.int(pool.length)];
    target.resources[r]--;
    state.players[pid].resources[r]++;
    state.lastSteal = { thief: pid, victim: targetId, resource: r, seq: state.seq + 1 };
    log(state, `${state.players[pid].name} steals a card from ${target.name}.`, pid, 'robber');
  }
  state.stealFrom = [];
  state.step = state.resume || 'main';
  state.resume = null;
}

// ---------------------------------------------------------------------------
// Building

export function buildRoad(state, pid, eid) {
  const free = state.phase === 'play' && state.step === 'roadBuilding';
  requireTurn(state, pid, free ? ['roadBuilding'] : ['main', 'specialBuild']);
  const p = state.players[pid];
  if (p.pieces.road <= 0) fail('You have no roads left.');
  if (!free && !canAfford(p.resources, COSTS.road)) fail('A road costs 1 Lumber and 1 Brick.');
  if (!canPlaceRoad(state, pid, eid)) fail('Roads must connect to your own road, settlement or city.');
  if (!free) pay(state, pid, COSTS.road);
  state.roads[eid] = pid;
  p.pieces.road--;
  log(state, `${p.name} builds a road${free ? ' (free)' : ''}.`, pid, 'build');
  updateLongestRoad(state);
  if (free) afterFreePiece(state, pid);
  checkWinner(state);
}

/** Free roads (and ships, with island seas) can still be placed. */
export function freePieceSpots(state, pid) {
  const p = state.players[pid];
  return (p.pieces.road > 0 && validRoadSpots(state, pid).length > 0) ||
    (isSea(state) && p.pieces.ship > 0 && validShipSpots(state, pid).length > 0);
}

function afterFreePiece(state, pid) {
  state.freeRoads--;
  if (state.freeRoads <= 0 || !freePieceSpots(state, pid)) {
    state.freeRoads = 0;
    state.step = state.resume || 'main';
    state.resume = null;
  }
}

export function buildShip(state, pid, eid) {
  const free = state.phase === 'play' && state.step === 'roadBuilding';
  requireTurn(state, pid, free ? ['roadBuilding'] : ['main', 'specialBuild']);
  if (!isSea(state)) fail('Ships sail only on the island seas map.');
  const p = state.players[pid];
  if (p.pieces.ship <= 0) fail('You have no ships left.');
  if (!free && !canAfford(p.resources, COSTS.ship)) fail('A ship costs 1 Lumber and 1 Wool.');
  if (!canPlaceShip(state, pid, eid)) {
    const e = state.board.edges[eid];
    if (e && state.pirate !== null && e.seas.includes(state.pirate)) fail('Ships cannot be placed next to the pirate.');
    fail('Ships go on the water and must connect to your own ship, settlement or city.');
  }
  if (!free) pay(state, pid, COSTS.ship);
  state.ships[eid] = pid;
  state.shipBuilt[eid] = state.turn;
  p.pieces.ship--;
  log(state, `${p.name} builds a ship${free ? ' (free)' : ''}.`, pid, 'build');
  updateLongestRoad(state);
  if (free) afterFreePiece(state, pid);
  checkWinner(state);
}

/** Move one ship at the open end of a route to another legal spot. */
export function moveShip(state, pid, from, to) {
  requireTurn(state, pid, ['main']);
  if (!isSea(state)) fail('Ships sail only on the island seas map.');
  if (state.ships[from] !== pid) fail('Choose one of your ships.');
  if (state.shipMoved === state.turn) fail('You can move only one ship a turn.');
  if (state.shipBuilt[from] === state.turn) fail('A ship cannot move on the turn it was built.');
  if (!movableShips(state, pid).includes(from)) {
    const e = state.board.edges[from];
    if (state.pirate !== null && e.seas.includes(state.pirate)) fail('The pirate is blocking that ship.');
    fail('Only the ship at the open end of a route can move.');
  }
  if (!shipMoveTargets(state, pid, from).includes(to)) fail('The ship cannot sail there.');
  delete state.ships[from];
  delete state.shipBuilt[from];
  state.ships[to] = pid;
  state.shipMoved = state.turn;
  log(state, `${state.players[pid].name} moves a ship.`, pid, 'build');
  updateLongestRoad(state);
  checkWinner(state);
}

export function buildSettlement(state, pid, vid) {
  requireTurn(state, pid, ['main', 'specialBuild']);
  const p = state.players[pid];
  if (p.pieces.settlement <= 0) fail('You have no settlements left. Upgrade one to a city.');
  if (!canAfford(p.resources, COSTS.settlement)) fail('A settlement costs 1 Lumber, Brick, Wool and Grain.');
  if (!canPlaceSettlement(state, pid, vid)) {
    fail('Settlements need one of your roads and two corners of space from other buildings.');
  }
  pay(state, pid, COSTS.settlement);
  state.buildings[vid] = { player: pid, type: 'settlement' };
  p.pieces.settlement--;
  log(state, `${p.name} builds a settlement.`, pid, 'build');
  islandReward(state, pid, vid);
  updateLongestRoad(state); // a settlement can cut an opponent's road
  checkWinner(state);
}

// Island seas: the first settlement a player builds on each small island
// earns bonus points.
function islandReward(state, pid, vid) {
  if (!isSea(state)) return;
  const p = state.players[pid];
  for (const h of state.board.vertices[vid].hexes) {
    const island = state.board.hexes[h].island;
    if (island > 0 && !p.islands.includes(island)) {
      p.islands.push(island);
      log(state, `${p.name} settles a new island: +${SEA_SPEC.islandBonus} points.`, pid, 'award');
    }
  }
}

export function buildCity(state, pid, vid) {
  requireTurn(state, pid, ['main', 'specialBuild']);
  const p = state.players[pid];
  if (p.pieces.city <= 0) fail('You have no cities left.');
  if (!canAfford(p.resources, COSTS.city)) fail('A city costs 2 Grain and 3 Ore.');
  if (!canPlaceCity(state, pid, vid)) fail('Cities replace one of your settlements.');
  pay(state, pid, COSTS.city);
  state.buildings[vid] = { player: pid, type: 'city' };
  p.pieces.city--;
  p.pieces.settlement++;
  log(state, `${p.name} upgrades a settlement to a city.`, pid, 'build');
  checkWinner(state);
}

export function buyDevCard(state, pid) {
  requireTurn(state, pid, ['main', 'specialBuild']);
  const p = state.players[pid];
  if (!state.deck.length) fail('The development deck is empty.');
  if (!canAfford(p.resources, COSTS.dev)) fail('A development card costs 1 Wool, Grain and Ore.');
  pay(state, pid, COSTS.dev);
  const type = state.deck.pop();
  p.dev.push({ type, turn: state.turn });
  log(state, `${p.name} buys a development card.`, pid, 'dev');
  checkWinner(state);
  return type;
}

// ---------------------------------------------------------------------------
// Development cards

function takeDevCard(state, pid, type) {
  if (state.devPlayed) fail('You can only play one development card per turn.');
  const p = state.players[pid];
  const idx = p.dev.findIndex((c) => c.type === type && c.turn < state.turn);
  if (idx < 0) {
    if (p.dev.some((c) => c.type === type)) fail('You cannot play a card on the turn you bought it.');
    fail(`You do not have a ${DEV_INFO[type].label} card.`);
  }
  p.dev.splice(idx, 1);
  state.devPlayed = true;
}

export function playKnight(state, pid) {
  requireTurn(state, pid, ['preroll', 'main']);
  takeDevCard(state, pid, 'knight');
  const p = state.players[pid];
  p.knights++;
  state.resume = state.step;
  state.step = 'robber';
  log(state, `${p.name} plays a Knight.`, pid, 'dev');
  updateLargestArmy(state, pid);
  checkWinner(state);
}

export function playRoadBuilding(state, pid) {
  requireTurn(state, pid, ['preroll', 'main']);
  const p = state.players[pid];
  if (!freePieceSpots(state, pid)) fail(isSea(state) ? 'There is nowhere to build a road or ship.' : 'There is nowhere to build a road.');
  takeDevCard(state, pid, 'roadBuilding');
  state.freeRoads = Math.min(2, p.pieces.road + (isSea(state) ? p.pieces.ship : 0));
  state.resume = state.step;
  state.step = 'roadBuilding';
  log(state, `${p.name} plays Road Building.`, pid, 'dev');
}

export function playYearOfPlenty(state, pid, r1, r2) {
  requireTurn(state, pid, ['preroll', 'main']);
  if (!RESOURCES.includes(r1) || !RESOURCES.includes(r2)) fail('Choose two resources.');
  const need = emptyHand();
  need[r1]++;
  need[r2]++;
  for (const r of RESOURCES) if (need[r] > state.bank[r]) fail(`The bank does not have enough ${RESOURCE_INFO[r].label}.`);
  takeDevCard(state, pid, 'yearOfPlenty');
  const p = state.players[pid];
  for (const r of RESOURCES) {
    p.resources[r] += need[r];
    state.bank[r] -= need[r];
  }
  log(state, `${p.name} plays Year of Plenty and takes ${formatHand(need)}.`, pid, 'dev');
}

export function playMonopoly(state, pid, resource) {
  requireTurn(state, pid, ['preroll', 'main']);
  if (!RESOURCES.includes(resource)) fail('Choose a resource.');
  takeDevCard(state, pid, 'monopoly');
  const p = state.players[pid];
  let taken = 0;
  for (const other of state.players) {
    if (other.id === pid) continue;
    taken += other.resources[resource];
    other.resources[resource] = 0;
  }
  p.resources[resource] += taken;
  log(state, `${p.name} plays Monopoly on ${RESOURCE_INFO[resource].label} and collects ${taken}.`, pid, 'dev');
}

// ---------------------------------------------------------------------------
// Trading

export function bankTrade(state, pid, give, get) {
  requireTurn(state, pid, ['main']);
  if (!RESOURCES.includes(give) || !RESOURCES.includes(get)) fail('Choose resources to trade.');
  if (give === get) fail('Pick two different resources.');
  const ratio = tradeRatios(state, pid)[give];
  const p = state.players[pid];
  if (p.resources[give] < ratio) fail(`You need ${ratio} ${RESOURCE_INFO[give].label} for that trade.`);
  if (state.bank[get] < 1) fail(`The bank is out of ${RESOURCE_INFO[get].label}.`);
  p.resources[give] -= ratio;
  state.bank[give] += ratio;
  p.resources[get]++;
  state.bank[get]--;
  log(state, `${p.name} trades ${ratio} ${RESOURCE_INFO[give].label} for 1 ${RESOURCE_INFO[get].label}${ratio < 4 ? ' at a harbor' : ' with the bank'}.`, pid, 'trade');
}

/** The current player gives `give` to `partner` and receives `get`. */
export function playerTrade(state, pid, partnerId, give, get) {
  requireTurn(state, pid, ['main']);
  if (partnerId === pid || !state.players[partnerId]) fail('Choose another player to trade with.');
  // Gifts are allowed: you may give cards and ask for nothing back. Asking
  // for cards while offering nothing is not.
  if (!handTotal(give)) fail('Offer at least one card.');
  const p = state.players[pid];
  const q = state.players[partnerId];
  for (const r of RESOURCES) {
    if ((give[r] || 0) && (get[r] || 0)) fail('You cannot give and receive the same resource.');
    if ((give[r] || 0) > p.resources[r]) fail('You do not have those cards.');
    if ((get[r] || 0) > q.resources[r]) fail(`${q.name} does not have those cards.`);
  }
  for (const r of RESOURCES) {
    p.resources[r] += (get[r] || 0) - (give[r] || 0);
    q.resources[r] += (give[r] || 0) - (get[r] || 0);
  }
  log(state, handTotal(get)
    ? `${p.name} trades ${formatHand(give)} to ${q.name} for ${formatHand(get)}.`
    : `${p.name} gives ${formatHand(give)} to ${q.name} as a gift.`, pid, 'trade');
}

// Offers between players. The current player proposes; every other player
// answers; the proposer then completes the trade with one who accepted.

function cleanHand(hand) {
  return Object.fromEntries(RESOURCES.map((r) => [r, Math.max(0, Math.floor(Number(hand && hand[r]) || 0))]));
}

export function proposeTrade(state, pid, give, get) {
  requireTurn(state, pid, ['main']);
  const g = cleanHand(give);
  const w = cleanHand(get);
  if (!handTotal(g)) fail('Offer at least one card. You can ask for nothing back, but not for cards for free.');
  const p = state.players[pid];
  for (const r of RESOURCES) {
    if (g[r] && w[r]) fail('You cannot give and receive the same resource.');
    if (g[r] > p.resources[r]) fail('You do not have those cards.');
  }
  const responses = {};
  for (const o of state.players) if (o.id !== pid) responses[o.id] = 'pending';
  state.offerSeq = (state.offerSeq || 0) + 1;
  state.offer = { id: state.offerSeq, from: pid, give: g, get: w, responses };
  log(state, handTotal(w) ? `${p.name} offers ${formatHand(g)} for ${formatHand(w)}.` : `${p.name} offers ${formatHand(g)} as a gift.`, pid, 'trade');
}

export function respondTrade(state, pid, accept) {
  const offer = state.offer;
  if (state.phase !== 'play' || !offer) fail('That offer is no longer open.');
  if (pid === offer.from || !(pid in offer.responses)) fail('You cannot answer your own offer.');
  if (accept) {
    const p = state.players[pid];
    if (RESOURCES.some((r) => offer.get[r] > p.resources[r])) fail('You do not have the cards they asked for.');
  }
  offer.responses[pid] = accept ? 'accept' : 'decline';
}

export function acceptTrade(state, pid, partnerId) {
  requireTurn(state, pid, ['main']);
  const offer = state.offer;
  if (!offer || offer.from !== pid) fail('There is no open offer.');
  if (offer.responses[partnerId] !== 'accept') fail('That player has not accepted.');
  playerTrade(state, pid, partnerId, offer.give, offer.get);
  state.offer = null;
}

export function cancelTrade(state, pid) {
  if (state.offer && state.offer.from === pid) state.offer = null;
}

// ---------------------------------------------------------------------------
// Development card swaps
//
// The current player may offer to swap development cards with another
// player. It follows one fixed path: propose, the other player accepts, then
// the proposer confirms. Both need at least one development card, and neither
// chooses: one random card from each hand changes sides. A card received this
// way counts as new, so it cannot be played on the turn it arrives.

export function proposeDevSwap(state, pid, target) {
  requireTurn(state, pid, ['main']);
  const p = state.players[pid];
  const q = state.players[target];
  if (!q || target === pid) fail('Choose another player to swap with.');
  if (!p.dev.length) fail('You need at least one development card to swap.');
  if (!q.dev.length) fail(`${q.name} has no development cards to swap.`);
  state.devSwapSeq = (state.devSwapSeq || 0) + 1;
  state.devSwap = { id: state.devSwapSeq, from: pid, to: target, status: 'pending' };
  log(state, `${p.name} offers ${q.name} a swap of one random development card each.`, pid, 'trade');
}

export function respondDevSwap(state, pid, accept) {
  const sw = state.devSwap;
  if (state.phase !== 'play' || !sw || sw.status !== 'pending') fail('That swap is no longer open.');
  if (sw.to !== pid) fail('That swap was not offered to you.');
  if (accept && !state.players[pid].dev.length) fail('You have no development cards to swap.');
  sw.status = accept ? 'accept' : 'decline';
  log(state, `${state.players[pid].name} ${accept ? 'accepts' : 'declines'} the swap.`, pid, 'trade');
}

export function confirmDevSwap(state, pid, rng = mathRng) {
  requireTurn(state, pid, ['main']);
  const sw = state.devSwap;
  if (!sw || sw.from !== pid) fail('There is no swap to confirm.');
  if (sw.status !== 'accept') fail(`${state.players[sw.to].name} has not accepted the swap.`);
  const p = state.players[pid];
  const q = state.players[sw.to];
  if (!p.dev.length || !q.dev.length) { state.devSwap = null; fail('Both players need a development card to swap.'); }
  const a = p.dev.splice(rng.int(p.dev.length), 1)[0];
  const b = q.dev.splice(rng.int(q.dev.length), 1)[0];
  p.dev.push({ type: b.type, turn: state.turn });
  q.dev.push({ type: a.type, turn: state.turn });
  state.devSwap = null;
  state.lastDevSwap = { seq: state.seq + 1, from: pid, to: q.id, fromGot: b.type, toGot: a.type };
  log(state, `${p.name} and ${q.name} swap a random development card.`, pid, 'trade');
  checkWinner(state);
}

export function cancelDevSwap(state, pid) {
  if (state.devSwap && state.devSwap.from === pid) state.devSwap = null;
}

/**
 * A copy of the state safe to send to one player over the network: other
 * players' cards and the deck order are hidden.
 */
export function redactFor(state, seat) {
  const copy = JSON.parse(JSON.stringify(state));
  if (state.phase !== 'over') {
    copy.deck = copy.deck.map(() => 'hidden');
    for (const p of copy.players) {
      delete p.clientId;
      if (p.id === seat) continue;
      p.handCount = handTotal(p.resources);
      p.resources = emptyHand();
      p.dev = p.dev.map((c) => ({ type: 'hidden', turn: c.turn }));
    }
    if (copy.lastSteal && copy.lastSteal.thief !== seat && copy.lastSteal.victim !== seat) copy.lastSteal.resource = null;
    if (copy.lastDevSwap) {
      // Each card is known to the player who gave it and the one who got it.
      if (copy.lastDevSwap.from !== seat && copy.lastDevSwap.to !== seat) {
        copy.lastDevSwap.fromGot = null;
        copy.lastDevSwap.toGot = null;
      }
    }
    if (copy.lastDuel && copy.lastDuel.winner !== seat && copy.lastDuel.loser !== seat) copy.lastDuel.resource = null;
  } else {
    for (const p of copy.players) delete p.clientId;
  }
  return copy;
}

/** Number of resource cards a player holds, also on a redacted state. */
export function cardCount(player) {
  return player.handCount !== undefined ? player.handCount : handTotal(player.resources);
}

/** Give up any remaining free roads from Road Building. */
export function skipFreeRoads(state, pid) {
  requireTurn(state, pid, ['roadBuilding']);
  state.freeRoads = 0;
  state.step = state.resume || 'main';
  state.resume = null;
}

// ---------------------------------------------------------------------------
// Duels
//
// Once a turn, during the main step, the player whose turn it is can challenge
// another player to a short pistol duel (played in js/duel.js). The winner takes
// one random resource card from the loser; a draw changes nothing.

export const DUEL_COUNTDOWN_MS = 3000;
export const DUEL_FIGHT_MS = 15000;

export function startDuel(state, pid, target, { now = Date.now(), bot = false } = {}) {
  requireTurn(state, pid, ['main']);
  if (state.duelTurn === state.turn) fail('You can only fight one duel a turn.');
  if (target === pid || !state.players[target]) fail('Choose another player to duel.');
  state.offer = null;
  state.devSwap = null;
  state.duel = { id: state.seq + 1, a: pid, b: target, startAt: now, bot: !!bot };
  state.duelTurn = state.turn;
  log(state, `${state.players[pid].name} challenges ${state.players[target].name} to a duel.`, pid, 'system');
}

/** Settle the duel: `winner` is a seat, or null for a draw. */
export function resolveDuel(state, winner, rng = mathRng) {
  const d = state.duel;
  if (!d) return;
  state.duel = null;
  if (winner !== d.a && winner !== d.b) {
    log(state, `The duel between ${state.players[d.a].name} and ${state.players[d.b].name} ends in a draw.`, null, 'system');
    state.lastDuel = { seq: state.seq + 1, winner: null, loser: null, a: d.a, b: d.b, resource: null };
    return;
  }
  const loser = winner === d.a ? d.b : d.a;
  const from = state.players[loser];
  const pool = [];
  for (const r of RESOURCES) for (let i = 0; i < from.resources[r]; i++) pool.push(r);
  let resource = null;
  if (pool.length) {
    resource = pool[rng.int(pool.length)];
    from.resources[resource]--;
    state.players[winner].resources[resource]++;
  }
  state.lastDuel = { seq: state.seq + 1, winner, loser, a: d.a, b: d.b, resource };
  log(state, `${state.players[winner].name} wins the duel${resource ? ` and takes a card from ${from.name}` : ''}.`, winner, 'system');
}

// ---------------------------------------------------------------------------
// Turn flow

/** Five or six players build between turns, so nobody waits too long. */
export function usesSpecialBuild(state) {
  return state.players.length >= 5;
}

export function endTurn(state, pid) {
  requireTurn(state, pid, ['main', 'specialBuild']);
  const n = state.players.length;
  state.offer = null;
  state.devSwap = null;
  if (state.step === 'main' && usesSpecialBuild(state)) {
    // Special building phase: each other player in turn may build or buy.
    state.specialBuild = { from: pid, queue: Array.from({ length: n - 1 }, (_, i) => (pid + 1 + i) % n) };
    log(state, 'Special building phase: the other players may build in turn.', null, 'system');
  }
  if (state.specialBuild) {
    const next = state.specialBuild.queue.shift();
    if (next !== undefined) {
      state.current = next;
      state.step = 'specialBuild';
      return;
    }
    state.current = state.specialBuild.from;
    state.specialBuild = null;
  }
  state.current = (state.current + 1) % n;
  state.turn++;
  state.step = 'preroll';
  state.devPlayed = false;
  state.dice = null;
  state.lastProduction = null;
  state.offer = null;
  checkWinner(state);
}

/** Who needs to act next. Returns player ids. */
export function pendingActors(state) {
  if (state.phase === 'over' || state.duel) return [];
  if (state.phase === 'play' && state.step === 'discard') return Object.keys(state.discards).map(Number);
  if (state.phase === 'play' && state.step === 'gold') return Object.keys(state.goldPicks).map(Number);
  return [state.current];
}

export function hexPips(hex) {
  return hex.number ? PIPS[hex.number] : 0;
}
