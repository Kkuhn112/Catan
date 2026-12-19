import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateBoard } from '../js/board.js';
import * as G from '../js/game.js';
import { TERRAIN_COUNTS, NUMBER_TOKENS, RESOURCES } from '../js/constants.js';

const players = (n = 4) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: 'vermilion', ai: false }));

function hexAdj(board) {
  const key = new Map(board.hexes.map((h) => [`${h.q},${h.r}`, h]));
  const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  return (h) => dirs.map(([a, b]) => key.get(`${h.q + a},${h.r + b}`)).filter(Boolean);
}

function checkBoard(board) {
  assert.equal(board.hexes.length, 19);
  const counts = {};
  for (const h of board.hexes) counts[h.terrain] = (counts[h.terrain] || 0) + 1;
  assert.deepEqual(counts, { ...TERRAIN_COUNTS, ...counts });
  for (const [t, n] of Object.entries(TERRAIN_COUNTS)) assert.equal(counts[t], n, t);
  const nums = board.hexes.filter((h) => h.number).map((h) => h.number).sort((a, b) => a - b);
  assert.deepEqual(nums, NUMBER_TOKENS.slice().sort((a, b) => a - b));
  assert.equal(board.hexes.find((h) => h.terrain === 'desert').number, null);
  const adj = hexAdj(board);
  for (const h of board.hexes) {
    if (h.number === 6 || h.number === 8) {
      for (const n of adj(h)) assert.ok(n.number !== 6 && n.number !== 8, 'red numbers touch');
    }
  }
  assert.equal(board.harbors.length, 9);
  const harborVertices = board.harbors.flatMap((h) => board.edges[h.edge].v);
  assert.equal(new Set(harborVertices).size, 18, 'harbors share a corner');
  for (const h of board.harbors) assert.equal(board.edges[h.edge].hexes.length, 1, 'harbor not on coast');
  // Vertices have at most 3 neighbours, edges join two vertices.
  for (const v of board.vertices) assert.ok(v.adj.length >= 2 && v.adj.length <= 3);
}

test('classic board has the standard graph and components', () => {
  const b = generateBoard({ shape: 'classic', layout: 'standard' });
  assert.equal(b.vertices.length, 54);
  assert.equal(b.edges.length, 72);
  checkBoard(b);
  const center = b.hexes.find((h) => h.q === 0 && h.r === 0);
  assert.equal(center.terrain, 'desert');
});

test('shuffled and random-shape boards are valid and reproducible', () => {
  for (let i = 0; i < 60; i++) {
    const shape = i % 2 ? 'random' : 'classic';
    const a = generateBoard({ shape, layout: 'random', seed: `T${i}` });
    checkBoard(a);
    const b = generateBoard({ shape, layout: 'random', seed: `T${i}` });
    assert.deepEqual(a.hexes.map((h) => [h.q, h.r, h.terrain, h.number]), b.hexes.map((h) => [h.q, h.r, h.terrain, h.number]));
  }
});

test('random shapes are connected and differ from the classic hexagon', () => {
  let different = 0;
  for (let i = 0; i < 30; i++) {
    const b = generateBoard({ shape: 'random', seed: `R${i}` });
    const adj = hexAdj(b);
    const seen = new Set([b.hexes[0].id]);
    const stack = [b.hexes[0]];
    while (stack.length) for (const n of adj(stack.pop())) if (!seen.has(n.id)) { seen.add(n.id); stack.push(n); }
    assert.equal(seen.size, 19, 'island is not connected');
    if (b.vertices.length !== 54 || b.edges.length !== 72) different++;
  }
  assert.ok(different > 25);
});

test('setup follows snake order and the second settlement pays out', () => {
  const s = G.createGame({ players: players(3), layout: 'standard', firstPlayer: 0 });
  const order = [];
  while (s.phase === 'setup') {
    const pid = s.current;
    order.push(pid);
    const v = G.validSettlementSpots(s, pid, { setup: true })[0];
    const before = G.handTotal(s.players[pid].resources);
    G.placeSetupSettlement(s, pid, v);
    const gained = G.handTotal(s.players[pid].resources) - before;
    const productive = s.board.vertices[v].hexes.filter((h) => s.board.hexes[h].terrain !== 'desert').length;
    assert.equal(gained, order.length > 3 ? productive : 0);
    G.placeSetupRoad(s, pid, G.validRoadSpots(s, pid, { fromVertex: v })[0]);
  }
  assert.deepEqual(order, [0, 1, 2, 2, 1, 0]);
  assert.equal(s.step, 'preroll');
  assert.equal(s.current, 0);
});

test('distance rule and road connection are enforced', () => {
  const s = G.createGame({ players: players(2), layout: 'standard', firstPlayer: 0 });
  const v = 10;
  G.placeSetupSettlement(s, 0, v);
  const neighbour = s.board.vertices[v].adj[0];
  assert.equal(G.canPlaceSettlement(s, 1, neighbour, { setup: true }), false);
  const far = s.board.edges.find((e) => !e.v.includes(v)).id;
  assert.throws(() => G.placeSetupRoad(s, 0, far), G.RuleError);
});

function playState(n = 2) {
  const s = G.createGame({ players: players(n), layout: 'standard', firstPlayer: 0, size: n > 4 ? 'large' : 'standard' });
  s.phase = 'play';
  s.step = 'main';
  s.current = 0;
  return s;
}

function give(s, pid, hand) {
  for (const [r, k] of Object.entries(hand)) {
    s.players[pid].resources[r] += k;
    s.bank[r] -= k;
  }
}

test('longest road is awarded at 5 and lost when an opponent cuts it', () => {
  const s = playState();
  const hex = s.board.hexes.find((h) => h.q === 0 && h.r === 0);
  const ring = hex.edges; // six edges around one hex form a loop
  s.buildings[s.board.edges[ring[0]].v[0]] = { player: 0, type: 'settlement' };
  for (let i = 0; i < 4; i++) s.roads[ring[i]] = 0;
  give(s, 0, { lumber: 1, brick: 1 });
  G.buildRoad(s, 0, ring[4]);
  assert.equal(G.longestRoadLength(s, 0), 5);
  assert.equal(s.longestRoad, 0);
  assert.equal(G.victoryPoints(s, 0), 3);

  // Opponent settles in the middle of the road.
  const shared = s.board.edges[ring[1]].v.find((x) => s.board.edges[ring[2]].v.includes(x));
  s.buildings[shared] = { player: 1, type: 'settlement' };
  G.updateLongestRoad(s);
  assert.ok(G.longestRoadLength(s, 0) < 5);
  assert.equal(s.longestRoad, null);
});

test('rolling 7 makes big hands discard half, then the bandit moves', () => {
  const s = playState(3);
  s.step = 'preroll';
  give(s, 1, { lumber: 3, brick: 3, ore: 3 }); // 9 cards -> discard 4
  give(s, 2, { grain: 7 }); // exactly 7 -> safe
  G.rollDice(s, 0, [3, 4]);
  assert.equal(s.step, 'discard');
  assert.deepEqual(s.discards, { 1: 4 });
  assert.throws(() => G.discard(s, 1, { lumber: 3 }), G.RuleError);
  G.discard(s, 1, { lumber: 3, ore: 1 });
  assert.equal(G.handTotal(s.players[1].resources), 5);
  assert.equal(s.step, 'robber');
  assert.throws(() => G.moveRobber(s, 0, s.robber), G.RuleError);
  const target = s.board.hexes.find((h) => h.id !== s.robber).id;
  G.moveRobber(s, 0, target);
  assert.ok(['main', 'steal'].includes(s.step));
});

test('the bank pays no one when it cannot cover several players', () => {
  const s = playState(2);
  s.step = 'preroll';
  const hex = s.board.hexes.find((h) => h.number === 8 && h.id !== s.robber);
  const r = G.terrainResource(hex.terrain);
  s.buildings[hex.vertices[0]] = { player: 0, type: 'city' };
  s.buildings[hex.vertices[3]] = { player: 1, type: 'settlement' };
  // Leave just 2 in the bank: demand is 3 from two players.
  const extra = s.bank[r] - 2;
  s.bank[r] = 2;
  s.players[0].resources[r] = 0;
  s.players[1].resources[r] = extra; // keep totals consistent
  G.rollDice(s, 0, [4, 4]);
  assert.equal(s.players[0].resources[r], 0);
  assert.equal(s.bank[r], 2);
});

test('development cards cannot be played the turn they are bought', () => {
  const s = playState(2);
  s.deck.push('knight');
  give(s, 0, { wool: 1, grain: 1, ore: 1 });
  G.buyDevCard(s, 0);
  assert.throws(() => G.playKnight(s, 0), G.RuleError);
  G.endTurn(s, 0);
  s.step = 'main';
  G.endTurn(s, 1);
  G.playKnight(s, 0);
  assert.equal(s.step, 'robber');
  assert.equal(s.players[0].knights, 1);
});

test('harbors improve bank trade ratios', () => {
  const s = playState(2);
  const harbor = s.board.harbors.find((h) => h.type !== 'any');
  const v = s.board.edges[harbor.edge].v[0];
  s.buildings[v] = { player: 0, type: 'settlement' };
  const ratios = G.tradeRatios(s, 0);
  assert.equal(ratios[harbor.type], 2);
  for (const r of RESOURCES) if (r !== harbor.type) assert.equal(ratios[r], 4);
  give(s, 0, { [harbor.type]: 2 });
  const get = RESOURCES.find((r) => r !== harbor.type);
  G.bankTrade(s, 0, harbor.type, get);
  assert.equal(s.players[0].resources[get], 1);
});

test('monopoly and year of plenty', () => {
  const s = playState(3);
  s.players[0].dev.push({ type: 'monopoly', turn: 0 }, { type: 'yearOfPlenty', turn: 0 });
  give(s, 1, { wool: 2 });
  give(s, 2, { wool: 3 });
  G.playMonopoly(s, 0, 'wool');
  assert.equal(s.players[0].resources.wool, 5);
  assert.throws(() => G.playYearOfPlenty(s, 0, 'ore', 'ore'), G.RuleError); // one card per turn
});

test('reaching the target on your turn wins', () => {
  const s = playState(2);
  s.players[0].dev.push(...Array.from({ length: 5 }, () => ({ type: 'victory', turn: 0 })));
  for (let i = 0; i < 4; i++) {
    const v = G.validSettlementSpots(s, 0, { setup: true })[0];
    s.buildings[v] = { player: 0, type: 'settlement' };
  }
  const v = G.validSettlementSpots(s, 0, { setup: true })[0];
  const e = s.board.vertices[v].edges[0];
  s.roads[e] = 0;
  give(s, 0, { lumber: 1, brick: 1, wool: 1, grain: 1 });
  G.buildSettlement(s, 0, v);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 0);
});

test('trade offers: propose, answer, accept', () => {
  const s = playState(3);
  give(s, 0, { brick: 2 });
  give(s, 1, { ore: 1 });
  assert.throws(() => G.proposeTrade(s, 0, { brick: 3 }, { ore: 1 }), G.RuleError);
  G.proposeTrade(s, 0, { brick: 2 }, { ore: 1 });
  assert.equal(s.offer.responses[1], 'pending');
  assert.throws(() => G.respondTrade(s, 2, true), G.RuleError); // player 2 has no ore
  G.respondTrade(s, 2, false);
  assert.throws(() => G.acceptTrade(s, 0, 2), G.RuleError);
  G.respondTrade(s, 1, true);
  G.acceptTrade(s, 0, 1);
  assert.equal(s.players[0].resources.ore, 1);
  assert.equal(s.players[1].resources.brick, 2);
  assert.equal(s.offer, null);
});

test('redacted state hides other players’ cards and the deck', () => {
  const s = playState(3);
  give(s, 1, { wool: 3, ore: 1 });
  s.players[1].dev.push({ type: 'victory', turn: 0 });
  s.players[0].dev.push({ type: 'knight', turn: 0 });
  s.players[1].clientId = 'secret';
  const view = G.redactFor(s, 0);
  assert.equal(view.players[0].dev[0].type, 'knight');
  assert.equal(view.players[1].dev[0].type, 'hidden');
  assert.equal(G.handTotal(view.players[1].resources), 0);
  assert.equal(G.cardCount(view.players[1]), 4);
  assert.equal(view.players[1].clientId, undefined);
  assert.ok(view.deck.every((c) => c === 'hidden'));
  assert.equal(view.deck.length, s.deck.length);
  assert.equal(s.players[1].resources.wool, 3, 'original state untouched');
});

test('a road cannot branch off only an opponent’s road', () => {
  const s = playState(2);
  // Player 1 owns a settlement and a road leading away from it.
  const home = 20;
  s.buildings[home] = { player: 1, type: 'settlement' };
  const theirs = s.board.vertices[home].edges[0];
  s.roads[theirs] = 1;
  const [a, b] = s.board.edges[theirs].v;
  const tip = a === home ? b : a;
  const branch = s.board.vertices[tip].edges.find((e) => e !== theirs);
  give(s, 0, { lumber: 3, brick: 3 });
  assert.equal(G.canPlaceRoad(s, 0, branch), false);
  assert.throws(() => G.buildRoad(s, 0, branch), G.RuleError);
  // Player 1 can extend their own road from the same corner.
  assert.equal(G.canPlaceRoad(s, 1, branch), true);
  // Once player 0 has a road at that corner, they may build there too.
  const other = s.board.vertices[tip].edges.find((e) => e !== theirs && e !== branch);
  s.roads[other] = 0;
  assert.equal(G.canPlaceRoad(s, 0, branch), true);
  // An opponent's settlement on the corner blocks the way through.
  s.buildings[tip] = { player: 1, type: 'settlement' };
  assert.equal(G.canPlaceRoad(s, 0, branch), false);
});

test('the turn timer setting is kept in the game config', () => {
  assert.equal(G.createGame({ players: players(2), turnTime: 90 }).config.turnTime, 90);
  assert.equal(G.createGame({ players: players(2) }).config.turnTime, 0);
});

test('the first player is drawn at random and setup snakes from them', () => {
  const firsts = new Set();
  for (let i = 0; i < 60; i++) {
    const s = G.createGame({ players: players(4) });
    firsts.add(s.current);
    const f = s.current;
    assert.deepEqual(s.setup.order, [0, 1, 2, 3].map((k) => (f + k) % 4).concat([3, 2, 1, 0].map((k) => (f + k) % 4)));
  }
  assert.ok(firsts.size > 1, 'always the same first player');
});

test('large island: 30 tiles, bigger bank and deck, up to six players', () => {
  const s = G.createGame({ players: players(6), size: 'large', layout: 'random', seed: 'BIG' });
  assert.equal(s.board.hexes.length, 30);
  assert.equal(s.board.harbors.length, 11);
  assert.equal(s.bank.ore, 24);
  assert.equal(s.deck.length, 34);
  assert.throws(() => G.createGame({ players: players(5) }), G.RuleError);
  for (let i = 0; i < 25; i++) {
    for (const shape of ['classic', 'random']) {
      const b = generateBoard({ size: 'large', shape, layout: 'random', seed: `L${i}` });
      const key = new Map(b.hexes.map((h) => [`${h.q},${h.r}`, h]));
      for (const h of b.hexes) {
        if (h.number !== 6 && h.number !== 8) continue;
        for (const [a, c] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) {
          const n = key.get(`${h.q + a},${h.r + c}`);
          assert.ok(!n || (n.number !== 6 && n.number !== 8), 'red numbers touch');
        }
      }
    }
  }
});

test('lakes mode: inland lakes with 3:1 docks on their shores', () => {
  for (const size of ['standard', 'large']) {
    for (let i = 0; i < 10; i++) {
      const b = generateBoard({ size, shape: i % 2 ? 'random' : 'classic', layout: 'random', seed: `K${i}`, lakes: true });
      const lakes = b.hexes.filter((h) => h.terrain === 'lake');
      assert.equal(lakes.length, size === 'large' ? 2 : 1);
      assert.equal(b.hexes.filter((h) => h.terrain === 'desert').length, 0);
      for (const h of lakes) {
        assert.equal(h.number, null);
        for (const v of h.vertices) assert.ok(b.vertices[v].harbor, 'shore corner without a dock');
      }
    }
  }
  const s = G.createGame({ players: players(2), lakes: true, layout: 'standard', firstPlayer: 0 });
  assert.equal(s.board.hexes[s.robber].terrain, 'lake');
  const shore = s.board.hexes[s.robber].vertices[0];
  s.buildings[shore] = { player: 0, type: 'settlement' };
  assert.equal(G.tradeRatios(s, 0).ore, 3);
});

test('five or six players: special building phase between turns', () => {
  const s = playState(5);
  give(s, 2, { lumber: 1, brick: 1 });
  // Player 2 has a settlement to build a road from.
  const home = 30;
  s.buildings[home] = { player: 2, type: 'settlement' };
  G.endTurn(s, 0);
  assert.equal(s.step, 'specialBuild');
  assert.equal(s.current, 1);
  assert.equal(s.turn, 1);
  assert.throws(() => G.bankTrade(s, 1, 'ore', 'wool'), G.RuleError);
  G.endTurn(s, 1);
  assert.equal(s.current, 2);
  G.buildRoad(s, 2, s.board.vertices[home].edges[0]);
  for (const p of [2, 3, 4]) G.endTurn(s, p);
  assert.equal(s.specialBuild, null);
  assert.equal(s.current, 1);
  assert.equal(s.step, 'preroll');
  assert.equal(s.turn, 2);
  // Four players take turns without it.
  const t = playState(4);
  G.endTurn(t, 0);
  assert.equal(t.step, 'preroll');
  assert.equal(t.current, 1);
});

test('gifts: cards can be offered for nothing, but not asked for free', () => {
  const s = playState(3);
  give(s, 0, { grain: 3 });
  G.proposeTrade(s, 0, { grain: 3 }, {});
  assert.ok(s.log.at(-1).text.includes('as a gift'));
  G.respondTrade(s, 2, true);
  G.acceptTrade(s, 0, 2);
  assert.equal(s.players[0].resources.grain, 0);
  assert.equal(s.players[2].resources.grain, 3);
  assert.equal(s.offer, null);
  // Asking for cards while offering none is still not allowed.
  assert.throws(() => G.proposeTrade(s, 0, {}, { ore: 1 }), G.RuleError);
  assert.throws(() => G.playerTrade(s, 0, 1, {}, { grain: 1 }), G.RuleError);
});

test('computer players accept gifts', async () => {
  const AI = await import('../js/ai.js');
  const s = playState(2);
  assert.equal(AI.evaluateOffer(s, 1, { grain: 1 }, {}, 0), true);
});

test('duels: once a turn after rolling; the winner takes a random card', () => {
  const s = playState(3);
  s.step = 'preroll';
  assert.throws(() => G.startDuel(s, s.current, 1), /Roll the dice first/);
  s.step = 'main';
  const a = s.current;
  const b = (a + 1) % 3;
  assert.throws(() => G.startDuel(s, a, a), G.RuleError);
  for (const r of RESOURCES) { s.players[a].resources[r] = 0; s.players[b].resources[r] = 0; }
  s.players[b].resources.ore = 2;
  G.startDuel(s, a, b, { now: 1000 });
  assert.deepEqual([s.duel.a, s.duel.b, s.duel.startAt], [a, b, 1000]);
  assert.deepEqual(G.pendingActors(s), [], 'nobody acts during a duel');
  assert.throws(() => G.endTurn(s, a), /duel/);
  G.resolveDuel(s, a);
  assert.equal(s.duel, null);
  assert.equal(s.players[a].resources.ore, 1);
  assert.equal(s.players[b].resources.ore, 1);
  assert.deepEqual([s.lastDuel.winner, s.lastDuel.loser, s.lastDuel.resource], [a, b, 'ore']);
  assert.throws(() => G.startDuel(s, a, b), /one duel a turn/);
  const other = G.redactFor(s, (a + 2) % 3);
  assert.equal(other.lastDuel.resource, null, 'bystanders do not see the card');
  G.endTurn(s, a);
});

test('duels: a draw changes nothing, and losing with no cards costs nothing', () => {
  const s = playState(2);
  s.step = 'main';
  const a = s.current;
  const b = 1 - a;
  const before = JSON.stringify(s.players.map((p) => p.resources));
  G.startDuel(s, a, b);
  G.resolveDuel(s, null);
  assert.equal(JSON.stringify(s.players.map((p) => p.resources)), before);
  s.turn++;
  for (const r of RESOURCES) s.players[a].resources[r] = 0;
  G.startDuel(s, a, b);
  G.resolveDuel(s, b);
  assert.equal(s.lastDuel.resource, null);
  assert.equal(s.lastDuel.winner, b);
});

test('development card swaps: propose, accept, confirm; one random card each way', () => {
  const s = playState(3);
  const a = s.current;
  const b = (a + 1) % 3;
  assert.throws(() => G.proposeDevSwap(s, a, b), /at least one development card/);
  s.players[a].dev.push({ type: 'knight', turn: 0 });
  assert.throws(() => G.proposeDevSwap(s, a, b), /no development cards/);
  s.players[b].dev.push({ type: 'monopoly', turn: 0 });
  G.proposeDevSwap(s, a, b);
  assert.throws(() => G.confirmDevSwap(s, a), /has not accepted/);
  assert.throws(() => G.respondDevSwap(s, (a + 2) % 3, true), /not offered to you/);
  G.respondDevSwap(s, b, true);
  G.confirmDevSwap(s, a);
  assert.deepEqual(s.players[a].dev, [{ type: 'monopoly', turn: s.turn }]);
  assert.deepEqual(s.players[b].dev, [{ type: 'knight', turn: s.turn }]);
  assert.equal(s.devSwap, null);
  // The card just received cannot be played this turn.
  assert.throws(() => G.playMonopoly(s, a, 'ore'), /turn you bought it/);
  const bystander = G.redactFor(s, (a + 2) % 3);
  assert.equal(bystander.lastDevSwap.fromGot, null);
  assert.equal(bystander.lastDevSwap.toGot, null);
  assert.equal(G.redactFor(s, a).lastDevSwap.fromGot, 'monopoly');
  // The other player gave that card, so they know it too.
  assert.equal(G.redactFor(s, b).lastDevSwap.fromGot, 'monopoly');
  assert.equal(G.redactFor(s, b).lastDevSwap.toGot, 'knight');
});

test('development card swaps: a decline ends it, and computers guard victory points', async () => {
  const AI = await import('../js/ai.js');
  const s = playState(2);
  const a = s.current;
  const b = 1 - a;
  s.players[a].dev.push({ type: 'knight', turn: 0 });
  s.players[b].dev.push({ type: 'victory', turn: 0 });
  G.proposeDevSwap(s, a, b);
  G.respondDevSwap(s, b, false);
  assert.throws(() => G.confirmDevSwap(s, a), /has not accepted/);
  assert.equal(AI.evaluateDevSwap(s, b, a), false);
  s.players[b].dev = [{ type: 'knight', turn: 0 }];
  assert.equal(AI.evaluateDevSwap(s, b, a), true);
  G.endTurn(s, a);
  assert.equal(s.devSwap, null);
});

// ---------------------------------------------------------------------------
// Island seas

function seaGame(n = 3, seed = 'T1') {
  const s = G.createGame({ players: players(n), seas: true, seed, firstPlayer: 0 });
  return s;
}

/** A main-island coast vertex with a ship edge out to sea. */
function coastSpot(s) {
  const b = s.board;
  for (const v of b.vertices) {
    if (!v.hexes.length || !v.hexes.every((h) => b.hexes[h].island === 0)) continue;
    if (!G.canPlaceSettlement(s, 0, v.id, { setup: true })) continue;
    const e = v.edges.find((id) => b.edges[id].seas.length === 2 || (b.edges[id].seas.length === 1 && b.edges[id].hexes.length === 1));
    if (e !== undefined && G.canPlaceShip(s, 0, e, { fromVertex: v.id })) return { v: v.id, e };
  }
  throw new Error('no coast spot');
}

test('island seas: main island, small islands, sea hexes, gold and the pirate', () => {
  for (const seed of ['A', 'B', 'C', 'D']) {
    const b = generateBoard({ seas: true, seed });
    assert.equal(b.sea, true);
    assert.equal(b.hexes.length, 26);
    assert.equal(b.islandCount, 5);
    assert.equal(b.hexes.filter((h) => h.terrain === 'gold').length, 2);
    assert.ok(b.hexes.filter((h) => h.terrain === 'gold').every((h) => h.island > 0), 'gold only on small islands');
    assert.equal(b.hexes.filter((h) => h.number).length, 25);
    // Islands never touch: any two land hexes from different islands are apart.
    const adj = hexAdj(b);
    for (const h of b.hexes) for (const o of adj(h)) assert.equal(o.island, h.island);
    // Every coast edge has water on its other side.
    for (const e of b.edges) if (e.hexes.length === 1) assert.equal(e.seas.length, 1);
    assert.ok(b.seas[b.pirateStart]);
    assert.ok(b.harbors.every((h) => b.hexes[b.edges[h.edge].hexes[0]].island === 0));
  }
  const s = seaGame();
  assert.equal(s.config.target, 14);
  assert.equal(s.pirate, s.board.pirateStart);
  assert.throws(() => G.createGame({ players: players(5), seas: true }), /at most 4/);
});

test('island seas: setup on the main island, with a ship as the second piece', () => {
  const s = seaGame();
  const b = s.board;
  const small = b.vertices.find((v) => v.hexes.length && v.hexes.every((h) => b.hexes[h].island > 0));
  assert.equal(G.canPlaceSettlement(s, 0, small.id, { setup: true }), false);
  const open = b.vertices.find((v) => !v.hexes.length);
  assert.equal(G.canPlaceSettlement(s, 0, open.id, { setup: true }), false);
  const { v, e } = coastSpot(s);
  G.placeSetupSettlement(s, 0, v);
  G.placeSetupShip(s, 0, e);
  assert.equal(s.ships[e], 0);
  assert.equal(s.players[0].pieces.ship, 14);
});

test('island seas: ships connect to ships and buildings, never straight to roads', () => {
  const s = seaGame();
  const b = s.board;
  s.phase = 'play'; s.step = 'main'; s.current = 0; s.turn = 3;
  const { v, e } = coastSpot(s);
  s.buildings[v] = { player: 0, type: 'settlement' };
  const p = s.players[0];
  p.resources = { lumber: 5, brick: 5, wool: 5, grain: 0, ore: 0 };
  G.buildShip(s, 0, e);
  assert.equal(p.resources.lumber, 4);
  assert.equal(p.resources.wool, 4);
  // Next ship continues the route from the far end.
  const far = b.edges[e].v.find((x) => x !== v);
  const next = b.vertices[far].edges.find((x) => x !== e && G.canPlaceShip(s, 0, x));
  assert.ok(next !== undefined);
  G.buildShip(s, 0, next);
  // A road cannot start from the ship's end (no settlement there).
  const roadAtFar = b.vertices[far].edges.filter((x) => b.edges[x].hexes.length && !s.ships[x]);
  for (const x of roadAtFar) assert.equal(G.canPlaceRoad(s, 0, x), false);
  // A road's end does not count for ships either.
  assert.equal(G.validShipSpots(s, 1).length, 0);
  // Ships may not go next to the pirate.
  const seaHex = b.edges[next].seas[0];
  s.pirate = seaHex;
  assert.ok(G.validShipSpots(s, 0).every((x) => !b.edges[x].seas.includes(seaHex)));
});

test('island seas: one ship move a turn, from the open end, not the turn it was built', () => {
  const s = seaGame();
  const b = s.board;
  s.phase = 'play'; s.step = 'main'; s.current = 0; s.turn = 3;
  s.pirate = b.seas.length - 1;
  const { v, e } = coastSpot(s);
  s.buildings[v] = { player: 0, type: 'settlement' };
  s.players[0].resources = { lumber: 5, brick: 0, wool: 5, grain: 0, ore: 0 };
  G.buildShip(s, 0, e);
  const far = b.edges[e].v.find((x) => x !== v);
  const second = b.vertices[far].edges.find((x) => x !== e && G.canPlaceShip(s, 0, x));
  G.buildShip(s, 0, second);
  assert.throws(() => G.moveShip(s, 0, second, e), /turn it was built/);
  s.turn = 5;
  assert.deepEqual(G.movableShips(s, 0), [second], 'only the end of the route moves');
  const targets = G.shipMoveTargets(s, 0, second);
  assert.ok(targets.length > 0);
  assert.throws(() => G.moveShip(s, 0, e, targets[0]), /open end/);
  G.moveShip(s, 0, second, targets[0]);
  assert.equal(s.ships[targets[0]], 0);
  assert.equal(s.ships[second], undefined);
  assert.throws(() => G.moveShip(s, 0, targets[0], second), /one ship a turn/);
});

test('island seas: trade route joins roads and ships only at your own building', () => {
  const s = seaGame();
  const b = s.board;
  const { v, e } = coastSpot(s);
  s.ships[e] = 0;
  // A road on another edge at the same vertex.
  const road = b.vertices[v].edges.find((x) => x !== e && b.edges[x].hexes.length);
  s.roads[road] = 0;
  assert.equal(G.longestRoadLength(s, 0), 1, 'no building: road and ship stay separate');
  s.buildings[v] = { player: 0, type: 'settlement' };
  assert.equal(G.longestRoadLength(s, 0), 2);
});

test('island seas: the first settlement on each small island earns 2 points', () => {
  const s = seaGame();
  const b = s.board;
  s.phase = 'play'; s.step = 'main'; s.current = 0; s.turn = 3;
  const before = G.victoryPoints(s, 0);
  const spots = b.vertices.filter((x) => x.hexes.length && x.hexes.every((h) => b.hexes[h].island === 1));
  const vid = spots[0].id;
  const edge = b.vertices[vid].edges.find((x) => b.edges[x].seas.length);
  s.ships[edge] = 0;
  s.players[0].resources = { lumber: 2, brick: 2, wool: 2, grain: 2, ore: 0 };
  G.buildSettlement(s, 0, vid);
  assert.equal(G.victoryPoints(s, 0), before + 1 + 2);
  assert.deepEqual(s.players[0].islands, [1]);
});

test('island seas: gold fields let players choose, and the pirate robs ships', () => {
  const s = seaGame();
  const b = s.board;
  s.phase = 'play'; s.step = 'preroll'; s.current = 0; s.turn = 3;
  const gold = b.hexes.find((h) => h.terrain === 'gold');
  s.buildings[gold.vertices[0]] = { player: 1, type: 'city' };
  s.robber = b.hexes.find((h) => h.terrain === 'desert').id;
  G.rollDice(s, 0, [Math.min(6, gold.number - 1), gold.number - Math.min(6, gold.number - 1)]);
  assert.equal(s.step, 'gold');
  assert.deepEqual(G.pendingActors(s), [1]);
  assert.throws(() => G.chooseGold(s, 1, { ...G.emptyHand(), ore: 1 }), /Choose 2/);
  G.chooseGold(s, 1, { ...G.emptyHand(), ore: 1, grain: 1 });
  assert.equal(s.players[1].resources.ore, 1);
  assert.equal(s.step, 'main');
  // Pirate: a ship of player 2 beside a sea hex gets robbed.
  const sea = b.seas.find((x) => x.id !== s.pirate);
  s.ships[sea.edges[0]] = 2;
  s.players[2].resources.wool = 1;
  s.step = 'robber';
  G.movePirate(s, 0, sea.id);
  assert.equal(s.pirate, sea.id);
  assert.equal(s.players[0].resources.wool, 1);
  assert.equal(s.step, 'main');
});
