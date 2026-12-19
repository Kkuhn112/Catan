import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, victoryPoints, pendingActors, handTotal } from '../js/game.js';
import { act } from '../js/ai.js';
import { RESOURCES, boardSpec } from '../js/constants.js';

function playOut(config, maxActions = 20000) {
  const state = createGame(config);
  let actions = 0;
  let turnActions = 0;
  let lastTurn = state.turn;
  while (state.phase !== 'over' && actions < maxActions) {
    const [pid] = pendingActors(state);
    act(state, pid);
    actions++;
    if (state.turn !== lastTurn) { lastTurn = state.turn; turnActions = 0; }
    assert.ok(++turnActions < 60, 'AI looped within a turn');
    // Conservation: bank + hands always equals the bank size of each resource.
    for (const r of RESOURCES) {
      const total = state.bank[r] + state.players.reduce((s, p) => s + p.resources[r], 0);
      assert.equal(total, boardSpec(state.config.size).bank, `resource ${r} not conserved`);
      for (const p of state.players) assert.ok(p.resources[r] >= 0);
    }
  }
  return state;
}

test('four computer players finish games on both map types', () => {
  const shapes = ['classic', 'random'];
  let finished = 0;
  for (let i = 0; i < 40; i++) {
    const n = 2 + (i % 3);
    const players = Array.from({ length: n }, (_, k) => ({ name: `P${k}`, color: 'x', ai: true }));
    const state = playOut({ players, shape: shapes[i % 2], layout: 'random', seed: `SIM${i}` });
    if (state.phase === 'over') {
      finished++;
      assert.ok(victoryPoints(state, state.winner) >= 10);
      for (const p of state.players) assert.ok(handTotal(p.resources) >= 0);
    }
  }
  assert.ok(finished >= 38, `only ${finished}/40 games finished`);
});

test('five and six computer players finish games on the large island, with lakes', () => {
  let finished = 0;
  for (let i = 0; i < 16; i++) {
    const n = 5 + (i % 2);
    const players = Array.from({ length: n }, (_, k) => ({ name: `P${k}`, color: 'x', ai: true }));
    const state = playOut({ players, size: 'large', lakes: i % 4 < 2, shape: i % 3 ? 'classic' : 'random', layout: 'random', seed: `BIG${i}` }, 40000);
    if (state.phase === 'over') {
      finished++;
      assert.ok(victoryPoints(state, state.winner) >= 10);
      assert.equal(state.winner, state.current, 'won outside their own turn');
    }
  }
  assert.ok(finished >= 15, `only ${finished}/16 games finished`);
});

test('computer players finish island seas games, sailing to new islands', () => {
  let finished = 0;
  let islandsSettled = 0;
  let ships = 0;
  for (let i = 0; i < 24; i++) {
    const n = 2 + (i % 3);
    const players = Array.from({ length: n }, (_, k) => ({ name: `P${k}`, color: 'x', ai: true }));
    const state = playOut({ players, seas: true, seed: `SEA${i}` }, 40000);
    ships += Object.keys(state.ships).length;
    islandsSettled += state.players.reduce((s, p) => s + p.islands.length, 0);
    for (const p of state.players) assert.ok(p.pieces.ship >= 0 && p.pieces.road >= 0);
    if (state.phase === 'over') {
      finished++;
      assert.ok(victoryPoints(state, state.winner) >= 14);
    }
  }
  assert.ok(finished >= 22, `only ${finished}/24 games finished`);
  assert.ok(ships > 24, `computers built only ${ships} ships`);
  assert.ok(islandsSettled > 12, `computers settled only ${islandsSettled} islands`);
});
