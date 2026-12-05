// App controller: setup screen, game screen, dialogs and computer turns.

import {
  GAME_TITLE, RESOURCES, RESOURCE_INFO, COSTS, DEV_INFO, PLAYER_COLORS, DEFAULT_NAMES, DEV_DECK,
} from './constants.js';
import { generateBoard } from './board.js';
import { randomSeed } from './rng.js';
import * as G from './game.js';
import * as AI from './ai.js';
import { renderBoard } from './render.js';
import { icon } from './icons.js';

const SAVE_KEY = 'hexhaven.save.v1';
const PREFS_KEY = 'hexhaven.prefs.v1';
const root = document.getElementById('app');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const prefs = loadPrefs();
const app = {
  screen: 'setup',
  config: defaultConfig(),
  state: null,
  mode: null,
  revealed: null,
  modal: null,
  trade: null,
  aiTimer: null,
  rolling: null,
  turnActions: 0,
  lastSeenSteal: 0,
  lastTurnSeen: 0,
};

function defaultConfig() {
  return {
    players: [
      { name: DEFAULT_NAMES[0], color: 'vermilion', ai: false },
      { name: DEFAULT_NAMES[1], color: 'cobalt', ai: true },
      { name: DEFAULT_NAMES[2], color: 'saffron', ai: true },
      { name: DEFAULT_NAMES[3], color: 'ivory', ai: true },
    ],
    shape: 'classic',
    layout: 'standard',
    seed: randomSeed(),
    target: 10,
  };
}

function loadPrefs() {
  try { return { speed: 'normal', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { speed: 'normal' }; }
}
function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
}
function saveGame() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(app.state)); } catch { /* storage unavailable */ }
}
function loadSavedGame() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    return s && s.version === 1 && s.phase !== 'over' ? s : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Shared bits

function resChip(r, n, { size = 16, cls = '' } = {}) {
  return `<span class="res-chip ${cls}" style="--rc:${RESOURCE_INFO[r].color}" title="${n ? `${n} ` : ''}${RESOURCE_INFO[r].label}">${icon(r, { size })}${n !== undefined && n !== null ? `<b>${n}</b>` : ''}</span>`;
}

function costChips(cost) {
  return Object.entries(cost).map(([r, n]) => resChip(r, n > 1 ? n : null, { size: 14, cls: 'mini' })).join('');
}

function playerDot(p) {
  return `<span class="pdot" style="--pc:${p.colorHex}"></span>`;
}

function toast(text, kind = 'info') {
  let host = document.querySelector('.toasts');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toasts';
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = text;
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, 3400);
}

// ---------------------------------------------------------------------------
// Setup screen

function renderSetup() {
  const c = app.config;
  const saved = loadSavedGame();
  const board = generateBoard(c);
  const rows = c.players.map((p, i) => {
    const col = PLAYER_COLORS.find((x) => x.id === p.color);
    return `<div class="prow">
      <button class="swatch" data-action="cycle-color" data-i="${i}" style="--pc:${col.hex}" title="Change color (${col.label})" aria-label="Change color"></button>
      <input class="pname" data-i="${i}" value="${esc(p.name)}" maxlength="16" aria-label="Player ${i + 1} name" spellcheck="false">
      <div class="seg small" role="group" aria-label="Player type">
        <button class="${!p.ai ? 'on' : ''}" data-action="set-ai" data-i="${i}" data-v="0">${icon('user', { size: 15 })}Human</button>
        <button class="${p.ai ? 'on' : ''}" data-action="set-ai" data-i="${i}" data-v="1">${icon('cpu', { size: 15 })}Computer</button>
      </div>
      <button class="icon-btn ghost" data-action="remove-player" data-i="${i}" ${c.players.length <= 2 ? 'disabled' : ''} title="Remove player" aria-label="Remove player">${icon('close', { size: 16 })}</button>
    </div>`;
  }).join('');

  const shuffled = c.shape === 'random' || c.layout === 'random';
  root.innerHTML = `
  <div class="setup">
    <header class="setup-head">
      <div class="brand">${logo()}<span>${GAME_TITLE}</span></div>
      <button class="btn ghost-light" data-action="rules">${icon('book', { size: 17 })}How to play</button>
    </header>
    <div class="setup-body">
      <section class="panel setup-panel">
        <h1>Start a game</h1>
        <p class="lede">Settle the island, trade for what you lack, and be the first to ${c.target} victory points.</p>

        <div class="field">
          <div class="field-label">Players <span class="muted">${c.players.length} of 4</span></div>
          <div class="prows">${rows}</div>
          <button class="btn subtle add-player" data-action="add-player" ${c.players.length >= 4 ? 'disabled' : ''}>${icon('plus', { size: 16 })}Add player</button>
          <p class="hint">Several humans can share one screen. Each hand stays hidden until its owner takes the device.</p>
        </div>

        <div class="field two">
          <div>
            <div class="field-label">Island shape</div>
            <div class="seg">
              <button class="${c.shape === 'classic' ? 'on' : ''}" data-action="set-shape" data-v="classic">Classic</button>
              <button class="${c.shape === 'random' ? 'on' : ''}" data-action="set-shape" data-v="random">Random</button>
            </div>
          </div>
          <div>
            <div class="field-label">Tiles &amp; numbers</div>
            <div class="seg">
              <button class="${c.layout === 'standard' && c.shape === 'classic' ? 'on' : ''}" data-action="set-layout" data-v="standard" ${c.shape === 'random' ? 'disabled title="Random islands always shuffle their tiles"' : ''}>Standard</button>
              <button class="${shuffled ? 'on' : ''}" data-action="set-layout" data-v="random">Shuffled</button>
            </div>
          </div>
        </div>

        <div class="field two">
          <div>
            <div class="field-label">Map seed</div>
            <div class="seed-row">
              <input class="seed" value="${shuffled ? esc(c.seed) : '—'}" ${shuffled ? '' : 'disabled'} maxlength="12" spellcheck="false" aria-label="Map seed">
              <button class="icon-btn" data-action="reroll" ${shuffled ? '' : 'disabled'} title="New random map" aria-label="New random map">${icon('refresh', { size: 17 })}</button>
            </div>
          </div>
          <div>
            <div class="field-label">Points to win</div>
            <div class="seg">
              ${[8, 10, 12].map((n) => `<button class="${c.target === n ? 'on' : ''}" data-action="set-target" data-v="${n}">${n}</button>`).join('')}
            </div>
          </div>
        </div>

        <div class="setup-actions">
          <button class="btn primary lg" data-action="start">Start game</button>
          ${saved ? `<button class="btn lg" data-action="resume">Resume saved game <span class="muted">· turn ${saved.turn}</span></button>` : ''}
        </div>
      </section>
      <section class="setup-preview">
        <div class="preview-board">${renderBoard(board)}</div>
        <div class="preview-caption">
          <span>${c.shape === 'classic' ? 'Classic island' : 'Random island'} · ${shuffled ? `seed <code>${esc(c.seed)}</code>` : 'standard layout'}</span>
          <span class="muted">19 tiles · 9 harbors · 6 and 8 never touch</span>
        </div>
      </section>
    </div>
  </div>`;
}

function logo() {
  return `<svg class="logo" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M16 2.5 27.7 9.25v13.5L16 29.5 4.3 22.75V9.25z" fill="#e8d7ae"/>
    <path d="M16 6.5 24.2 11.2v9.6L16 25.5l-8.2-4.7v-9.6z" fill="#4d7f55"/>
    <path d="M11 20v-5l5-4.2 5 4.2v5z" fill="#d0483a" stroke="#16191c" stroke-width="1.4" stroke-linejoin="round"/>
  </svg>`;
}

function handleSetupClick(t) {
  const c = app.config;
  const a = t.dataset.action;
  const i = Number(t.dataset.i);
  switch (a) {
    case 'cycle-color': {
      const used = new Set(c.players.map((p) => p.color));
      const idx = PLAYER_COLORS.findIndex((x) => x.id === c.players[i].color);
      for (let k = 1; k <= PLAYER_COLORS.length; k++) {
        const next = PLAYER_COLORS[(idx + k) % PLAYER_COLORS.length];
        if (!used.has(next.id)) { c.players[i].color = next.id; break; }
      }
      break;
    }
    case 'set-ai':
      c.players[i].ai = t.dataset.v === '1';
      break;
    case 'remove-player':
      if (c.players.length > 2) c.players.splice(i, 1);
      break;
    case 'add-player': {
      if (c.players.length >= 4) break;
      const used = new Set(c.players.map((p) => p.color));
      const color = PLAYER_COLORS.find((x) => !used.has(x.id)).id;
      const names = new Set(c.players.map((p) => p.name));
      const name = DEFAULT_NAMES.find((n) => !names.has(n)) || `Player ${c.players.length + 1}`;
      c.players.push({ name, color, ai: true });
      break;
    }
    case 'set-shape':
      c.shape = t.dataset.v;
      if (c.shape === 'random') c.layout = 'random';
      break;
    case 'set-layout':
      c.layout = t.dataset.v;
      break;
    case 'reroll':
      c.seed = randomSeed();
      break;
    case 'set-target':
      c.target = Number(t.dataset.v);
      break;
    case 'start':
      startGame();
      return;
    case 'resume':
      resumeGame(loadSavedGame());
      return;
    case 'rules':
      openModal({ type: 'rules' });
      return;
    default:
      return;
  }
  renderSetup();
}

function startGame() {
  const c = app.config;
  const players = c.players.map((p, i) => ({ ...p, name: p.name.trim() || `Player ${i + 1}` }));
  app.state = G.createGame({ ...c, players });
  resumeGame(app.state);
}

function resumeGame(state) {
  if (!state) return;
  app.state = state;
  app.screen = 'game';
  app.mode = null;
  app.modal = null;
  app.trade = null;
  app.lastSeenSteal = state.lastSteal ? state.lastSteal.seq : 0;
  app.resultsDismissed = false;
  const humans = state.players.filter((p) => !p.ai);
  app.revealed = humans.length === 1 ? humans[0].id : null;
  saveGame();
  update();
}

// ---------------------------------------------------------------------------
// Game view helpers

const S = () => app.state;
const humans = () => S().players.filter((p) => !p.ai);

function viewerId() {
  const hs = humans();
  if (!hs.length) return null;
  if (hs.length === 1) return hs[0].id;
  return app.revealed;
}

/** The human who has to act right now (or null if a computer or no one). */
function actingHuman() {
  const s = S();
  if (s.phase === 'over') return null;
  const actors = G.pendingActors(s);
  if (s.phase === 'play' && s.step === 'discard') {
    if (actors.some((id) => s.players[id].ai)) return null; // computers first
    return actors.length ? actors[0] : null;
  }
  return s.players[s.current].ai ? null : s.current;
}

function needsCover() {
  const who = actingHuman();
  return humans().length >= 2 && who !== null && app.revealed !== who;
}

/** The human allowed to use the board and the dock right now. */
function controller() {
  if (needsCover() || app.rolling) return null;
  const who = actingHuman();
  return who !== null && who === S().current ? who : null;
}

function boardTargets() {
  const s = S();
  const pid = controller();
  if (pid === null || app.modal) return {};
  if (s.phase === 'setup') {
    if (s.step === 'settlement') return { vertices: new Set(G.validSettlementSpots(s, pid, { setup: true })) };
    return { edges: new Set(G.validRoadSpots(s, pid, { fromVertex: s.setup.lastVertex })) };
  }
  if (s.step === 'robber') return { hexes: new Set(s.board.hexes.map((h) => h.id).filter((id) => id !== s.robber)) };
  if (s.step === 'roadBuilding') return { edges: new Set(G.validRoadSpots(s, pid)) };
  if (s.step !== 'main') return {};
  if (app.mode === 'road') return { edges: new Set(G.validRoadSpots(s, pid)) };
  if (app.mode === 'settlement') return { vertices: new Set(G.validSettlementSpots(s, pid)) };
  if (app.mode === 'city') return { vertices: new Set(G.validCitySpots(s, pid)) };
  return {};
}

function stepText() {
  const s = S();
  const p = s.players[s.current];
  const you = controller() === s.current;
  if (s.phase === 'over') return `${esc(s.players[s.winner].name)} wins the game`;
  if (s.phase === 'setup') {
    const round = s.setup.index < s.players.length ? 'first' : 'second';
    if (s.step === 'settlement') return you ? `Place your ${round} settlement` : `${esc(p.name)} is placing a settlement`;
    return you ? 'Place a road touching it' : `${esc(p.name)} is placing a road`;
  }
  switch (s.step) {
    case 'preroll': return you ? 'Roll the dice' : `${esc(p.name)} is about to roll`;
    case 'discard': {
      const names = Object.keys(s.discards).map((id) => esc(s.players[id].name));
      return `Waiting for ${names.join(', ')} to discard`;
    }
    case 'robber': return you ? 'Move the bandit to a new hex' : `${esc(p.name)} is moving the bandit`;
    case 'steal': return you ? 'Choose a player to steal from' : `${esc(p.name)} is stealing`;
    case 'roadBuilding': return you ? `Place ${s.freeRoads} free road${s.freeRoads > 1 ? 's' : ''}` : `${esc(p.name)} is building roads`;
    default:
      if (!you) return `${esc(p.name)} is taking their turn`;
      if (app.mode === 'road') return 'Choose where to build a road';
      if (app.mode === 'settlement') return 'Choose where to build a settlement';
      if (app.mode === 'city') return 'Choose a settlement to upgrade';
      return 'Build, trade or end your turn';
  }
}

// ---------------------------------------------------------------------------
// Game screen

function renderGame() {
  const s = S();
  const viewer = viewerId();
  const targets = boardTargets();
  const cur = s.players[s.current];
  const covered = needsCover();

  root.innerHTML = `
  <div class="game">
    <header class="topbar">
      <div class="brand">${logo()}<span>${GAME_TITLE}</span></div>
      <div class="status" style="--pc:${cur.colorHex}">
        <span class="status-turn">${s.phase === 'setup' ? 'Setup' : `Turn ${s.turn}`}</span>
        <span class="status-player">${playerDot(cur)}${esc(cur.name)}</span>
        <span class="status-step">${stepText()}</span>
      </div>
      <div class="top-actions">
        <button class="btn ghost-light" data-action="rules">${icon('book', { size: 17 })}<span class="hide-sm">Rules</span></button>
        <button class="btn ghost-light" data-action="menu">${icon('menu', { size: 17 })}<span class="hide-sm">Menu</span></button>
      </div>
    </header>

    <aside class="players">${s.players.map((p) => renderPlayerCard(p, viewer)).join('')}${renderDevPanel(viewer)}</aside>

    <main class="board-area">
      ${renderPrompt(targets)}
      <div class="board-holder ${Object.keys(targets).length ? 'interactive' : ''}">
        ${renderBoard(s.board, s, { targets, targetColor: cur.colorHex, production: s.lastProduction })}
      </div>
    </main>

    <aside class="side">
      ${renderCosts()}
      ${renderBank()}
      ${renderLog()}
    </aside>

    <footer class="dock">${renderDock(viewer)}</footer>
  </div>
  ${covered ? renderCover() : ''}
  ${renderModal()}`;

  const logEl = root.querySelector('.log-list');
  if (logEl) logEl.scrollTop = logEl.scrollHeight;
}

function renderPlayerCard(p, viewer) {
  const s = S();
  const isCur = p.id === s.current && s.phase !== 'over';
  const own = p.id === viewer || s.phase === 'over';
  const pub = G.victoryPoints(s, p.id, { includeHidden: false });
  const hidden = p.dev.filter((c) => c.type === 'victory').length;
  const cards = G.handTotal(p.resources);
  const needDiscard = s.step === 'discard' && s.discards[p.id];
  return `<div class="pcard ${isCur ? 'current' : ''} ${s.winner === p.id ? 'winner' : ''}" style="--pc:${p.colorHex}">
    <div class="pcard-head">
      <span class="pcard-color"></span>
      <span class="pcard-name">${esc(p.name)}</span>
      ${p.ai ? '<span class="tag">CPU</span>' : ''}
      ${p.id === viewer && humans().length > 1 ? '<span class="tag dark">You</span>' : ''}
      <span class="pcard-vp" title="Victory points"><b>${own ? pub + hidden : pub}</b><small>VP</small></span>
    </div>
    <div class="pcard-stats">
      <span title="Resource cards" class="${cards > 7 ? 'warn' : ''}">${icon('card', { size: 16 })}${cards}</span>
      <span title="Development cards">${icon('dev', { size: 16 })}${p.dev.length}</span>
      <span title="Knights played">${icon('knight', { size: 16 })}${p.knights}</span>
      <span title="Longest road length">${icon('road', { size: 16, strokeWidth: 1.3 })}${p.roadLength}</span>
    </div>
    ${s.longestRoad === p.id || s.largestArmy === p.id || (own && hidden) || needDiscard ? `<div class="pcard-badges">
      ${s.longestRoad === p.id ? `<span class="badge">${icon('trophy', { size: 13 })}Longest Road</span>` : ''}
      ${s.largestArmy === p.id ? `<span class="badge">${icon('trophy', { size: 13 })}Largest Army</span>` : ''}
      ${own && hidden && s.phase !== 'over' ? `<span class="badge quiet">+${hidden} hidden VP</span>` : ''}
      ${needDiscard ? `<span class="badge warn">Discarding ${s.discards[p.id]}</span>` : ''}
    </div>` : ''}
  </div>`;
}

function renderPrompt(targets) {
  const s = S();
  const you = controller() !== null;
  let extra = '';
  if (you && app.mode) extra = `<button class="btn small" data-action="cancel-mode">Cancel</button>`;
  if (you && s.step === 'roadBuilding' && targets.edges && !targets.edges.size) {
    extra = `<button class="btn small" data-action="skip-roads">Done</button>`;
  }
  const active = you && (Object.keys(targets).length || s.phase === 'setup');
  return `<div class="prompt ${active ? 'active' : ''}" style="--pc:${s.players[s.current].colorHex}">
    <span>${stepText()}</span>${extra}</div>`;
}

function renderCosts() {
  const rows = [
    ['road', 'Road', COSTS.road, '1 point toward Longest Road'],
    ['settlement', 'Settlement', COSTS.settlement, '1 VP'],
    ['city', 'City', COSTS.city, '2 VP · doubles production'],
    ['dev', 'Development card', COSTS.dev, 'Knight, progress or VP'],
  ];
  return `<section class="panel costs">
    <h3>Building costs</h3>
    ${rows.map(([k, label, cost, note]) => `<div class="cost-row">
      <span class="cost-name">${icon(k === 'dev' ? 'dev' : k, { size: 17 })}<span>${label}<small>${note}</small></span></span>
      <span class="cost-res">${Object.entries(cost).flatMap(([r, n]) => Array(n).fill(r)).map((r) => `<span class="pip-res" style="--rc:${RESOURCE_INFO[r].color}" title="${RESOURCE_INFO[r].label}">${icon(r, { size: 13, strokeWidth: 2 })}</span>`).join('')}</span>
    </div>`).join('')}
  </section>`;
}

function renderBank() {
  const s = S();
  return `<section class="panel bank">
    <h3>Bank <span class="muted">${s.deck.length} dev cards left</span></h3>
    <div class="bank-row">${RESOURCES.map((r) => resChip(r, s.bank[r], { size: 15, cls: s.bank[r] <= 3 ? 'low' : '' })).join('')}</div>
  </section>`;
}

function renderLog() {
  const s = S();
  const items = s.log.slice(-80).map((e) => {
    const p = e.player !== null && e.player !== undefined ? s.players[e.player] : null;
    return `<li class="log-${e.kind}">${p ? playerDot(p) : '<span class="pdot none"></span>'}<span>${esc(e.text)}</span></li>`;
  }).join('');
  return `<section class="panel log"><h3>Game log</h3><ol class="log-list">${items}</ol></section>`;
}

function renderDevPanel(viewer) {
  const s = S();
  if (viewer === null) return '';
  const vp = s.players[viewer];
  const ctrl = controller();
  const playable = new Set(G.playableDevCards(s, vp.id));
  const groups = {};
  for (const c of vp.dev) {
    groups[c.type] = groups[c.type] || { n: 0, fresh: 0 };
    groups[c.type].n++;
    if (c.turn >= s.turn) groups[c.type].fresh++;
  }
  const devs = Object.keys(DEV_DECK).filter((t) => groups[t]).map((t) => {
    const can = ctrl === vp.id && playable.has(t);
    let note = '';
    if (t === 'victory') note = 'Counts automatically';
    else if (can) note = 'Click to play';
    else if (groups[t].fresh === groups[t].n) note = 'Playable next turn';
    else if (s.devPlayed && s.current === vp.id) note = 'One card per turn';
    else note = 'Play on your turn';
    return `<button class="dcard ${can ? 'can' : ''} ${t}" data-action="dev" data-type="${t}" ${can ? '' : 'disabled'} title="${esc(DEV_INFO[t].text)}">
      ${icon(t === 'knight' ? 'knight' : t === 'victory' ? 'trophy' : 'dev', { size: 18 })}
      <span><b>${DEV_INFO[t].label}${groups[t].n > 1 ? ` <em>×${groups[t].n}</em>` : ''}</b><small>${note}</small></span>
    </button>`;
  }).join('');
  return `<section class="panel devs">
    <h3>${humans().length > 1 ? `${esc(vp.name)}'s cards` : 'Development cards'} <span class="muted">${vp.dev.length}</span></h3>
    <div class="dcards">${devs || '<p class="muted small empty-note">Buy development cards for knights, progress cards and hidden points.</p>'}</div>
  </section>`;
}

function dieFace(n, cls = '') {
  const map = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  const on = new Set(map[n] || []);
  return `<div class="die ${cls}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i class="${on.has(i) ? 'on' : ''}"></i>`).join('')}</div>`;
}

function renderDock(viewer) {
  const s = S();
  const ctrl = controller();
  const vp = viewer !== null ? s.players[viewer] : null;
  const gained = s.lastProduction && viewer !== null ? s.lastProduction.gained[viewer] : null;
  const dice = app.rolling || s.dice;
  const total = s.dice && !app.rolling ? s.dice[0] + s.dice[1] : null;
  const canRoll = ctrl !== null && s.phase === 'play' && s.step === 'preroll';

  const diceBlock = `<div class="dice-block">
    <div class="dice ${app.rolling ? 'rolling' : ''}">${dice ? dieFace(dice[0]) + dieFace(dice[1]) : dieFace(0, 'blank') + dieFace(0, 'blank')}</div>
    ${canRoll
      ? `<button class="btn primary roll-btn" data-action="roll">${icon('dice', { size: 17 })}Roll <kbd>R</kbd></button>`
      : `<div class="dice-total ${total === 7 ? 'seven' : ''}">${total !== null ? `<b>${total}</b><span>${total === 7 ? 'Bandit' : 'rolled'}</span>` : '<span class="muted">No roll yet</span>'}</div>`}
  </div>`;

  let hand;
  if (!vp) {
    hand = `<div class="hand empty"><span class="muted">${humans().length ? 'Hands are hidden until a player takes the device' : 'Spectating · all players are computers'}</span></div>`;
  } else {
    const cards = RESOURCES.map((r) => {
      const n = vp.resources[r];
      const plus = gained && gained[r] ? `<span class="gain">+${gained[r]}</span>` : '';
      return `<div class="rcard ${n ? '' : 'zero'}" style="--rc:${RESOURCE_INFO[r].color}" title="${n} ${RESOURCE_INFO[r].label}">
        <b class="rcard-count">${n}</b>${plus}
        <div class="rcard-art">${icon(r, { size: 28, strokeWidth: 1.5 })}</div>
        <div class="rcard-foot">${RESOURCE_INFO[r].label}</div>
      </div>`;
    }).join('');
    hand = `<div class="hand">
      <div class="hand-label">${humans().length > 1 ? `${esc(vp.name)}'s hand` : 'Your hand'} <span class="muted">${G.handTotal(vp.resources)} cards</span></div>
      <div class="rcards">${cards}</div>
    </div>`;
  }

  const actions = renderActions(ctrl);
  return `${diceBlock}${hand}${actions}`;
}

function renderActions(ctrl) {
  const s = S();
  const p = ctrl !== null ? s.players[ctrl] : null;
  const main = p && s.phase === 'play' && s.step === 'main';
  const reason = (ok, why) => (ok ? '' : why);
  const items = [
    {
      k: 'road', label: 'Road', cost: COSTS.road,
      why: !main ? 'Not now' : reason(p.pieces.road > 0, 'No roads left') || reason(G.canAfford(p.resources, COSTS.road), 'Not enough resources') || reason(G.validRoadSpots(s, p.id).length, 'Nowhere to build'),
      left: p ? p.pieces.road : null,
    },
    {
      k: 'settlement', label: 'Settlement', cost: COSTS.settlement,
      why: !main ? 'Not now' : reason(p.pieces.settlement > 0, 'No settlements left') || reason(G.canAfford(p.resources, COSTS.settlement), 'Not enough resources') || reason(G.validSettlementSpots(s, p.id).length, 'No legal spot — build roads first'),
      left: p ? p.pieces.settlement : null,
    },
    {
      k: 'city', label: 'City', cost: COSTS.city,
      why: !main ? 'Not now' : reason(p.pieces.city > 0, 'No cities left') || reason(G.canAfford(p.resources, COSTS.city), 'Not enough resources') || reason(G.validCitySpots(s, p.id).length, 'No settlement to upgrade'),
      left: p ? p.pieces.city : null,
    },
    {
      k: 'dev', label: 'Card', cost: COSTS.dev,
      why: !main ? 'Not now' : reason(s.deck.length, 'Deck is empty') || reason(G.canAfford(p.resources, COSTS.dev), 'Not enough resources'),
      left: null,
    },
  ];
  const builds = items.map((it) => `<button class="abtn ${app.mode === it.k ? 'on' : ''}" data-action="${it.k === 'dev' ? 'buy-dev' : 'mode'}" data-mode="${it.k}" ${it.why ? 'disabled' : ''} title="${it.why ? esc(it.why) : it.k === 'dev' ? 'Buy a development card' : `Build a ${it.label.toLowerCase()}`}">
      <span class="abtn-top">${icon(it.k, { size: 17 })}<span>${it.label}</span></span>
      <span class="abtn-cost">${costChips(it.cost)}${it.left !== null ? `<small title="${it.left} left">${it.left}</small>` : ''}</span>
    </button>`).join('');
  return `<div class="actions">
    ${builds}
    <button class="abtn plain" data-action="trade" ${main ? '' : 'disabled'} title="Trade with the bank, harbors or players">
      <span class="abtn-top">${icon('trade', { size: 17 })}<span>Trade</span></span><span class="abtn-sub">Bank · players</span></button>
    <button class="abtn end" data-action="end-turn" ${main ? '' : 'disabled'} title="End your turn (E)">
      <span class="abtn-top"><span>End turn</span>${icon('end', { size: 17 })}</span><span class="abtn-sub"><kbd>E</kbd></span></button>
  </div>`;
}

function renderCover() {
  const s = S();
  const who = s.players[actingHuman()];
  const why = s.phase === 'play' && s.step === 'discard'
    ? `A seven was rolled. ${esc(who.name)} must discard.`
    : s.phase === 'setup' ? 'Place your starting settlement and road.' : 'It’s your turn.';
  return `<div class="cover" style="--pc:${who.colorHex}">
    <div class="cover-card">
      <div class="cover-color"></div>
      <p class="muted">Pass the device to</p>
      <h2>${esc(who.name)}</h2>
      <p>${why}</p>
      <button class="btn primary lg" data-action="reveal">Show my hand</button>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Modals

function openModal(m) {
  app.modal = m;
  if (app.screen === 'game') update();
  else renderModalOnly();
}

function closeModal() {
  app.modal = null;
  app.trade = null;
  if (app.screen === 'game') update();
  else renderModalOnly();
}

function renderModalOnly() {
  document.querySelectorAll('.modal-root').forEach((n) => n.remove());
  const html = renderModal();
  if (html) root.insertAdjacentHTML('beforeend', html);
}

/** Dialogs that the rules force open. */
function forcedModal() {
  const s = S();
  if (!s || app.screen !== 'game' || needsCover() || app.rolling) return null;
  if (s.phase === 'over') return app.resultsDismissed ? null : { type: 'gameover' };
  const who = actingHuman();
  if (who === null) return null;
  if (s.step === 'discard' && s.discards[who]) {
    if (!app.modal || app.modal.type !== 'discard' || app.modal.pid !== who) {
      return { type: 'discard', pid: who, pick: G.emptyHand() };
    }
    return app.modal;
  }
  if (s.step === 'steal' && who === s.current) return { type: 'steal' };
  return null;
}

function modalFrame(title, body, { wide = false, closable = true, foot = '' } = {}) {
  return `<div class="modal-root"><div class="scrim" ${closable ? 'data-action="close-modal"' : ''}></div>
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${title}</h2>${closable ? `<button class="icon-btn ghost" data-action="close-modal" aria-label="Close">${icon('close', { size: 18 })}</button>` : ''}</div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div></div>`;
}

function renderModal() {
  const forced = app.screen === 'game' ? forcedModal() : null;
  if (forced && (!app.modal || app.modal.type !== forced.type)) app.modal = forced;
  const m = app.modal;
  if (!m) { app.renderedModal = null; return ''; }
  const html = modalHtml(m);
  // Re-renders during computer turns must not replay the entrance animation.
  const still = app.renderedModal === m.type;
  app.renderedModal = m.type;
  return still ? html.replace('class="modal-root"', 'class="modal-root still"') : html;
}

function modalHtml(m) {
  switch (m.type) {
    case 'rules': return renderRules();
    case 'menu': return renderMenu();
    case 'discard': return renderDiscard(m);
    case 'steal': return renderSteal();
    case 'trade': return renderTrade();
    case 'dev': return renderDevModal(m);
    case 'gameover': return renderGameOver();
    case 'confirm-new': return modalFrame('Start a new game?', '<p>The current game will be lost.</p>', {
      foot: '<button class="btn" data-action="close-modal">Keep playing</button><button class="btn primary" data-action="new-game">New game</button>',
    });
    default: return '';
  }
}

function stepper(kind, r, n, max) {
  return `<div class="stepper" style="--rc:${RESOURCE_INFO[r].color}">
    <div class="stepper-res">${icon(r, { size: 20 })}<span>${RESOURCE_INFO[r].label}</span></div>
    <div class="stepper-ctl">
      <button class="icon-btn" data-action="${kind}-dec" data-r="${r}" ${n <= 0 ? 'disabled' : ''} aria-label="Less ${RESOURCE_INFO[r].label}">${icon('minus', { size: 15 })}</button>
      <b>${n}</b>
      <button class="icon-btn" data-action="${kind}-inc" data-r="${r}" ${n >= max ? 'disabled' : ''} aria-label="More ${RESOURCE_INFO[r].label}">${icon('plus', { size: 15 })}</button>
    </div>
    ${max !== Infinity ? `<small class="muted">of ${max}</small>` : ''}
  </div>`;
}

function renderDiscard(m) {
  const s = S();
  const p = s.players[m.pid];
  const need = s.discards[m.pid];
  const picked = G.handTotal(m.pick);
  const body = `<p>${esc(p.name)} has ${G.handTotal(p.resources)} cards and must return <b>${need}</b> to the bank.</p>
    <div class="steppers">${RESOURCES.map((r) => stepper('discard', r, m.pick[r], p.resources[r])).join('')}</div>`;
  return modalFrame('A seven was rolled', body, {
    closable: false,
    foot: `<span class="muted">${picked} of ${need} selected</span><button class="btn primary" data-action="confirm-discard" ${picked === need ? '' : 'disabled'}>Discard ${need}</button>`,
  });
}

function renderSteal() {
  const s = S();
  const body = `<p>Take one random resource card from a player next to the bandit.</p>
    <div class="choice-list">${s.stealFrom.map((id) => {
      const p = s.players[id];
      return `<button class="choice" data-action="steal" data-pid="${id}" style="--pc:${p.colorHex}">
        <span class="pcard-color"></span><span class="choice-name">${esc(p.name)}</span>
        <span class="muted">${G.handTotal(p.resources)} cards</span></button>`;
    }).join('')}</div>`;
  return modalFrame('Steal a card', body, { closable: false });
}

function renderDevModal(m) {
  const s = S();
  const t = m.card;
  let body = `<p>${esc(DEV_INFO[t].text)}</p>`;
  let ok = true;
  if (t === 'yearOfPlenty') {
    body += `<div class="pick-grid">${RESOURCES.map((r) => `<button class="pick ${m.picks.filter((x) => x === r).length ? 'on' : ''}" data-action="yop-pick" data-r="${r}" style="--rc:${RESOURCE_INFO[r].color}" ${s.bank[r] ? '' : 'disabled'}>
      ${icon(r, { size: 22 })}<span>${RESOURCE_INFO[r].label}</span>${m.picks.filter((x) => x === r).length ? `<b>×${m.picks.filter((x) => x === r).length}</b>` : ''}</button>`).join('')}</div>
      <p class="muted small">Pick two (the same one twice is fine). Click a picked card again to clear it.</p>`;
    ok = m.picks.length === 2;
  }
  if (t === 'monopoly') {
    body += `<div class="pick-grid">${RESOURCES.map((r) => `<button class="pick ${m.pick === r ? 'on' : ''}" data-action="mono-pick" data-r="${r}" style="--rc:${RESOURCE_INFO[r].color}">
      ${icon(r, { size: 22 })}<span>${RESOURCE_INFO[r].label}</span></button>`).join('')}</div>`;
    ok = !!m.pick;
  }
  return modalFrame(`Play ${DEV_INFO[t].label}`, body, {
    foot: `<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" data-action="play-dev" ${ok ? '' : 'disabled'}>Play card</button>`,
  });
}

function renderTrade() {
  const s = S();
  const pid = s.current;
  const p = s.players[pid];
  const t = app.trade;
  const tabs = `<div class="seg tabs">
    <button class="${t.tab === 'bank' ? 'on' : ''}" data-action="trade-tab" data-v="bank">Bank &amp; harbors</button>
    <button class="${t.tab === 'players' ? 'on' : ''}" data-action="trade-tab" data-v="players">Players</button>
  </div>`;
  let body;
  let foot = '';
  if (t.tab === 'bank') {
    const ratios = G.tradeRatios(s, pid);
    body = `<div class="bank-trade">
      <div><div class="field-label">You give</div>
      ${RESOURCES.map((r) => `<button class="trade-opt ${t.give === r ? 'on' : ''}" data-action="bank-give" data-r="${r}" ${p.resources[r] >= ratios[r] ? '' : 'disabled'} style="--rc:${RESOURCE_INFO[r].color}">
        ${icon(r, { size: 20 })}<span>${RESOURCE_INFO[r].label}</span><small>have ${p.resources[r]}</small><b class="ratio ${ratios[r] < 4 ? 'good' : ''}">${ratios[r]}:1</b></button>`).join('')}
      </div>
      <div class="bank-arrow">${icon('end', { size: 22 })}</div>
      <div><div class="field-label">You receive</div>
      ${RESOURCES.map((r) => `<button class="trade-opt ${t.get === r ? 'on' : ''}" data-action="bank-get" data-r="${r}" ${s.bank[r] && r !== t.give ? '' : 'disabled'} style="--rc:${RESOURCE_INFO[r].color}">
        ${icon(r, { size: 20 })}<span>${RESOURCE_INFO[r].label}</span><small>bank ${s.bank[r]}</small></button>`).join('')}
      </div>
    </div>
    <p class="muted small">Standard rate is 4:1. Settling on a harbor improves it to 3:1, or 2:1 for its resource.</p>`;
    const ready = t.give && t.get && t.give !== t.get;
    foot = `<button class="btn" data-action="close-modal">Done</button>
      <button class="btn primary" data-action="bank-trade" ${ready ? '' : 'disabled'}>${ready ? `Trade ${ratios[t.give]} ${RESOURCE_INFO[t.give].label} for 1 ${RESOURCE_INFO[t.get].label}` : 'Choose resources'}</button>`;
  } else {
    const others = s.players.filter((o) => o.id !== pid);
    const ready = G.handTotal(t.offer) > 0 && G.handTotal(t.want) > 0 && RESOURCES.every((r) => !(t.offer[r] && t.want[r]));
    const responses = t.responses;
    body = `<div class="offer-grid">
      <div><div class="field-label">You give</div><div class="steppers">${RESOURCES.map((r) => stepper('offer', r, t.offer[r], p.resources[r])).join('')}</div></div>
      <div><div class="field-label">You want</div><div class="steppers">${RESOURCES.map((r) => stepper('want', r, t.want[r], 9)).join('')}</div></div>
    </div>
    <div class="responses">
      ${others.map((o) => {
        const r = responses ? responses[o.id] : null;
        let ctl = '<span class="muted small">—</span>';
        if (r === 'accept') ctl = `<span class="resp ok">Accepts</span><button class="btn small primary" data-action="do-trade" data-pid="${o.id}">Trade</button>`;
        else if (r === 'decline') ctl = '<span class="resp no">Declines</span>';
        else if (r === 'ask') ctl = `<span class="muted small">${esc(o.name)}, accept?</span><button class="btn small" data-action="resp" data-pid="${o.id}" data-v="decline">No</button><button class="btn small primary" data-action="resp" data-pid="${o.id}" data-v="accept">Yes</button>`;
        return `<div class="resp-row" style="--pc:${o.colorHex}"><span class="pcard-color"></span><span class="choice-name">${esc(o.name)}</span>
          <span class="muted small">${G.handTotal(o.resources)} cards</span><span class="resp-ctl">${ctl}</span></div>`;
      }).join('')}
    </div>`;
    foot = `<button class="btn" data-action="close-modal">Done</button>
      <button class="btn primary" data-action="propose" ${ready ? '' : 'disabled'}>${responses ? 'Propose again' : 'Propose trade'}</button>`;
  }
  return modalFrame('Trade', tabs + body, { wide: true, foot });
}

function renderRules() {
  const body = `<div class="rules">
    <section><h4>Goal</h4><p>Be the first to reach the target score (10 by default) on your own turn. Settlements are worth 1 point, cities 2, Longest Road and Largest Army 2 each, and Victory Point cards 1.</p></section>
    <section><h4>Setup</h4><p>In turn order each player places a settlement and a road touching it. Then, in reverse order, everyone places a second settlement and road. The second settlement collects one of each resource around it.</p></section>
    <section><h4>Your turn</h4><p>Roll both dice. Every hex showing that number produces: each adjacent settlement takes 1 resource, each city 2. Hexes under the bandit produce nothing. Then trade and build in any order, and end your turn.</p></section>
    <section><h4>Building</h4><ul>
      <li><b>Road</b> — Lumber + Brick. Must connect to your road or building.</li>
      <li><b>Settlement</b> — Lumber + Brick + Wool + Grain. On a corner touching your road, with no building on any of the three neighbouring corners.</li>
      <li><b>City</b> — 2 Grain + 3 Ore. Replaces one of your settlements.</li>
      <li><b>Development card</b> — Wool + Grain + Ore.</li></ul>
      <p class="muted">Each player has 15 roads, 5 settlements and 4 cities.</p></section>
    <section><h4>Rolling a seven</h4><p>No one produces. Anyone holding more than 7 cards returns half (rounded down) to the bank. The roller moves the bandit to a new hex and steals one random card from a player with a building on it.</p></section>
    <section><h4>Trading</h4><p>On your turn, after rolling, you may trade with other players on any terms, or with the bank at 4:1. A settlement or city on a harbor improves that to 3:1, or 2:1 for the harbor’s resource.</p></section>
    <section><h4>Development cards</h4><p>Play at most one per turn, at any time during your turn (even before rolling), but not on the turn you bought it. <b>Knight</b>: move the bandit and steal. <b>Road Building</b>: 2 free roads. <b>Year of Plenty</b>: take any 2 resources. <b>Monopoly</b>: take every card of one resource from all players. <b>Victory Point</b>: 1 hidden point.</p></section>
    <section><h4>Awards</h4><p><b>Longest Road</b> goes to the first player with a continuous road of 5+ segments and moves to anyone who builds a longer one. Opponent buildings break a road. <b>Largest Army</b> goes to the first player to play 3 Knights and moves to anyone who plays more.</p></section>
    <section><h4>Shortcuts</h4><p><kbd>R</kbd> roll · <kbd>E</kbd> end turn · <kbd>Esc</kbd> cancel</p></section>
  </div>`;
  return modalFrame('How to play', body, { wide: true });
}

function renderMenu() {
  const s = S();
  const seed = s.config.seed ? `<code>${esc(s.config.seed)}</code>` : 'standard layout';
  const body = `<div class="menu-list">
    <div class="menu-row"><span>Map</span><span>${s.config.shape === 'classic' ? 'Classic' : 'Random'} island · ${seed}</span></div>
    <div class="menu-row"><span>Points to win</span><span>${s.config.target}</span></div>
    <div class="menu-row"><span>Computer speed</span>
      <div class="seg small">${['slow', 'normal', 'fast'].map((v) => `<button class="${prefs.speed === v ? 'on' : ''}" data-action="speed" data-v="${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
    <p class="muted small">Your game is saved in this browser after every move, so you can close the tab and come back.</p>
  </div>`;
  return modalFrame('Menu', body, {
    foot: `${s.phase === 'over' ? '<button class="btn" data-action="results">Results</button>' : ''}<button class="btn" data-action="confirm-new">New game</button><button class="btn primary" data-action="close-modal">Back to game</button>`,
  });
}

function renderGameOver() {
  const s = S();
  const ranked = s.players.slice().sort((a, b) => G.victoryPoints(s, b.id) - G.victoryPoints(s, a.id));
  const rows = ranked.map((p, i) => {
    const b = Object.values(s.buildings).filter((x) => x.player === p.id);
    const settle = b.filter((x) => x.type === 'settlement').length;
    const city = b.filter((x) => x.type === 'city').length;
    const vpc = p.dev.filter((c) => c.type === 'victory').length;
    const parts = [
      settle && `${settle} settlement${settle > 1 ? 's' : ''}`,
      city && `${city} cit${city > 1 ? 'ies' : 'y'}`,
      s.longestRoad === p.id && 'Longest Road',
      s.largestArmy === p.id && 'Largest Army',
      vpc && `${vpc} VP card${vpc > 1 ? 's' : ''}`,
    ].filter(Boolean).join(' · ');
    return `<div class="rank-row ${i === 0 ? 'first' : ''}" style="--pc:${p.colorHex}">
      <span class="rank">${i + 1}</span><span class="pcard-color"></span>
      <span class="choice-name">${esc(p.name)}<small>${parts}</small></span><b>${G.victoryPoints(s, p.id)}</b></div>`;
  }).join('');
  const w = s.players[s.winner];
  return modalFrame(`${esc(w.name)} wins`, `<p>After ${s.turn} turns, ${esc(w.name)} reached ${G.victoryPoints(s, w.id)} victory points.</p><div class="ranks">${rows}</div>`, {
    closable: true,
    foot: `<button class="btn" data-action="close-modal">View board</button><button class="btn primary" data-action="new-game">New game</button>`,
  });
}

// ---------------------------------------------------------------------------
// Actions

function run(fn, ...args) {
  try {
    fn(S(), ...args);
  } catch (e) {
    if (e instanceof G.RuleError) { toast(esc(e.message), 'error'); return false; }
    throw e;
  }
  return true;
}

function update() {
  if (app.screen !== 'game') { renderSetup(); return; }
  const s = S();
  // Clear a build mode that no longer makes sense.
  if (app.mode && (controller() === null || s.step !== 'main')) app.mode = null;
  if (app.modal && ['trade', 'dev'].includes(app.modal.type) && (controller() === null || !['main', 'preroll'].includes(s.step))) {
    app.modal = null;
    app.trade = null;
  }
  if (app.modal && app.modal.type === 'steal' && s.step !== 'steal') app.modal = null;
  if (app.modal && app.modal.type === 'discard' && (s.step !== 'discard' || !s.discards[app.modal.pid])) app.modal = null;
  notify();
  saveGame();
  renderGame();
  schedule();
}

function notify() {
  const s = S();
  const v = viewerId();
  if (s.lastSteal && s.lastSteal.seq > app.lastSeenSteal) {
    app.lastSeenSteal = s.lastSteal.seq;
    const { thief, victim, resource } = s.lastSteal;
    const label = `<b>${RESOURCE_INFO[resource].label}</b>`;
    if (v === thief) toast(`You stole 1 ${label} from ${esc(s.players[victim].name)}.`);
    else if (v === victim) toast(`${esc(s.players[thief].name)} stole 1 ${label} from you.`, 'warn');
  }
}

function afterAction() {
  update();
}

function delayFor(kind) {
  const base = { slow: 1.7, normal: 1, fast: 0.3 }[prefs.speed] || 1;
  const ms = { setup: 520, roll: 650, act: 620, end: 700, discard: 350 }[kind] || 600;
  return ms * base;
}

function schedule() {
  clearTimeout(app.aiTimer);
  const s = S();
  if (!s || app.screen !== 'game' || s.phase === 'over' || app.rolling) return;
  const actors = G.pendingActors(s);
  const ai = actors.find((id) => s.players[id].ai);
  if (ai === undefined) return;
  if (s.turn !== app.lastTurnSeen) { app.lastTurnSeen = s.turn; app.turnActions = 0; }
  let kind = 'act';
  if (s.phase === 'setup') kind = 'setup';
  else if (s.step === 'discard') kind = 'discard';
  else if (s.step === 'preroll') kind = 'roll';
  app.aiTimer = setTimeout(() => runAI(ai), delayFor(kind));
}

function runAI(pid) {
  const s = S();
  if (s.phase === 'play' && s.step === 'preroll' && s.current === pid) {
    const playable = G.playableDevCards(s, pid);
    if (!(playable.includes('knight') && AI.wantsEarlyKnight(s, pid))) {
      animateRoll(pid);
      return;
    }
  }
  app.turnActions++;
  try {
    if (app.turnActions > 60 && s.step === 'main' && s.current === pid) G.endTurn(s, pid);
    else AI.act(s, pid);
  } catch (e) {
    // A computer should never break the game; end its turn if it gets stuck.
    console.error(e);
    if (s.step === 'main' && s.current === pid) G.endTurn(s, pid);
  }
  afterAction();
}

function animateRoll(pid) {
  const s = S();
  const final = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
  app.rolling = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
  renderGame();
  const started = performance.now();
  const dur = prefs.speed === 'fast' ? 260 : 620;
  const tick = () => {
    if (performance.now() - started >= dur) {
      app.rolling = null;
      run(G.rollDice, pid, final);
      afterAction();
      return;
    }
    app.rolling = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    const el = root.querySelector('.dice');
    if (el) el.innerHTML = dieFace(app.rolling[0]) + dieFace(app.rolling[1]);
    setTimeout(tick, 70);
  };
  setTimeout(tick, 70);
}

function handleGameClick(t, ev) {
  const s = S();
  const a = t.dataset.action;
  const ctrl = controller();

  // Board clicks
  if (!a) {
    if (ctrl === null) return;
    const v = t.closest('[data-vertex]');
    const e = t.closest('[data-edge]');
    const h = t.closest('[data-hex]');
    if (v) {
      const id = Number(v.dataset.vertex);
      if (s.phase === 'setup') run(G.placeSetupSettlement, ctrl, id);
      else if (app.mode === 'settlement') { if (run(G.buildSettlement, ctrl, id)) app.mode = null; }
      else if (app.mode === 'city') { if (run(G.buildCity, ctrl, id)) app.mode = null; }
      afterAction();
    } else if (e) {
      const id = Number(e.dataset.edge);
      if (s.phase === 'setup') run(G.placeSetupRoad, ctrl, id);
      else if (s.step === 'roadBuilding') run(G.buildRoad, ctrl, id);
      else if (app.mode === 'road') { if (run(G.buildRoad, ctrl, id)) app.mode = null; }
      afterAction();
    } else if (h) {
      run(G.moveRobber, ctrl, Number(h.dataset.hex));
      afterAction();
    }
    return;
  }
  void ev;

  const m = app.modal;
  switch (a) {
    case 'rules': openModal({ type: 'rules' }); break;
    case 'menu': openModal({ type: 'menu' }); break;
    case 'close-modal':
      if (m && m.type === 'gameover') app.resultsDismissed = true;
      closeModal();
      break;
    case 'confirm-new':
      if (s.phase === 'over') { handleGameClick({ dataset: { action: 'new-game' } }); break; }
      openModal({ type: 'confirm-new' });
      break;
    case 'results':
      app.resultsDismissed = false;
      app.modal = null;
      update();
      break;
    case 'new-game':
      clearTimeout(app.aiTimer);
      try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
      app.screen = 'setup';
      app.state = null;
      app.modal = null;
      app.config.seed = randomSeed();
      renderSetup();
      break;
    case 'speed':
      prefs.speed = t.dataset.v;
      savePrefs();
      renderGame();
      schedule();
      break;
    case 'reveal':
      app.revealed = actingHuman();
      update();
      break;
    case 'roll':
      if (ctrl !== null && s.step === 'preroll') animateRoll(ctrl);
      break;
    case 'mode':
      app.mode = app.mode === t.dataset.mode ? null : t.dataset.mode;
      renderGame();
      break;
    case 'cancel-mode':
      app.mode = null;
      renderGame();
      break;
    case 'skip-roads':
      run(G.skipFreeRoads, ctrl);
      afterAction();
      break;
    case 'buy-dev': {
      const before = s.players[ctrl].dev.length;
      if (run(G.buyDevCard, ctrl)) {
        const card = s.players[ctrl].dev[before];
        toast(`You drew <b>${DEV_INFO[card.type].label}</b>.`);
      }
      afterAction();
      break;
    }
    case 'end-turn':
      if (run(G.endTurn, ctrl)) {
        app.mode = null;
        const next = s.players[s.current];
        if (!next.ai && humans().length > 1) app.revealed = null;
      }
      afterAction();
      break;
    case 'dev': {
      const type = t.dataset.type;
      if (type === 'knight') { run(G.playKnight, ctrl); afterAction(); break; }
      if (type === 'roadBuilding') { run(G.playRoadBuilding, ctrl); afterAction(); break; }
      openModal({ type: 'dev', card: type, picks: [], pick: null });
      break;
    }
    case 'yop-pick': {
      const r = t.dataset.r;
      const n = m.picks.filter((x) => x === r).length;
      if (n && (m.picks.length === 2 || n === 2)) m.picks = m.picks.filter((x) => x !== r);
      else if (m.picks.length < 2) m.picks.push(r);
      renderModalInPlace();
      break;
    }
    case 'mono-pick':
      m.pick = t.dataset.r;
      renderModalInPlace();
      break;
    case 'play-dev': {
      let ok = false;
      if (m.card === 'yearOfPlenty') ok = run(G.playYearOfPlenty, ctrl, m.picks[0], m.picks[1]);
      if (m.card === 'monopoly') ok = run(G.playMonopoly, ctrl, m.pick);
      if (ok) app.modal = null;
      afterAction();
      break;
    }
    case 'discard-inc':
    case 'discard-dec': {
      const r = t.dataset.r;
      const need = s.discards[m.pid];
      if (a === 'discard-inc' && G.handTotal(m.pick) < need && m.pick[r] < s.players[m.pid].resources[r]) m.pick[r]++;
      if (a === 'discard-dec' && m.pick[r] > 0) m.pick[r]--;
      renderModalInPlace();
      break;
    }
    case 'confirm-discard':
      if (run(G.discard, m.pid, m.pick)) app.modal = null;
      afterAction();
      break;
    case 'steal':
      run(G.steal, s.current, Number(t.dataset.pid));
      app.modal = null;
      afterAction();
      break;
    case 'trade':
      app.trade = { tab: 'bank', give: null, get: null, offer: G.emptyHand(), want: G.emptyHand(), responses: null };
      openModal({ type: 'trade' });
      break;
    case 'trade-tab':
      app.trade.tab = t.dataset.v;
      renderModalInPlace();
      break;
    case 'bank-give':
      app.trade.give = t.dataset.r;
      if (app.trade.get === app.trade.give) app.trade.get = null;
      renderModalInPlace();
      break;
    case 'bank-get':
      app.trade.get = t.dataset.r;
      renderModalInPlace();
      break;
    case 'bank-trade': {
      const { give, get } = app.trade;
      if (run(G.bankTrade, ctrl, give, get)) {
        if (s.players[ctrl].resources[give] < G.tradeRatios(s, ctrl)[give]) app.trade.give = null;
      }
      update();
      break;
    }
    case 'offer-inc': case 'offer-dec': case 'want-inc': case 'want-dec': {
      const [side, dir] = a.split('-');
      const hand = side === 'offer' ? app.trade.offer : app.trade.want;
      const r = t.dataset.r;
      if (dir === 'inc') {
        hand[r]++;
        const other = side === 'offer' ? app.trade.want : app.trade.offer;
        other[r] = 0;
      } else if (hand[r] > 0) hand[r]--;
      app.trade.responses = null;
      renderModalInPlace();
      break;
    }
    case 'propose': {
      const tr = app.trade;
      tr.responses = {};
      for (const o of s.players) {
        if (o.id === ctrl) continue;
        if (o.ai) tr.responses[o.id] = AI.evaluateOffer(s, o.id, tr.offer, tr.want, ctrl) ? 'accept' : 'decline';
        else {
          const can = RESOURCES.every((r) => o.resources[r] >= tr.want[r]);
          tr.responses[o.id] = can ? 'ask' : 'decline';
        }
      }
      G.log(s, `${s.players[ctrl].name} offers ${fmt(tr.offer)} for ${fmt(tr.want)}.`, ctrl, 'trade');
      update();
      break;
    }
    case 'resp':
      app.trade.responses[Number(t.dataset.pid)] = t.dataset.v;
      renderModalInPlace();
      break;
    case 'do-trade': {
      const tr = app.trade;
      if (run(G.playerTrade, ctrl, Number(t.dataset.pid), tr.offer, tr.want)) {
        tr.offer = G.emptyHand();
        tr.want = G.emptyHand();
        tr.responses = null;
      }
      update();
      break;
    }
    default:
      break;
  }
}

function fmt(hand) {
  return RESOURCES.filter((r) => hand[r]).map((r) => `${hand[r]} ${RESOURCE_INFO[r].label}`).join(', ');
}

function renderModalInPlace() {
  document.querySelectorAll('.modal-root').forEach((n) => n.remove());
  const html = renderModal();
  if (html) root.insertAdjacentHTML('beforeend', html);
}

// ---------------------------------------------------------------------------
// Events

root.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-action], [data-vertex], [data-edge], [data-hex]');
  if (!t || t.disabled) return;
  if (app.screen === 'setup') {
    if (t.dataset.action === 'close-modal') { app.modal = null; renderModalOnly(); return; }
    handleSetupClick(t);
  } else {
    handleGameClick(t, ev);
  }
});

root.addEventListener('input', (ev) => {
  if (app.screen !== 'setup') return;
  const t = ev.target;
  if (t.classList.contains('pname')) app.config.players[Number(t.dataset.i)].name = t.value;
});

root.addEventListener('change', (ev) => {
  if (app.screen !== 'setup') return;
  const t = ev.target;
  if (t.classList.contains('seed')) {
    app.config.seed = t.value.trim().toUpperCase() || randomSeed();
    renderSetup();
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.target.matches('input, textarea')) return;
  if (ev.key === 'Escape') {
    if (app.modal && !['discard', 'steal'].includes(app.modal.type)) closeModal();
    else if (app.mode) { app.mode = null; renderGame(); }
    return;
  }
  if (app.screen !== 'game' || app.modal || ev.metaKey || ev.ctrlKey) return;
  const s = S();
  const ctrl = controller();
  if (ctrl === null) return;
  if (ev.key === 'r' && s.step === 'preroll') animateRoll(ctrl);
  if (ev.key === 'e' && s.step === 'main') root.querySelector('[data-action="end-turn"]')?.click();
});

renderSetup();
