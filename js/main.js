// App controller: setup screen, game screen, dialogs and computer turns.

import {
  GAME_TITLE, RESOURCES, RESOURCE_INFO, COSTS, DEV_INFO, PLAYER_COLORS, DEFAULT_NAMES, DEV_DECK, boardSpec, SEA_SPEC,
} from './constants.js';
import { generateBoard } from './board.js';
import { randomSeed } from './rng.js';
import * as G from './game.js';
import * as AI from './ai.js';
import { play as playSound, setSoundEnabled, unlockAudio } from './sound.js';
import { renderBoard } from './render.js';
import { icon } from './icons.js';
import { openDuel, FIRE_MS } from './duel.js';
import { initBoardView, applyBoardView, zoomControls } from './view.js';
import { HostRoom, ClientLink, newRoomCode, normaliseCode, clientId as getClientId, describeError, brokerParam } from './net.js';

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
  setupMode: 'local', // local | online
  net: null, // online session, see "Online play" below
  joinCode: '',
  joinError: '',
  lastRollId: 0,
  lastDevCount: null,
  lastTurnNotified: null,
  pieces: null, // piece key -> time first seen, for placement animations
  firstAnnounced: false,
  lastTurnCue: null, // which turn the "your turn" sound last played for
  clockSkew: 0, // host clock minus ours, for turn timers on clients
  clock: null,
  lastTick: null,
  duelView: null, // the duel scene on this screen, if one is open
  duelRun: null, // host or local game: the duel score, { id, hp, last, timer }
  lastSeenDuel: 0,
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
    turnTime: 0,
    size: 'standard',
    lakes: false,
  };
}

function loadPrefs() {
  const base = { speed: 'normal', sound: true, duelSens: 0.4 };
  try { return { ...base, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return base; }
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
  // Lobby updates arrive while people type; keep the caret where it was.
  const el = document.activeElement;
  const focus = el && el.tagName === 'INPUT' && root.contains(el)
    ? { cls: el.classList[0], i: el.dataset.i, a: el.selectionStart, b: el.selectionEnd } : null;
  renderSetupInner();
  if (focus) {
    const sel = `input.${focus.cls}${focus.i !== undefined ? `[data-i="${focus.i}"]` : ''}`;
    const next = root.querySelector(sel);
    if (next && !next.disabled) {
      next.focus();
      try { next.setSelectionRange(focus.a, focus.b); } catch { /* not a text input */ }
    }
  }
}

function renderSetupInner() {
  if (app.net && app.net.role === 'client') { renderClientLobby(); return; }
  const c = app.config;
  const hosting = app.net && app.net.role === 'host';
  const saved = loadSavedGame();
  const board = generateBoard(c);
  const shuffled = c.seas || c.shape === 'random' || c.layout === 'random';
  const online = app.setupMode === 'online';

  let body;
  if (online && !hosting) {
    body = renderOnlineEntry();
  } else {
    body = `${hosting ? renderRoomPanel() : ''}
      ${playersField(hosting)}
      ${mapFields(c, shuffled)}
      <div class="setup-actions">
        ${hosting
          ? `<button class="btn primary lg" data-action="start" ${c.players.length >= 2 ? '' : 'disabled'}>Start game</button>
             <button class="btn lg" data-action="close-room">Close room</button>`
          : `<button class="btn primary lg" data-action="start">Start game</button>
             ${saved ? `<button class="btn lg" data-action="resume">Resume saved game <span class="muted">· turn ${saved.turn}${saved.hostCode ? ' · online' : ''}</span></button>` : ''}`}
      </div>`;
  }

  root.innerHTML = `
  <div class="setup">
    <header class="setup-head">
      <div class="brand">${logo()}<span>${GAME_TITLE}</span></div>
      <button class="btn ghost-light" data-action="rules">${icon('book', { size: 17 })}How to play</button>
    </header>
    <div class="setup-body">
      <section class="panel setup-panel">
        <div class="setup-title">
          <h1>${hosting ? 'Your room' : 'Start a game'}</h1>
          ${hosting ? '' : `<div class="seg" role="tablist">
            <button class="${online ? '' : 'on'}" data-action="setup-mode" data-v="local">${icon('user', { size: 15 })}This device</button>
            <button class="${online ? 'on' : ''}" data-action="setup-mode" data-v="online">${icon('globe', { size: 15 })}Online</button>
          </div>`}
        </div>
        <p class="lede">${hosting
          ? 'Share the code with friends. Their names appear below as they join.'
          : online
            ? 'Play with friends on their own computers or phones. One player hosts; everyone else joins with a code.'
            : `Settle the island, trade for what you lack, and be the first to ${c.target} victory points.`}</p>
        ${body}
      </section>
      <section class="setup-preview">
        <div class="preview-board">${renderBoard(board)}</div>
        <div class="preview-caption">
          <span>${mapLabel(c)}</span>
          <span class="muted">${mapFacts(c)}</span>
        </div>
      </section>
    </div>
  </div>`;
}

function playersField(hosting) {
  const c = app.config;
  const rows = c.players.map((p, i) => {
    const col = PLAYER_COLORS.find((x) => x.id === p.color);
    let kind;
    if (!hosting) {
      kind = `<div class="seg small" role="group" aria-label="Player type">
        <button class="${!p.ai ? 'on' : ''}" data-action="set-ai" data-i="${i}" data-v="0">${icon('user', { size: 15 })}Human</button>
        <button class="${p.ai ? 'on' : ''}" data-action="set-ai" data-i="${i}" data-v="1">${icon('cpu', { size: 15 })}Computer</button>
      </div>`;
    } else if (p.host) {
      kind = `<span class="pill">${icon('user', { size: 14 })}You · host</span>`;
    } else if (p.remote) {
      kind = `<span class="pill ${p.connected ? 'ok' : 'off'}"><i class="status-dot"></i>${p.connected ? 'Connected' : 'Left'}</span>`;
    } else {
      kind = `<span class="pill">${icon('cpu', { size: 14 })}Computer</span>`;
    }
    const nameField = p.remote
      ? `<div class="pname static">${esc(p.name)}</div>`
      : `<input class="pname" data-i="${i}" value="${esc(p.name)}" maxlength="16" aria-label="Player ${i + 1} name" spellcheck="false">`;
    const removable = hosting ? !p.host : c.players.length > 2;
    return `<div class="prow">
      <button class="swatch" data-action="cycle-color" data-i="${i}" style="--pc:${col.hex}" title="Change color (${col.label})" aria-label="Change color"></button>
      ${nameField}
      ${kind}
      <button class="icon-btn ghost" data-action="remove-player" data-i="${i}" ${removable ? '' : 'disabled'} title="${p.remote ? 'Remove from room' : 'Remove player'}" aria-label="Remove player">${icon('close', { size: 16 })}</button>
    </div>`;
  }).join('');
  return `<div class="field">
    <div class="field-label">Players <span class="muted">${c.players.length} of ${maxPlayers(c)}</span></div>
    <div class="prows">${rows}</div>
    <button class="btn subtle add-player" data-action="add-player" ${c.players.length >= maxPlayers(c) ? 'disabled' : ''}>${icon('plus', { size: 16 })}${hosting ? 'Add computer player' : 'Add player'}</button>
    <p class="hint">${hosting
      ? 'Empty seats can be filled with computer players. You can start as soon as there are two players.'
      : 'Several humans can share one screen. Each hand stays hidden until its owner takes the device.'}</p>
  </div>`;
}

function maxPlayers(cfg) {
  return cfg.seas ? SEA_SPEC.maxPlayers : boardSpec(cfg.size).maxPlayers;
}

function mapLabel(cfg) {
  if (cfg.seas) return `Island seas · seed <code>${esc(cfg.seed)}</code>`;
  const shuffled = cfg.shape === 'random' || cfg.layout === 'random';
  const size = cfg.size === 'large' ? 'large ' : '';
  const shape = `${cfg.shape === 'classic' ? 'Classic' : 'Random'} ${size}island`;
  return `${shape}${cfg.lakes ? ' with lakes' : ''} · ${shuffled && cfg.seed ? `seed <code>${esc(cfg.seed)}</code>` : 'standard layout'}`;
}

function mapFacts(cfg) {
  if (cfg.seas) return '1 main island · 4 small islands · ships, gold fields and a pirate';
  const spec = boardSpec(cfg.size);
  return `${spec.tiles} tiles · ${spec.harbors.length} harbors${cfg.lakes ? ' · lake shores trade 3:1' : ' · 6 and 8 never touch'}`;
}

function mapFields(c, shuffled) {
  // Players who can't be dropped (the host and people who joined online)
  // decide whether the island can shrink back to four seats.
  const fixedSeats = c.players.filter((p) => p.host || p.remote).length;
  const modeField = `<div class="field">
      <div class="field-label">Game</div>
      <div class="seg">
        <button class="${!c.seas ? 'on' : ''}" data-action="set-seas" data-v="0">Island <span class="seg-sub">base game</span></button>
        <button class="${c.seas ? 'on' : ''}" data-action="set-seas" data-v="1" ${fixedSeats > 4 ? 'disabled title="More than four people have joined"' : ''}>Island seas <span class="seg-sub">ships · 2–4</span></button>
      </div>
      ${c.seas ? '<p class="hint">Start on the main island, then build ships to reach four small islands. Your first settlement on each small island is worth 2 bonus points. Gold fields pay any resource, and the pirate raids ships. Played to 14 points.</p>' : ''}
    </div>`;
  if (c.seas) {
    return `${modeField}
    <div class="field two">
      <div>
        <div class="field-label">Map seed</div>
        <div class="seed-row">
          <input class="seed" value="${esc(c.seed)}" maxlength="12" spellcheck="false" aria-label="Map seed">
          <button class="icon-btn" data-action="reroll" title="New random map" aria-label="New random map">${icon('refresh', { size: 17 })}</button>
        </div>
      </div>
      <div>
        <div class="field-label">Points to win</div>
        <div class="seg">
          ${[12, 14, 16].map((n) => `<button class="${c.target === n ? 'on' : ''}" data-action="set-target" data-v="${n}">${n}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="field">
      <div class="field-label">Turn timer</div>
      <div class="seg">
        ${TURN_TIMES.map((n) => `<button class="${(c.turnTime || 0) === n ? 'on' : ''}" data-action="set-timer" data-v="${n}">${timerLabel(n)}</button>`).join('')}
      </div>
    </div>`;
  }
  return `${modeField}<div class="field two">
      <div>
        <div class="field-label">Island size</div>
        <div class="seg">
          <button class="${c.size !== 'large' ? 'on' : ''}" data-action="set-size" data-v="standard" ${fixedSeats > 4 ? 'disabled title="More than four people have joined"' : ''}>Standard <span class="seg-sub">2–4</span></button>
          <button class="${c.size === 'large' ? 'on' : ''}" data-action="set-size" data-v="large">Large <span class="seg-sub">5–6</span></button>
        </div>
      </div>
      <div>
        <div class="field-label">Lakes</div>
        <div class="seg">
          <button class="${!c.lakes ? 'on' : ''}" data-action="set-lakes" data-v="0">Off</button>
          <button class="${c.lakes ? 'on' : ''}" data-action="set-lakes" data-v="1" title="Inland lakes replace the deserts. Settlements on a lake shore trade 3:1.">On</button>
        </div>
      </div>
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
    <div class="field">
      <div class="field-label">Turn timer</div>
      <div class="seg">
        ${TURN_TIMES.map((n) => `<button class="${(c.turnTime || 0) === n ? 'on' : ''}" data-action="set-timer" data-v="${n}">${timerLabel(n)}</button>`).join('')}
      </div>
    </div>`;
}

function renderOnlineEntry() {
  const name = esc(prefs.name || '');
  const busy = app.net && app.net.status === 'connecting';
  return `<div class="online-grid">
      <div class="online-card">
        <h3>Host a game</h3>
        <p class="muted small">Create a room, choose the map, and invite friends with a code.</p>
        <label class="lbl">Your name<input class="net-name" data-i="h" value="${name}" maxlength="16" placeholder="Name" spellcheck="false"></label>
        <button class="btn primary" data-action="host" ${busy ? 'disabled' : ''}>${icon('plus', { size: 16 })}Create room</button>
      </div>
      <div class="online-card">
        <h3>Join a game</h3>
        <p class="muted small">Enter the code the host shared with you.</p>
        <label class="lbl">Room code<input class="join-code" value="${esc(app.joinCode)}" maxlength="8" placeholder="ABCDE" spellcheck="false" autocomplete="off"></label>
        <label class="lbl">Your name<input class="net-name" data-i="j" value="${name}" maxlength="16" placeholder="Name" spellcheck="false"></label>
        <button class="btn primary" data-action="join" ${busy ? 'disabled' : ''}>${busy ? 'Connecting…' : 'Join room'}</button>
      </div>
    </div>
    ${app.joinError ? `<p class="net-error">${esc(app.joinError)}</p>` : ''}
    <p class="hint">Players connect directly browser-to-browser. The host’s browser runs the game, so the host should keep this tab open until the game ends.</p>`;
}

function inviteLink(code) {
  const url = new URL(window.location.href);
  url.search = `?join=${code}${brokerParam() ? `&broker=${brokerParam()}` : ''}`;
  url.hash = '';
  return url.toString();
}

function renderRoomPanel() {
  const n = app.net;
  const status = n.status === 'open'
    ? `<span class="pill ok"><i class="status-dot"></i>Open for players</span>`
    : n.status === 'error'
      ? `<span class="pill off"><i class="status-dot"></i>${esc(n.error || 'Connection problem')}</span>`
      : `<span class="pill"><i class="status-dot pulse"></i>Opening room…</span>`;
  return `<div class="room">
    <div>
      <div class="field-label">Room code</div>
      <div class="room-code">${esc(n.code)}</div>
    </div>
    <div class="room-side">
      ${status}
      <button class="btn" data-action="copy-link">${icon('link', { size: 16 })}Copy invite link</button>
    </div>
  </div>`;
}

function renderClientLobby() {
  const n = app.net;
  const lobby = n.lobby;
  let left;
  if (!lobby) {
    left = `<h1>Joining ${esc(n.code)}</h1>
      <p class="lede">${n.status === 'error' ? esc(n.error) : 'Connecting to the host…'}</p>
      <div class="setup-actions"><button class="btn lg" data-action="leave">${n.status === 'error' ? 'Back' : 'Cancel'}</button></div>`;
  } else {
    const rows = lobby.players.map((p, i) => {
      const col = PLAYER_COLORS.find((x) => x.id === p.color) || PLAYER_COLORS[0];
      const tag = i === lobby.you ? '<span class="pill dark">You</span>'
        : p.host ? '<span class="pill">Host</span>'
          : p.ai ? `<span class="pill">${icon('cpu', { size: 14 })}Computer</span>`
            : `<span class="pill ${p.connected ? 'ok' : 'off'}"><i class="status-dot"></i>${p.connected ? 'Connected' : 'Left'}</span>`;
      return `<div class="prow lobby-row"><span class="swatch" style="--pc:${col.hex}"></span><div class="pname static">${esc(p.name)}</div>${tag}</div>`;
    }).join('');
    left = `<div class="setup-title"><h1>Room ${esc(n.code)}</h1><span class="pill ok"><i class="status-dot"></i>Connected</span></div>
      <p class="lede">Waiting for ${esc(lobby.players[0].name)} to start the game.</p>
      <div class="field"><div class="field-label">Players <span class="muted">${lobby.players.length} of ${maxPlayers(lobby)}</span></div><div class="prows">${rows}</div></div>
      <div class="field"><div class="field-label">Map</div>
        <p class="muted">${mapLabel(lobby)} · ${lobby.target} points to win · ${lobby.turnTime ? `${timerLabel(lobby.turnTime)} turns` : 'no turn timer'}</p></div>
      <div class="setup-actions"><button class="btn lg" data-action="leave">Leave room</button></div>`;
  }
  const board = lobby ? generateBoard(lobby) : null;
  root.innerHTML = `
  <div class="setup">
    <header class="setup-head">
      <div class="brand">${logo()}<span>${GAME_TITLE}</span></div>
      <button class="btn ghost-light" data-action="rules">${icon('book', { size: 17 })}How to play</button>
    </header>
    <div class="setup-body">
      <section class="panel setup-panel">${left}</section>
      <section class="setup-preview">${board ? `<div class="preview-board">${renderBoard(board)}</div>` : ''}</section>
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
    case 'remove-player': {
      const pl = c.players[i];
      if (app.net && app.net.role === 'host') {
        if (pl.host) break;
        if (pl.remote) kickClient(pl.clientId, 'The host removed you from the room.');
        c.players.splice(i, 1);
      } else if (c.players.length > 2) c.players.splice(i, 1);
      break;
    }
    case 'add-player': {
      if (c.players.length >= maxPlayers(c)) break;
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
    case 'set-size':
      c.size = t.dataset.v === 'large' ? 'large' : 'standard';
      // Drop computer and local seats from the end to fit a smaller island.
      for (let k = c.players.length - 1; k >= 0 && c.players.length > maxPlayers(c); k--) {
        if (!c.players[k].host && !c.players[k].remote) c.players.splice(k, 1);
      }
      break;
    case 'set-lakes':
      c.lakes = t.dataset.v === '1';
      break;
    case 'set-seas':
      c.seas = t.dataset.v === '1';
      if (c.seas) {
        c.target = SEA_SPEC.target;
        for (let k = c.players.length - 1; k >= 0 && c.players.length > maxPlayers(c); k--) {
          if (!c.players[k].host && !c.players[k].remote) c.players.splice(k, 1);
        }
      } else if (c.target > 12) c.target = 10;
      break;
    case 'set-timer':
      c.turnTime = Number(t.dataset.v);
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
    case 'setup-mode':
      app.setupMode = t.dataset.v;
      app.joinError = '';
      break;
    case 'host':
      hostRoom();
      return;
    case 'join':
      joinRoom(app.joinCode);
      return;
    case 'copy-link':
      copyInvite();
      return;
    case 'close-room':
      closeRoom();
      return;
    case 'leave':
      leaveRoom();
      return;
    default:
      return;
  }
  if (app.net && app.net.role === 'host') broadcastLobby();
  renderSetup();
}

function startGame() {
  const c = app.config;
  const players = c.players.map((p, i) => ({ name: p.name.trim() || `Player ${i + 1}`, color: p.color, ai: !!p.ai }));
  const state = G.createGame({ ...c, players });
  if (app.net && app.net.role === 'host') {
    state.hostCode = app.net.code;
    state.presence = {};
    app.net.sentBoard.clear();
    c.players.forEach((p, i) => {
      if (!p.remote) return;
      state.players[i].clientId = p.clientId;
      state.presence[i] = !!p.connected;
    });
  }
  resumeGame(state);
}

function resumeGame(state) {
  if (!state) return;
  app.state = state;
  app.screen = 'game';
  app.mode = null;
  app.modal = null;
  app.trade = null;
  app.lastSeenSteal = state.lastSteal ? state.lastSteal.seq : 0;
  app.lastSeenDuel = state.lastDuel ? state.lastDuel.seq : 0;
  app.lastSeenSwap = state.lastDevSwap ? state.lastDevSwap.seq : 0;
  app.resultsDismissed = false;
  app.lastDevCount = null;
  app.pieces = null;
  app.firstAnnounced = false;
  app.lastTurnCue = null;
  // A resumed game gets a fresh clock rather than one that ran out while away.
  if (state.timer) state.timer = null;
  const humans = state.players.filter((p) => !p.ai);
  app.revealed = humans.length === 1 ? humans[0].id : null;
  if (state.hostCode && !app.net) {
    // An online game resumed after a reload: reopen the same room.
    openHostRoom(state.hostCode);
    for (const k of Object.keys(state.presence || {})) state.presence[k] = false;
  }
  if (app.net && app.net.role === 'host') app.net.seat = 0;
  saveGame();
  update();
}

// ---------------------------------------------------------------------------
// Game view helpers

const S = () => app.state;
const isClient = () => !!app.net && app.net.role === 'client';
const isHost = () => !!app.net && app.net.role === 'host';

/** Humans playing on this device. Online, that is only your own seat. */
function humans() {
  const s = S();
  if (app.net) {
    const p = s.players[app.net.seat];
    return p && !p.ai ? [p] : [];
  }
  return s.players.filter((p) => !p.ai);
}
const isLocal = (pid) => humans().some((p) => p.id === pid);

function viewerId() {
  if (app.net) return app.net.seat ?? null;
  const hs = humans();
  if (!hs.length) return null;
  if (hs.length === 1) return hs[0].id;
  return app.revealed;
}

/** The human on this device who has to act right now, if any. */
function actingHuman() {
  const s = S();
  if (s.phase === 'over') return null;
  const actors = G.pendingActors(s);
  if (s.phase === 'play' && (s.step === 'discard' || s.step === 'gold')) {
    if (!app.net && actors.some((id) => s.players[id].ai)) return null; // computers first
    const mine = actors.filter(isLocal);
    return mine.length ? mine[0] : null;
  }
  return isLocal(s.current) ? s.current : null;
}

function needsCover() {
  const who = actingHuman();
  return humans().length >= 2 && who !== null && app.revealed !== who;
}

/** The human allowed to use the board and the dock right now. */
function controller() {
  if (needsCover() || app.rolling || (app.net && app.net.status === 'lost')) return null;
  const who = actingHuman();
  return who !== null && who === S().current ? who : null;
}

function boardTargets() {
  const s = S();
  const pid = controller();
  if (pid === null || app.modal) return {};
  if (s.phase === 'setup') {
    if (s.step === 'settlement') return { vertices: new Set(G.validSettlementSpots(s, pid, { setup: true })) };
    const from = { fromVertex: s.setup.lastVertex };
    return { edges: new Set(pieceKind(s, pid, from) === 'ship' ? G.validShipSpots(s, pid, from) : G.validRoadSpots(s, pid, from)) };
  }
  if (s.step === 'robber') {
    const t = { hexes: new Set(s.board.hexes.map((h) => h.id).filter((id) => id !== s.robber)) };
    if (G.isSea(s)) t.seas = new Set(s.board.seas.map((h) => h.id).filter((id) => id !== s.pirate));
    return t;
  }
  if (s.step === 'roadBuilding') return { edges: new Set(pieceKind(s, pid) === 'ship' ? G.validShipSpots(s, pid) : G.validRoadSpots(s, pid)) };
  if (s.step !== 'main' && s.step !== 'specialBuild') return {};
  if (app.mode === 'road') return { edges: new Set(G.validRoadSpots(s, pid)) };
  if (app.mode === 'ship') return { edges: new Set(G.validShipSpots(s, pid)) };
  if (app.mode === 'move-ship') {
    return app.moveFrom === null || app.moveFrom === undefined
      ? { edges: new Set(G.movableShips(s, pid)), picking: true }
      : { edges: new Set(G.shipMoveTargets(s, pid, app.moveFrom)) };
  }
  if (app.mode === 'settlement') return { vertices: new Set(G.validSettlementSpots(s, pid)) };
  if (app.mode === 'city') return { vertices: new Set(G.validCitySpots(s, pid)) };
  return {};
}

/**
 * Island seas: whether the next free piece (setup, Road Building) is a road
 * or a ship. The player toggles it; if only one kind fits, that one.
 */
function pieceKind(s, pid, opts) {
  if (!G.isSea(s)) return 'road';
  const p = s.players[pid];
  const roads = p.pieces.road > 0 && G.validRoadSpots(s, pid, opts).length > 0;
  const ships = p.pieces.ship > 0 && G.validShipSpots(s, pid, opts).length > 0;
  if (!ships) return 'road';
  if (!roads) return 'ship';
  return app.piece === 'ship' ? 'ship' : 'road';
}

function pieceToggle(s, pid, opts) {
  if (!G.isSea(s)) return '';
  const p = s.players[pid];
  const roads = p.pieces.road > 0 && G.validRoadSpots(s, pid, opts).length > 0;
  const ships = p.pieces.ship > 0 && G.validShipSpots(s, pid, opts).length > 0;
  if (!roads || !ships) return '';
  const k = pieceKind(s, pid, opts);
  return `<div class="seg small piece-toggle"><button class="${k === 'road' ? 'on' : ''}" data-action="piece" data-v="road">${icon('road', { size: 14 })}Road</button>
    <button class="${k === 'ship' ? 'on' : ''}" data-action="piece" data-v="ship">${icon('ship', { size: 14 })}Ship</button></div>`;
}

function stepText() {
  const s = S();
  const p = s.players[s.current];
  const you = controller() === s.current;
  if (s.phase === 'over') return `${esc(s.players[s.winner].name)} wins the game`;
  if (s.phase === 'setup') {
    const round = s.setup.index < s.players.length ? 'first' : 'second';
    if (s.step === 'settlement') return you ? `Place your ${round} settlement` : `${esc(p.name)} is placing a settlement`;
    if (G.isSea(s)) return you ? 'Place a road or ship touching it' : `${esc(p.name)} is placing a road or ship`;
    return you ? 'Place a road touching it' : `${esc(p.name)} is placing a road`;
  }
  switch (s.step) {
    case 'preroll': return you ? 'Roll the dice' : `${esc(p.name)} is about to roll`;
    case 'discard': {
      const names = Object.keys(s.discards).map((id) => esc(s.players[id].name));
      return `Waiting for ${names.join(', ')} to discard`;
    }
    case 'robber':
      if (G.isSea(s)) return you ? 'Move the bandit to a land hex, or the pirate to a sea hex' : `${esc(p.name)} is moving the bandit or the pirate`;
      return you ? 'Move the bandit to a new hex' : `${esc(p.name)} is moving the bandit`;
    case 'gold': {
      const names = Object.keys(s.goldPicks).map((id) => esc(s.players[id].name));
      return `Waiting for ${names.join(', ')} to choose gold`;
    }
    case 'steal': return you ? 'Choose a player to steal from' : `${esc(p.name)} is stealing`;
    case 'roadBuilding': {
      const what = G.isSea(s) ? `road${s.freeRoads > 1 ? 's or ships' : ' or ship'}` : `road${s.freeRoads > 1 ? 's' : ''}`;
      return you ? `Place ${s.freeRoads} free ${what}` : `${esc(p.name)} is building roads`;
    }
    default:
      if (!you) return s.step === 'specialBuild' ? `${esc(p.name)} may build between turns` : `${esc(p.name)} is taking their turn`;
      if (app.mode === 'road') return 'Choose where to build a road';
      if (app.mode === 'ship') return 'Choose where to build a ship';
      if (app.mode === 'move-ship') return app.moveFrom === null || app.moveFrom === undefined ? 'Choose a ship to move (one at the open end of a route)' : 'Choose where the ship sails to';
      if (app.mode === 'settlement') return 'Choose where to build a settlement';
      if (app.mode === 'city') return 'Choose a settlement to upgrade';
      if (s.step === 'specialBuild') return 'Between turns: build or buy a card, then press Done';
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
        ${timerMarkup()}
      </div>
      <div class="top-actions">
        <button class="btn ghost-light icon-only" data-action="sound" data-v="${prefs.sound ? 'off' : 'on'}" title="${prefs.sound ? 'Mute sound effects' : 'Turn sound effects on'}" aria-label="${prefs.sound ? 'Mute sound effects' : 'Turn sound effects on'}">${icon(prefs.sound ? 'sound' : 'mute', { size: 17 })}</button>
        <button class="btn ghost-light" data-action="rules">${icon('book', { size: 17 })}<span class="hide-sm">Rules</span></button>
        <button class="btn ghost-light" data-action="menu">${icon('menu', { size: 17 })}<span class="hide-sm">Menu</span></button>
      </div>
    </header>

    <aside class="players">${s.players.map((p) => renderPlayerCard(p, viewer)).join('')}${renderDevPanel(viewer)}</aside>

    <main class="board-area">
      ${renderPrompt(targets)}
      <div class="board-holder ${Object.keys(targets).length ? 'interactive' : ''}">
        ${renderBoard(s.board, s, { targets, targetColor: cur.colorHex, production: s.lastProduction, fresh: freshPieces(s), shipMarks: app.mode === 'move-ship' && app.moveFrom !== null && app.moveFrom !== undefined ? new Set([app.moveFrom]) : null })}
      </div>
      ${zoomControls()}
    </main>

    <aside class="side">
      ${renderCosts()}
      ${renderBank()}
      ${renderLog()}
    </aside>

    <footer class="dock">${renderDock(viewer)}</footer>
  </div>
  ${covered ? renderCover() : ''}
  ${app.net && app.net.status === 'lost' ? renderLostCover() : ''}
  ${renderModal()}`;

  applyBoardView();
  const logEl = root.querySelector('.log-list');
  if (logEl) logEl.scrollTop = logEl.scrollHeight;
  if ((s.rollId || 0) !== app.lastRollId) {
    if (app.lastRollId) root.querySelector('.dice')?.classList.add('landed');
    app.lastRollId = s.rollId || 0;
  }
}

function renderPlayerCard(p, viewer) {
  const s = S();
  const isCur = p.id === s.current && s.phase !== 'over';
  const own = p.id === viewer || s.phase === 'over';
  const pub = G.victoryPoints(s, p.id, { includeHidden: false });
  const hidden = p.dev.filter((c) => c.type === 'victory').length;
  const cards = G.cardCount(p);
  const needDiscard = s.step === 'discard' && s.discards[p.id];
  const offline = s.presence && p.id in s.presence && !s.presence[p.id];
  return `<div class="pcard ${isCur ? 'current' : ''} ${s.winner === p.id ? 'winner' : ''}" style="--pc:${p.colorHex}">
    <div class="pcard-head">
      <span class="pcard-color"></span>
      <span class="pcard-name">${esc(p.name)}</span>
      ${p.ai ? `<span class="tag">${p.takenOver ? 'CPU · away' : 'CPU'}</span>` : ''}
      ${!p.ai && offline ? '<span class="tag warn">Offline</span>' : ''}
      ${p.id === viewer && (humans().length > 1 || app.net) ? '<span class="tag dark">You</span>' : ''}
      <span class="pcard-vp" title="Victory points"><b>${own ? pub + hidden : pub}</b><small>VP</small></span>
    </div>
    <div class="pcard-stats">
      <span title="Resource cards" class="${cards > 7 ? 'warn' : ''}">${icon('card', { size: 16 })}${cards}</span>
      <span title="Development cards">${icon('dev', { size: 16 })}${p.dev.length}</span>
      <span title="Knights played">${icon('knight', { size: 16 })}${p.knights}</span>
      <span title="${G.isSea(s) ? 'Longest trade route (roads and ships)' : 'Longest road length'}">${icon('road', { size: 16, strokeWidth: 1.3 })}${p.roadLength}</span>
      ${G.isSea(s) ? `<span title="Small islands settled (2 bonus points each)">${icon('island', { size: 16 })}${(p.islands || []).length}</span>` : ''}
    </div>
    ${s.longestRoad === p.id || s.largestArmy === p.id || (own && hidden) || needDiscard ? `<div class="pcard-badges">
      ${s.longestRoad === p.id ? `<span class="badge">${icon('trophy', { size: 13 })}${G.routeAward(s)}</span>` : ''}
      ${s.largestArmy === p.id ? `<span class="badge">${icon('trophy', { size: 13 })}Largest Army</span>` : ''}
      ${own && hidden && s.phase !== 'over' ? `<span class="badge quiet">+${hidden} hidden VP</span>` : ''}
      ${needDiscard ? `<span class="badge warn">Discarding ${s.discards[p.id]}</span>` : ''}
    </div>` : ''}
    ${isHost() && offline && !p.ai && s.phase !== 'over' ? `<button class="btn small takeover" data-action="takeover" data-pid="${p.id}">${icon('cpu', { size: 14 })}Let the computer play</button>` : ''}
  </div>`;
}

function renderPrompt(targets) {
  const s = S();
  const you = controller() !== null;
  let extra = '';
  if (you && app.mode) extra = `<button class="btn small" data-action="cancel-mode">Cancel</button>`;
  if (you && s.phase === 'setup' && s.step === 'road') extra = pieceToggle(s, s.current, { fromVertex: s.setup.lastVertex });
  if (you && s.step === 'roadBuilding') extra = pieceToggle(s, s.current);
  if (you && s.step === 'roadBuilding' && targets.edges && !targets.edges.size && !G.freePieceSpots(s, s.current)) {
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
  if (G.isSea(S())) rows.splice(1, 0, ['ship', 'Ship', COSTS.ship, 'Sails to new islands']);
  return `<section class="panel costs">
    <h3>Building costs</h3>
    ${rows.map(([k, label, cost, note]) => `<div class="cost-row">
      <span class="cost-name">${icon(k, { size: 17 })}<span>${label}<small>${note}</small></span></span>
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
      ? `<button class="btn primary roll-btn" data-action="roll">${icon('dice', { size: 17 })}Roll dice</button>`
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
  const between = p && s.phase === 'play' && s.step === 'specialBuild';
  const canBuild = main || between;
  const reason = (ok, why) => (ok ? '' : why);
  const items = [
    {
      k: 'road', label: 'Road', cost: COSTS.road,
      why: !canBuild ? 'Not now' : reason(p.pieces.road > 0, 'No roads left') || reason(G.canAfford(p.resources, COSTS.road), 'Not enough resources') || reason(G.validRoadSpots(s, p.id).length, 'Nowhere to build'),
      left: p ? p.pieces.road : null,
    },
    ...(G.isSea(s) ? [{
      k: 'ship', label: 'Ship', cost: COSTS.ship,
      why: !canBuild ? 'Not now' : reason(p.pieces.ship > 0, 'No ships left') || reason(G.canAfford(p.resources, COSTS.ship), 'Not enough resources') || reason(G.validShipSpots(s, p.id).length, 'Nowhere to sail'),
      left: p ? p.pieces.ship : null,
    }] : []),
    {
      k: 'settlement', label: 'Settlement', cost: COSTS.settlement,
      why: !canBuild ? 'Not now' : reason(p.pieces.settlement > 0, 'No settlements left') || reason(G.canAfford(p.resources, COSTS.settlement), 'Not enough resources') || reason(G.validSettlementSpots(s, p.id).length, 'No legal spot — build roads first'),
      left: p ? p.pieces.settlement : null,
    },
    {
      k: 'city', label: 'City', cost: COSTS.city,
      why: !canBuild ? 'Not now' : reason(p.pieces.city > 0, 'No cities left') || reason(G.canAfford(p.resources, COSTS.city), 'Not enough resources') || reason(G.validCitySpots(s, p.id).length, 'No settlement to upgrade'),
      left: p ? p.pieces.city : null,
    },
    {
      k: 'dev', label: 'Card', cost: COSTS.dev,
      why: !canBuild ? 'Not now' : reason(s.deck.length, 'Deck is empty') || reason(G.canAfford(p.resources, COSTS.dev), 'Not enough resources'),
      left: null,
    },
  ];
  const builds = items.map((it) => `<button class="abtn ${app.mode === it.k ? 'on' : ''}" data-action="${it.k === 'dev' ? 'buy-dev' : 'mode'}" data-mode="${it.k}" ${it.why ? 'disabled' : ''} title="${it.why ? esc(it.why) : it.k === 'dev' ? 'Buy a development card' : `Build a ${it.label.toLowerCase()}`}">
      <span class="abtn-top">${icon(it.k, { size: 17 })}<span>${it.label}</span></span>
      <span class="abtn-cost">${costChips(it.cost)}${it.left !== null ? `<small title="${it.left} left">${it.left}</small>` : ''}</span>
    </button>`).join('');
  const moveWhy = !main ? 'Not now' : s.shipMoved === s.turn ? 'One ship move a turn' : G.movableShips(s, p.id).length ? '' : 'No ship can move';
  const move = G.isSea(s) ? `<button class="abtn plain ${app.mode === 'move-ship' ? 'on' : ''}" data-action="mode" data-mode="move-ship" ${moveWhy ? 'disabled' : ''} title="${esc(moveWhy || 'Move the ship at the open end of a route')}">
      <span class="abtn-top">${icon('ship', { size: 17 })}<span>Move</span></span><span class="abtn-sub">1 ship a turn</span></button>` : '';
  return `<div class="actions ${G.isSea(s) ? 'sea' : ''}">
    ${builds}${move}
    <button class="abtn plain" data-action="trade" ${main ? '' : 'disabled'} title="Trade with the bank, harbors or players">
      <span class="abtn-top">${icon('trade', { size: 17 })}<span>Trade</span></span><span class="abtn-sub">Bank · players</span></button>
    <button class="abtn end" data-action="end-turn" ${canBuild ? '' : 'disabled'} title="${between ? 'Finish building (E)' : 'End your turn (E)'}">
      <span class="abtn-top"><span>${between ? 'Done' : 'End turn'}</span>${icon('end', { size: 17 })}</span><span class="abtn-sub"><kbd>E</kbd></span></button>
  </div>`;
}

function renderCover() {
  const s = S();
  const who = s.players[actingHuman()];
  const why = s.phase === 'play' && s.step === 'discard'
    ? `A seven was rolled. ${esc(who.name)} must discard.`
    : s.phase === 'setup' ? 'Place your starting settlement and road.'
      : s.step === 'specialBuild' ? 'Special building phase: you may build before the next turn.' : 'It’s your turn.';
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

function renderLostCover() {
  const n = app.net;
  return `<div class="cover">
    <div class="cover-card">
      <p class="muted">Room ${esc(n.code)}</p>
      <h2>Connection lost</h2>
      <p>${n.gaveUp ? 'Could not reach the host. They may have closed the game.' : 'Trying to reconnect to the host…'}</p>
      <div class="cover-actions">
        ${n.gaveUp ? '<button class="btn primary" data-action="retry">Try again</button>' : ''}
        <button class="btn" data-action="leave">Leave game</button>
      </div>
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
  if (s.step === 'gold' && s.goldPicks[who]) {
    if (!app.modal || app.modal.type !== 'gold' || app.modal.pid !== who) return { type: 'gold', pid: who, pick: G.emptyHand() };
    return app.modal;
  }
  if (s.step === 'steal' && who === s.current) return { type: 'steal' };
  return null;
}

/** Online: a trade offer waiting for this player's answer. */
/** Online: a development card swap waiting for this player's answer. */
function devSwapWaiting() {
  const s = S();
  return !!(app.net && s && s.phase === 'play' && s.devSwap && s.devSwap.status === 'pending' &&
    s.devSwap.to === app.net.seat && app.devSwapDismissed !== s.devSwap.id);
}

function offerWaiting() {
  const s = S();
  return !!(app.net && s && s.phase === 'play' && s.offer && s.offer.responses[app.net.seat] === 'pending' &&
    app.offerDismissed !== s.offer.id);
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
  if (!forced && app.screen === 'game' && offerWaiting() && (!app.modal || app.modal.type === 'offer')) app.modal = { type: 'offer' };
  if (app.modal && app.modal.type === 'offer' && !offerWaiting()) app.modal = null;
  if (!forced && app.screen === 'game' && devSwapWaiting() && (!app.modal || ['offer', 'devswap'].includes(app.modal.type))) app.modal = { type: 'devswap' };
  if (app.modal && app.modal.type === 'devswap' && !devSwapWaiting()) app.modal = null;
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
    case 'gold': return renderGold(m);
    case 'steal': return renderSteal();
    case 'trade': return renderTrade();
    case 'duel': return renderDuelPicker();
    case 'offer': return renderOfferPrompt();
    case 'devswap': return renderDevSwapPrompt();
    case 'dev': return renderDevModal(m);
    case 'gameover': return renderGameOver();
    case 'confirm-new': return modalFrame(isHost() ? 'End the online game?' : 'Start a new game?', `<p>${isHost() ? 'The room closes and everyone returns to the start screen.' : 'The current game will be lost.'}</p>`, {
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

function renderGold(m) {
  const s = S();
  const p = s.players[m.pid];
  const need = G.goldOwed(s, m.pid);
  const picked = G.handTotal(m.pick);
  const body = `<p>${esc(p.name)} collects from a gold field. Take <b>${need}</b> resource${need === 1 ? '' : 's'} of your choice from the bank.</p>
    <div class="steppers">${RESOURCES.map((r) => stepper('gold', r, m.pick[r], Math.min(s.bank[r], need))).join('')}</div>`;
  return modalFrame('Gold!', body, {
    closable: false,
    foot: `<span class="muted">${picked} of ${need} chosen</span><button class="btn primary" data-action="confirm-gold" ${picked === need ? '' : 'disabled'}>Take ${need}</button>`,
  });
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
        <span class="muted">${G.cardCount(p)} cards</span></button>`;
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

// Your cards, shown while trading, with what the trade on the table would
// leave you holding.
function handStrip(p, delta = null) {
  const cells = RESOURCES.map((r) => {
    const have = p.resources[r];
    const d = delta ? delta[r] || 0 : 0;
    const after = d ? `<span class="hs-after ${d > 0 ? 'up' : 'down'}">${icon('end', { size: 11, strokeWidth: 2 })}${have + d}</span>` : '';
    return `<div class="hs-cell ${have ? '' : 'zero'}" style="--rc:${RESOURCE_INFO[r].color}" title="${have} ${RESOURCE_INFO[r].label}">
      ${icon(r, { size: 18 })}<b>${have}</b>${after}</div>`;
  }).join('');
  return `<div class="hand-strip"><div class="field-label">Your hand <span class="muted">${G.handTotal(p.resources)} cards</span></div><div class="hs-cells">${cells}</div></div>`;
}

function renderTrade() {
  const s = S();
  const pid = s.current;
  const p = s.players[pid];
  const t = app.trade;
  const tabs = `<div class="seg tabs">
    <button class="${t.tab === 'bank' ? 'on' : ''}" data-action="trade-tab" data-v="bank">Bank &amp; harbors</button>
    <button class="${t.tab === 'players' ? 'on' : ''}" data-action="trade-tab" data-v="players">Players</button>
    <button class="${t.tab === 'dev' ? 'on' : ''}" data-action="trade-tab" data-v="dev">Development cards</button>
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
    if (ready) body = handStrip(p, { [t.give]: -ratios[t.give], [t.get]: 1 }) + body;
    else body = handStrip(p) + body;
    foot = `${duelButton()}<button class="btn" data-action="close-modal">Done</button>
      <button class="btn primary" data-action="bank-trade" ${ready ? '' : 'disabled'}>${ready ? `Trade ${ratios[t.give]} ${RESOURCE_INFO[t.give].label} for 1 ${RESOURCE_INFO[t.get].label}` : 'Choose resources'}</button>`;
  } else if (t.tab === 'dev') {
    ({ body, foot } = renderDevSwapTab(s, pid));
  } else {
    const others = s.players.filter((o) => o.id !== pid);
    // Wanting nothing back makes the offer a gift, which is allowed.
    const gift = G.handTotal(t.want) === 0;
    const ready = G.handTotal(t.offer) > 0 && RESOURCES.every((r) => !(t.offer[r] && t.want[r]));
    const offer = s.offer && s.offer.from === pid ? s.offer : null;
    const delta = Object.fromEntries(RESOURCES.map((r) => [r, (t.want[r] || 0) - (t.offer[r] || 0)]));
    body = `${handStrip(p, delta)}<div class="offer-grid">
      <div><div class="field-label">You give</div><div class="steppers">${RESOURCES.map((r) => stepper('offer', r, t.offer[r], p.resources[r])).join('')}</div></div>
      <div><div class="field-label">You want</div><div class="steppers">${RESOURCES.map((r) => stepper('want', r, t.want[r], 9)).join('')}</div></div>
    </div>
    ${offer ? `<p class="offer-line">Offered <b>${esc(fmt(offer.give))}</b> ${G.handTotal(offer.get) ? `for <b>${esc(fmt(offer.get))}</b>` : 'as a gift'}</p>` : ''}
    ${!offer && gift && ready ? '<p class="muted small">Asking for nothing makes this a gift. They still have to accept it.</p>' : ''}
    <div class="responses">
      ${others.map((o) => {
        const r = offer ? offer.responses[o.id] : null;
        let ctl = '<span class="muted small">—</span>';
        if (r === 'accept') ctl = `<span class="resp ok">Accepts</span><button class="btn small primary" data-action="do-trade" data-pid="${o.id}">Trade</button>`;
        else if (r === 'decline') ctl = '<span class="resp no">Declines</span>';
        else if (r === 'pending' && !app.net && !o.ai) ctl = `<span class="muted small">${esc(o.name)}, accept?</span><button class="btn small" data-action="resp" data-pid="${o.id}" data-v="0">No</button><button class="btn small primary" data-action="resp" data-pid="${o.id}" data-v="1">Yes</button>`;
        else if (r === 'pending') ctl = '<span class="resp wait"><i class="status-dot pulse"></i>Deciding…</span>';
        return `<div class="resp-row" style="--pc:${o.colorHex}"><span class="pcard-color"></span><span class="choice-name">${esc(o.name)}</span>
          <span class="muted small">${G.cardCount(o)} cards</span><span class="resp-ctl">${ctl}</span></div>`;
      }).join('')}
    </div>`;
    foot = `${duelButton()}<button class="btn" data-action="close-modal">Done</button>
      <button class="btn primary" data-action="propose" ${ready ? '' : 'disabled'}>${offer ? 'Make new offer' : gift && ready ? 'Offer as a gift' : 'Propose trade'}</button>`;
  }
  return modalFrame('Trade', tabs + body, { wide: true, foot });
}

function duelBlocked() {
  const s = S();
  if (s.step !== 'main') return 'Roll the dice first.';
  if (s.duelTurn === s.turn) return 'One duel a turn.';
  return '';
}

function duelButton() {
  const why = duelBlocked();
  return `<button class="btn small duel-btn" data-action="duel-pick" ${why ? `disabled title="${why}"` : 'title="Challenge a player to a duel"'}>${icon('duel', { size: 15 })}Duel</button>`;
}

function renderDuelPicker() {
  const s = S();
  const pid = s.current;
  const rows = s.players.filter((o) => o.id !== pid).map((o) => `<button class="choice duel-choice" data-action="duel-go" data-pid="${o.id}" style="--pc:${o.colorHex}">
      <span class="choice-name">${esc(o.name)}</span>
      <span class="muted small">${G.cardCount(o)} cards${o.ai ? ' · computer' : ''}</span></button>`).join('');
  const body = `<p>A 15-second pistol duel. Three body shots or one headshot wins, and the winner takes <b>1 random card</b> from the loser. If time runs out, nobody wins. One duel a turn.</p>
    <div class="choice-list">${rows}</div>
    ${app.net ? '<p class="muted small">Everyone else watches.</p>' : ''}`;
  return modalFrame('Duel', body, { foot: '<button class="btn" data-action="trade">Back to trade</button>' });
}

// Swapping development cards: one fixed path. Propose to one player, they
// accept, you confirm. One random card from each hand changes sides.
function renderDevSwapTab(s, pid) {
  const p = s.players[pid];
  const sw = s.devSwap && s.devSwap.from === pid ? s.devSwap : null;
  const mine = p.dev.length;
  const steps = ['Propose', 'They accept', 'You confirm'];
  const stage = !sw ? 0 : sw.status === 'pending' ? 1 : sw.status === 'accept' ? 2 : 0;
  const path = `<ol class="swap-path">${steps.map((x, i) => `<li class="${i < stage ? 'done' : i === stage ? 'now' : ''}"><b>${i + 1}</b>${x}</li>`).join('')}</ol>`;
  const rows = s.players.filter((o) => o.id !== pid).map((o) => {
    const theirs = o.dev.length;
    let ctl;
    if (sw && sw.to === o.id) {
      if (sw.status === 'pending' && !app.net && !o.ai) {
        ctl = `<span class="muted small">${esc(o.name)}, accept?</span><button class="btn small" data-action="swap-resp" data-pid="${o.id}" data-v="0">No</button><button class="btn small primary" data-action="swap-resp" data-pid="${o.id}" data-v="1">Yes</button>`;
      } else if (sw.status === 'pending') ctl = '<span class="resp wait"><i class="status-dot pulse"></i>Deciding…</span>';
      else if (sw.status === 'accept') ctl = '<span class="resp ok">Accepts</span>';
      else ctl = '<span class="resp no">Declines</span>';
    } else {
      const why = !mine ? 'You have no development cards' : !theirs ? 'No development cards' : sw && sw.status !== 'decline' ? 'One swap at a time' : '';
      ctl = `<button class="btn small" data-action="swap-propose" data-pid="${o.id}" ${why ? `disabled title="${why}"` : ''}>Propose swap</button>`;
    }
    return `<div class="resp-row" style="--pc:${o.colorHex}"><span class="pcard-color"></span><span class="choice-name">${esc(o.name)}</span>
      <span class="muted small">${theirs} development card${theirs === 1 ? '' : 's'}</span><span class="resp-ctl">${ctl}</span></div>`;
  }).join('');
  const body = `<div class="swap-intro">
      <p>Swap <b>one random development card</b> with another player. Neither of you picks which card: one is drawn at random from each hand.</p>
      <ul class="muted small"><li>Both players need at least one development card.</li><li>They must accept, then you confirm.</li><li>A card you receive can’t be played this turn.</li></ul>
    </div>
    ${path}
    <div class="field-label">Your development cards <span class="muted">${mine}</span></div>
    <div class="responses">${rows}</div>`;
  const foot = `${duelButton()}<button class="btn" data-action="close-modal">Done</button>
    ${sw && sw.status !== 'decline' ? '<button class="btn" data-action="swap-cancel">Cancel swap</button>' : ''}
    <button class="btn primary" data-action="swap-confirm" ${sw && sw.status === 'accept' ? '' : 'disabled'}>Confirm swap</button>`;
  return { body, foot };
}

function renderDevSwapPrompt() {
  const s = S();
  const sw = s.devSwap;
  const me = s.players[app.net.seat];
  const from = s.players[sw.from];
  const body = `<div class="offer-box" style="--pc:${from.colorHex}">
      <div><div class="field-label">${esc(from.name)} gives you</div><div class="offer-chips"><span class="swap-card">1 random card</span><span class="muted small">of ${from.dev.length}</span></div></div>
      <div class="bank-arrow">${icon('trade', { size: 22 })}</div>
      <div><div class="field-label">You give ${esc(from.name)}</div><div class="offer-chips"><span class="swap-card">1 random card</span><span class="muted small">of your ${me.dev.length}</span></div></div>
    </div>
    <p class="muted small">Neither of you chooses: one development card is drawn at random from each hand. If you accept, ${esc(from.name)} confirms the swap. A card you receive counts as new.</p>`;
  return modalFrame(`Development card swap from ${esc(from.name)}`, body, {
    foot: `<button class="btn" data-action="swap-reply" data-v="0">Decline</button>
      <button class="btn primary" data-action="swap-reply" data-v="1" ${me.dev.length ? '' : 'disabled'}>Accept</button>`,
  });
}

function renderOfferPrompt() {
  const s = S();
  const o = s.offer;
  const me = s.players[app.net.seat];
  const from = s.players[o.from];
  const can = RESOURCES.every((r) => me.resources[r] >= o.get[r]);
  const side = (hand) => RESOURCES.filter((r) => hand[r]).map((r) => resChip(r, hand[r], { size: 16 })).join('');
  const body = `<div class="offer-box" style="--pc:${from.colorHex}">
      <div><div class="field-label">${esc(from.name)} gives you</div><div class="offer-chips">${side(o.give)}</div></div>
      <div class="bank-arrow">${icon('trade', { size: 22 })}</div>
      <div><div class="field-label">You give ${esc(from.name)}</div><div class="offer-chips">${G.handTotal(o.get) ? side(o.get) : '<span class="muted">Nothing — it’s a gift</span>'}</div></div>
    </div>
    ${handStrip(me, can ? Object.fromEntries(RESOURCES.map((r) => [r, (o.give[r] || 0) - (o.get[r] || 0)])) : null)}
    ${can ? '' : '<p class="muted small">You don’t have the cards they asked for.</p>'}`;
  return modalFrame(`${G.handTotal(o.get) ? 'Trade offer' : 'Gift'} from ${esc(from.name)}`, body, {
    foot: `<button class="btn" data-action="offer-reply" data-v="0">Decline</button>
      <button class="btn primary" data-action="offer-reply" data-v="1" ${can ? '' : 'disabled'}>Accept</button>`,
  });
}

function renderRules() {
  const body = `<div class="rules">
    <section><h4>Goal</h4><p>Be the first to reach the target score (10 by default) on your own turn. Settlements are worth 1 point, cities 2, Longest Road and Largest Army 2 each, and Victory Point cards 1.</p></section>
    <section><h4>Setup</h4><p>The first player is drawn at random. In turn order each player places a settlement and a road touching it. Then, in reverse order, everyone places a second settlement and road. The second settlement collects one of each resource around it.</p></section>
    <section><h4>Your turn</h4><p>Roll both dice. Every hex showing that number produces: each adjacent settlement takes 1 resource, each city 2. Hexes under the bandit produce nothing. Then trade and build in any order, and end your turn.</p></section>
    <section><h4>Building</h4><ul>
      <li><b>Road</b> — Lumber + Brick. Must connect to your road or building.</li>
      <li><b>Settlement</b> — Lumber + Brick + Wool + Grain. On a corner touching your road, with no building on any of the three neighbouring corners.</li>
      <li><b>City</b> — 2 Grain + 3 Ore. Replaces one of your settlements.</li>
      <li><b>Development card</b> — Wool + Grain + Ore.</li></ul>
      <p class="muted">Each player has 15 roads, 5 settlements and 4 cities.</p></section>
    <section><h4>Rolling a seven</h4><p>No one produces. Anyone holding more than 7 cards returns half (rounded down) to the bank. The roller moves the bandit to a new hex and steals one random card from a player with a building on it.</p></section>
    <section><h4>Trading</h4><p>On your turn, after rolling, you may trade with other players on any terms, or with the bank at 4:1. You may also give cards away as a gift by asking for nothing back; the other player still has to accept. A settlement or city on a harbor improves that to 3:1, or 2:1 for the harbor’s resource.</p></section>
    <section><h4>Development cards</h4><p>Play at most one per turn, at any time during your turn (even before rolling), but not on the turn you bought it. <b>Knight</b>: move the bandit and steal. <b>Road Building</b>: 2 free roads. <b>Year of Plenty</b>: take any 2 resources. <b>Monopoly</b>: take every card of one resource from all players. <b>Victory Point</b>: 1 hidden point.</p></section>
    <section><h4>Awards</h4><p><b>Longest Road</b> goes to the first player with a continuous road of 5+ segments and moves to anyone who builds a longer one. Opponent buildings break a road. <b>Largest Army</b> goes to the first player to play 3 Knights and moves to anyone who plays more.</p></section>
    <section><h4>Large island</h4><p>For five or six players: 30 tiles, 11 harbors, 24 of each resource and 34 development cards. After each turn there is a <b>special building phase</b>: every other player, in order, may build or buy a development card (no trading or playing cards) before the next player rolls.</p></section>
    <section><h4>Lakes</h4><p>Inland lakes take the place of the deserts. Lakes produce nothing, and the bandit starts there. Every corner on a lake shore has a jetty: a settlement or city there trades any resource at 3:1.</p></section>
    <section><h4>Duels</h4><p>Once a turn, after rolling, you can challenge another player to a duel from the trade window: 15 seconds, one pistol each, one crate in the middle. Three body shots or one headshot wins, and the winner takes 1 random card from the loser. A draw changes nothing. Everyone else watches. Move with <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>, jump with <kbd>Space</kbd>, click to shoot, and set mouse sensitivity with <kbd>[</kbd> <kbd>]</kbd> or in the menu.</p></section>
    <section><h4>Development card swap</h4><p>From the <b>Swap cards</b> tab of the trade window, after rolling, you can offer another player a blind swap of development cards. It follows one path: <b>1.</b> you propose, <b>2.</b> they accept, <b>3.</b> you confirm. Both players must hold at least one development card. Neither of you chooses: one random card moves from each hand to the other. A card you receive cannot be played until your next turn.</p></section>
    <section><h4>Island seas</h4><p>For 2–4 players, played to 14 points. A main island, several small islands and gold fields lie in open sea. Everyone starts on the main island.</p><ul>
      <li><b>Ship</b> — Lumber + Wool (15 each). Placed on an edge beside the sea, connected to your own building or ship. A road and a ship can only join at your own settlement or city.</li>
      <li><b>Moving ships</b> — Once a turn you may move one ship from the open end of a shipping route, if you did not build it this turn.</li>
      <li><b>Pirate</b> — On a 7 or a Knight you move the bandit or the pirate. The pirate blocks building and moving ships beside it, and you steal from a player with a ship there.</li>
      <li><b>Gold fields</b> — Pay one resource of your choice per settlement, two per city.</li>
      <li><b>New islands</b> — Your first settlement on each small island is worth 2 extra points.</li>
      <li><b>Longest Trade Route</b> — Replaces Longest Road. Roads and ships both count.</li>
      <li>In setup, a coastal settlement can take a ship instead of a road. Road Building can place ships.</li></ul></section>
    <section><h4>Moving around the map</h4><p>Scroll to zoom in on the spot under the pointer. Hold the scroll wheel and drag to move the map; once zoomed in, dragging with the left button works too. On a touch screen, pinch to zoom. The buttons at the bottom right of the map zoom in and out, and <b>Fit</b> shows the whole board again.</p></section>
    <section><h4>Shortcuts</h4><p><kbd>E</kbd> end turn · <kbd>Esc</kbd> cancel · <kbd>+</kbd> <kbd>−</kbd> zoom · <kbd>0</kbd> fit the board</p></section>
  </div>`;
  return modalFrame('How to play', body, { wide: true });
}

function renderMenu() {
  const s = S();
  const body = `<div class="menu-list">
    <div class="menu-row"><span>Map</span><span>${mapLabel(s.config)}</span></div>
    <div class="menu-row"><span>Points to win</span><span>${s.config.target}</span></div>
    <div class="menu-row"><span>Turn timer</span><span>${s.config.turnTime ? timerLabel(s.config.turnTime) : 'Off'}</span></div>
    <div class="menu-row"><span>Sound effects</span>
      <div class="seg small">${[['on', true], ['off', false]].map(([l, v]) => `<button class="${!!prefs.sound === v ? 'on' : ''}" data-action="sound" data-v="${l}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div></div>
    <div class="menu-row"><span>Duel mouse sensitivity</span>
      <div class="seg small"><button data-action="duel-sens" data-v="-1" aria-label="Lower">−</button><button class="on" disabled>${prefs.duelSens.toFixed(2)}</button><button data-action="duel-sens" data-v="1" aria-label="Higher">+</button></div></div>
    ${app.net ? `<div class="menu-row"><span>Room</span><span class="menu-room"><code>${esc(app.net.code)}</code>
      <button class="btn small" data-action="copy-link">${icon('link', { size: 14 })}Copy link</button></span></div>` : ''}
    ${isClient() ? '' : `<div class="menu-row"><span>Computer speed</span>
      <div class="seg small">${['slow', 'normal', 'fast'].map((v) => `<button class="${prefs.speed === v ? 'on' : ''}" data-action="speed" data-v="${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>`}
    <p class="muted small">${isClient()
      ? 'The host’s browser runs this game. If you lose connection, open the invite link again to return to your seat.'
      : isHost()
        ? 'You are hosting. Keep this tab open: closing it pauses the game for everyone. Reloading reopens the room.'
        : 'Your game is saved in this browser after every move, so you can close the tab and come back.'}</p>
  </div>`;
  return modalFrame('Menu', body, {
    foot: `${s.phase === 'over' ? '<button class="btn" data-action="results">Results</button>' : ''}
      ${isClient() ? '<button class="btn" data-action="leave">Leave game</button>' : `<button class="btn" data-action="confirm-new">${isHost() ? 'End game' : 'New game'}</button>`}
      <button class="btn primary" data-action="close-modal">Back to game</button>`,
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

// Every move goes through one table so the same code runs for local play,
// for the host, and for moves that arrive over the network.
function intArg(x, max) {
  const n = Number(x);
  if (!Number.isInteger(n) || n < 0 || n >= max) throw new G.RuleError('That move is not valid.');
  return n;
}
const vtx = (s, v) => intArg(v, s.board.vertices.length);
const edg = (s, e) => intArg(e, s.board.edges.length);
const hexArg = (s, h) => intArg(h, s.board.hexes.length);
const seatArg = (s, p) => intArg(p, s.players.length);
const resArg = (r) => { if (!RESOURCES.includes(r)) throw new G.RuleError('Choose a resource.'); return r; };
const handArg = (h) => Object.fromEntries(RESOURCES.map((r) => [r, Math.max(0, Math.floor(Number(h && h[r]) || 0))]));

const ACTIONS = {
  placeSetupSettlement: (s, p, v) => G.placeSetupSettlement(s, p, vtx(s, v)),
  placeSetupRoad: (s, p, e) => G.placeSetupRoad(s, p, edg(s, e)),
  placeSetupShip: (s, p, e) => G.placeSetupShip(s, p, edg(s, e)),
  buildShip: (s, p, e) => G.buildShip(s, p, edg(s, e)),
  moveShip: (s, p, a, b) => G.moveShip(s, p, edg(s, a), edg(s, b)),
  movePirate: (s, p, h) => G.movePirate(s, p, intArg(h, s.board.seas ? s.board.seas.length : 0)),
  chooseGold: (s, p, h) => G.chooseGold(s, p, handArg(h)),
  rollDice: (s, p, dice, trusted) => G.rollDice(s, p, trusted ? dice : null),
  discard: (s, p, h) => G.discard(s, p, handArg(h)),
  moveRobber: (s, p, h) => G.moveRobber(s, p, hexArg(s, h)),
  steal: (s, p, t) => G.steal(s, p, seatArg(s, t)),
  buildRoad: (s, p, e) => G.buildRoad(s, p, edg(s, e)),
  buildSettlement: (s, p, v) => G.buildSettlement(s, p, vtx(s, v)),
  buildCity: (s, p, v) => G.buildCity(s, p, vtx(s, v)),
  buyDevCard: (s, p) => G.buyDevCard(s, p),
  playKnight: (s, p) => G.playKnight(s, p),
  playRoadBuilding: (s, p) => G.playRoadBuilding(s, p),
  playYearOfPlenty: (s, p, a, b) => G.playYearOfPlenty(s, p, resArg(a), resArg(b)),
  playMonopoly: (s, p, r) => G.playMonopoly(s, p, resArg(r)),
  skipFreeRoads: (s, p) => G.skipFreeRoads(s, p),
  bankTrade: (s, p, a, b) => G.bankTrade(s, p, resArg(a), resArg(b)),
  proposeTrade: (s, p, give, get) => G.proposeTrade(s, p, handArg(give), handArg(get)),
  respondTrade: (s, p, yes) => G.respondTrade(s, p, !!yes),
  acceptTrade: (s, p, t) => G.acceptTrade(s, p, seatArg(s, t)),
  cancelTrade: (s, p) => G.cancelTrade(s, p),
  proposeDevSwap: (s, p, t) => G.proposeDevSwap(s, p, seatArg(s, t)),
  respondDevSwap: (s, p, yes) => G.respondDevSwap(s, p, !!yes),
  confirmDevSwap: (s, p) => G.confirmDevSwap(s, p),
  cancelDevSwap: (s, p) => G.cancelDevSwap(s, p),
  startDuel: (s, p, t) => G.startDuel(s, p, seatArg(s, t), { bot: duelNeedsBot(s, seatArg(s, t)) }),
  endTurn: (s, p) => G.endTurn(s, p),
};

/** Apply a move to the authoritative state. Throws RuleError when illegal. */
function applyAction(name, pid, args, trusted) {
  const fn = ACTIONS[name];
  if (!fn) throw new G.RuleError('Unknown move.');
  const s = S();
  if (name === 'rollDice') fn(s, pid, args[0], trusted);
  else fn(s, pid, ...args);
  if (name === 'proposeDevSwap' && s.players[s.devSwap.to].ai) {
    G.respondDevSwap(s, s.devSwap.to, AI.evaluateDevSwap(s, s.devSwap.to, pid));
  }
  if (name === 'proposeTrade') {
    // Computers answer offers straight away.
    for (const o of s.players) {
      if (o.ai && o.id !== pid) G.respondTrade(s, o.id, AI.evaluateOffer(s, o.id, s.offer.give, s.offer.get, pid));
    }
  }
}

/**
 * Make a move for `pid`. Locally and on the host it runs immediately; on a
 * client it is sent to the host, which answers with the new state.
 */
function dispatch(name, pid, ...args) {
  if (isClient()) {
    app.net.link.send({ t: 'action', name, args });
    return true;
  }
  try {
    applyAction(name, pid, args, true);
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
  if (app.mode && (controller() === null || !['main', 'specialBuild'].includes(s.step))) { app.mode = null; app.moveFrom = null; }
  if (app.modal && ['trade', 'dev', 'duel'].includes(app.modal.type) && (controller() === null || !['main', 'preroll'].includes(s.step) || s.duel)) {
    app.modal = null;
    app.trade = null;
  }
  if (app.modal && app.modal.type === 'steal' && s.step !== 'steal') app.modal = null;
  if (app.modal && app.modal.type === 'discard' && (s.step !== 'discard' || !s.discards[app.modal.pid])) app.modal = null;
  if (app.modal && app.modal.type === 'gold' && (s.step !== 'gold' || !s.goldPicks[app.modal.pid])) app.modal = null;
  if (app.mode === 'move-ship' && !G.movableShips(s, s.current).length && app.moveFrom == null) app.mode = null;
  if (!isClient()) syncTimer(s);
  syncDuel();
  notify();
  if (!isClient()) saveGame();
  renderGame();
  if (isHost()) broadcastState();
  if (!isClient()) schedule();
}

function notify() {
  const s = S();
  const v = viewerId();
  // The first player is drawn at random: say who it is when the game opens.
  if (!app.firstAnnounced && s.phase === 'setup' && s.setup.index === 0) {
    app.firstAnnounced = true;
    const f = s.players[s.current];
    toast(`${f.id === v ? '<b>You were</b>' : `<b>${esc(f.name)}</b> was`} drawn at random to go first.`);
  }
  if (s.lastSteal && s.lastSteal.seq > app.lastSeenSteal) {
    app.lastSeenSteal = s.lastSteal.seq;
    const { thief, victim, resource } = s.lastSteal;
    // Bystanders only see a redacted steal (resource is null): nothing to announce.
    const label = RESOURCE_INFO[resource] ? `<b>${RESOURCE_INFO[resource].label}</b>` : null;
    if (!label) { /* not involved */ }
    else if (v === thief) toast(`You stole 1 ${label} from ${esc(s.players[victim].name)}.`);
    else if (v === victim) toast(`${esc(s.players[thief].name)} stole 1 ${label} from you.`, 'warn');
  }
  if (s.lastDuel && s.lastDuel.seq > app.lastSeenDuel) {
    app.lastSeenDuel = s.lastDuel.seq;
    const r = s.lastDuel;
    const card = RESOURCE_INFO[r.resource] ? `1 <b>${RESOURCE_INFO[r.resource].label}</b>` : null;
    if (r.winner !== null && v === r.winner) toast(card ? `You won the duel and took ${card} from ${esc(s.players[r.loser].name)}.` : 'You won the duel.');
    else if (r.winner !== null && v === r.loser) toast(card ? `${esc(s.players[r.winner].name)} won the duel and took ${card} from you.` : `${esc(s.players[r.winner].name)} won the duel.`, 'warn');
  }
  if (s.lastDevSwap && s.lastDevSwap.seq > (app.lastSeenSwap || 0)) {
    app.lastSeenSwap = s.lastDevSwap.seq;
    const w = s.lastDevSwap;
    const label = (t) => (DEV_INFO[t] ? `<b>${DEV_INFO[t].label}</b>` : 'a card');
    if (v === w.from) toast(`Swap done: you received ${label(w.fromGot)} and gave ${label(w.toGot)}.`);
    else if (v === w.to) toast(`Swap done: you received ${label(w.toGot)} and gave ${label(w.fromGot)}.`);
  }
  // Newly bought development card.
  const me = v !== null && v !== undefined ? s.players[v] : null;
  if (me) {
    const n = me.dev.length;
    if (app.lastDevCount !== null && n === app.lastDevCount + 1) {
      const card = me.dev[n - 1];
      if (card.turn === s.turn && DEV_INFO[card.type]) toast(`You drew <b>${DEV_INFO[card.type].label}</b>.`);
    }
    app.lastDevCount = n;
  }
  // A bell and horn call when a turn passes to a player on this device
  // (you, online; any human sharing the screen, offline). Only on real
  // changes: not when a game is loaded or joined mid-turn.
  const turnCue = s.phase === 'over' ? null
    : s.phase === 'setup' ? `setup-${s.setup.index}`
      : s.step === 'specialBuild' ? `build-${s.turn}-${s.current}`
        : `turn-${s.turn}`;
  if (turnCue !== app.lastTurnCue) {
    const first = app.lastTurnCue === null;
    app.lastTurnCue = turnCue;
    if (!first && turnCue && isLocal(s.current)) playSound(s.step === 'specialBuild' ? 'build' : 'turn');
  }
  // Online: tell players when it becomes their turn.
  if (app.net && s.phase === 'play' && s.current === app.net.seat && s.step === 'preroll' && app.lastTurnNotified !== s.turn) {
    app.lastTurnNotified = s.turn;
    toast('<b>Your turn.</b> Roll the dice.');
    if (document.hidden) document.title = `● Your turn — ${GAME_TITLE}`;
  }
  if (app.net && s.phase === 'play' && s.current === app.net.seat && s.step === 'specialBuild' && app.lastTurnNotified !== `b${s.turn}`) {
    app.lastTurnNotified = `b${s.turn}`;
    toast('<b>Special building phase.</b> Build now, or press Done.');
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.title = `${GAME_TITLE} — settle, trade, build`;
});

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

// ---------------------------------------------------------------------------
// Placement animations and sounds

const FRESH_MS = 1200;

/**
 * Pieces placed in the last moment, as key -> ms since placement. The first
 * render of a game only records what is already on the board, so loading a
 * game or joining one does not replay every piece.
 */
function freshPieces(s) {
  const now = performance.now();
  const keys = [
    ...Object.keys(s.roads).map((e) => `r${e}`),
    ...Object.keys(s.ships || {}).map((e) => `s${e}`),
    ...Object.entries(s.buildings).map(([v, b]) => `b${v}${b.type}`),
  ];
  if (!app.pieces) {
    app.pieces = new Map(keys.map((k) => [k, -Infinity]));
    return null;
  }
  const fresh = new Map();
  const sounds = new Set();
  for (const k of keys) {
    if (!app.pieces.has(k)) {
      app.pieces.set(k, now);
      sounds.add(k[0] === 'r' || k[0] === 's' ? 'road' : k.endsWith('city') ? 'city' : 'settlement');
    }
    const age = now - app.pieces.get(k);
    if (age < FRESH_MS) fresh.set(k, age);
  }
  // Several pieces at once (a city replacing a settlement, two free roads
  // from a card) make one sound, the heaviest.
  for (const name of ['city', 'settlement', 'road']) {
    if (sounds.has(name)) { playSound(name); break; }
  }
  return fresh;
}

// ---------------------------------------------------------------------------
// Turn timer
//
// The host (or the only browser, offline) owns the clock: state.timer holds
// the turn it belongs to and when it runs out, in the host's time. Clients
// correct for their own clock with the host time sent alongside each state.

const TURN_TIMES = [0, 60, 90, 120];

function timerLabel(sec) {
  if (!sec) return 'Off';
  return sec % 60 ? `${sec}s` : `${sec / 60} min`;
}

function turnKey(s) {
  if (s.phase === 'setup') return `setup-${s.setup.index}`;
  if (s.step === 'specialBuild') return `turn-${s.turn}-build-${s.current}`;
  return `turn-${s.turn}`;
}

const SPECIAL_BUILD_SECONDS = 30;

function turnLimit(s) {
  const limit = s.config.turnTime;
  return s.step === 'specialBuild' ? Math.min(limit, SPECIAL_BUILD_SECONDS) : limit;
}

function syncTimer(s) {
  const limit = s.config.turnTime;
  if (!limit || s.phase === 'over') {
    s.timer = null;
    return;
  }
  const now = Date.now();
  const key = turnKey(s);
  if (!s.timer || s.timer.key !== key) {
    s.timer = { key, endsAt: now + turnLimit(s) * 1000, discard: false };
  }
  // A duel stops the clock: add its length to the turn.
  if (s.duel && s.timer.duel !== s.duel.id) {
    s.timer.duel = s.duel.id;
    s.timer.endsAt += G.DUEL_COUNTDOWN_MS + G.DUEL_FIGHT_MS + 3000;
  }
  // Discarding after a seven is other players' move: give them time for it.
  if (s.phase === 'play' && s.step === 'discard' && !s.timer.discard) {
    s.timer.discard = true;
    s.timer.endsAt = Math.max(s.timer.endsAt, now + 20000);
  }
}

function timeLeft(s) {
  if (!s || !s.timer) return null;
  const now = Date.now() + (isClient() ? app.clockSkew : 0);
  return Math.max(0, s.timer.endsAt - now);
}

function timerMarkup() {
  const s = S();
  const ms = timeLeft(s);
  if (ms === null) return '';
  const sec = Math.ceil(ms / 1000);
  const frac = Math.min(1, ms / (turnLimit(s) * 1000));
  return `<span class="timer ${sec <= 10 ? 'low' : ''}" title="Time left this turn" style="--frac:${frac.toFixed(3)}">
    ${icon('clock', { size: 15 })}<b>${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</b></span>`;
}

// One tick a second keeps the countdown moving without re-rendering the
// board, and on the host ends turns that run out.
function clockTick() {
  const s = S();
  if (app.screen !== 'game' || !s || !s.timer) return;
  const el = root.querySelector('.timer');
  if (el) el.outerHTML = timerMarkup();
  const ms = timeLeft(s);
  const sec = Math.ceil(ms / 1000);
  const mine = G.pendingActors(s).includes(viewerId());
  if (mine && sec > 0 && sec <= 5 && app.lastTick !== `${s.timer.key}:${sec}`) {
    app.lastTick = `${s.timer.key}:${sec}`;
    playSound('tick');
  }
  // Computers never run out of time; only a person who still owes a move does.
  if (ms <= 0 && !isClient() && G.pendingActors(s).some((id) => !s.players[id].ai)) timeUp();
}

/** Make the moves a player who ran out of time still owes, then end the turn. */
function timeUp() {
  const s = S();
  if (app.rolling || !s.timer) return;
  const key = s.timer.key;
  const late = new Set();
  for (let guard = 0; guard < 40 && s.phase !== 'over'; guard++) {
    const pid = G.pendingActors(s).find((id) => !s.players[id].ai);
    if (pid === undefined) break;
    if (!late.has(pid)) {
      late.add(pid);
      G.log(s, `${s.players[pid].name} ran out of time.`, pid, 'system');
    }
    try {
      if (s.phase === 'play' && ['main', 'specialBuild'].includes(s.step)) G.endTurn(s, pid);
      else if (s.phase === 'play' && s.step === 'preroll') G.rollDice(s, pid);
      else AI.act(s, pid); // setup placement, discard, bandit, steal, free roads
    } catch (e) {
      console.error(e);
      break;
    }
    if (turnKey(s) !== key) break;
  }
  if (late.size) {
    const v = viewerId();
    toast(late.has(v) ? '<b>Time’s up.</b> Your turn was finished for you.' : 'Time’s up.', late.has(v) ? 'warn' : '');
    app.mode = null;
    app.modal = app.modal && ['rules', 'menu'].includes(app.modal.type) ? app.modal : null;
    app.trade = null;
  }
  update();
}

function animateRoll(pid) {
  const s = S();
  if (isClient()) {
    // The host rolls; spin the dice until its answer arrives.
    const before = s.rollId || 0;
    app.rolling = [1, 1];
    dispatch('rollDice', pid);
    const started = performance.now();
    const spin = () => {
      if (!app.rolling) return;
      if ((S().rollId || 0) !== before || performance.now() - started > 5000) {
        app.rolling = null;
        update();
        return;
      }
      app.rolling = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
      const el = root.querySelector('.dice');
      if (el) el.innerHTML = dieFace(app.rolling[0]) + dieFace(app.rolling[1]);
      setTimeout(spin, 70);
    };
    renderGame();
    setTimeout(spin, 70);
    return;
  }
  const final = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
  app.rolling = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
  renderGame();
  const started = performance.now();
  const dur = prefs.speed === 'fast' ? 260 : 620;
  const tick = () => {
    if (performance.now() - started >= dur) {
      app.rolling = null;
      dispatch('rollDice', pid, final);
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
    const sea = t.closest('[data-sea]');
    if (sea) {
      dispatch('movePirate', ctrl, Number(sea.dataset.sea));
      afterAction();
      return;
    }
    if (v) {
      const id = Number(v.dataset.vertex);
      if (s.phase === 'setup') dispatch('placeSetupSettlement', ctrl, id);
      else if (app.mode === 'settlement') { if (dispatch('buildSettlement', ctrl, id)) app.mode = null; }
      else if (app.mode === 'city') { if (dispatch('buildCity', ctrl, id)) app.mode = null; }
      afterAction();
    } else if (e) {
      const id = Number(e.dataset.edge);
      if (s.phase === 'setup') {
        dispatch(pieceKind(s, ctrl, { fromVertex: s.setup.lastVertex }) === 'ship' ? 'placeSetupShip' : 'placeSetupRoad', ctrl, id);
      } else if (s.step === 'roadBuilding') dispatch(pieceKind(s, ctrl) === 'ship' ? 'buildShip' : 'buildRoad', ctrl, id);
      else if (app.mode === 'road') { if (dispatch('buildRoad', ctrl, id)) app.mode = null; }
      else if (app.mode === 'ship') { if (dispatch('buildShip', ctrl, id)) app.mode = null; }
      else if (app.mode === 'move-ship') {
        if (app.moveFrom === null || app.moveFrom === undefined) { app.moveFrom = id; renderGame(); return; }
        if (dispatch('moveShip', ctrl, app.moveFrom, id)) { app.mode = null; app.moveFrom = null; }
      }
      afterAction();
    } else if (h) {
      dispatch('moveRobber', ctrl, Number(h.dataset.hex));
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
      if (m && m.type === 'offer') { replyToOffer(false); break; }
      if (m && m.type === 'devswap') { replyToDevSwap(false); break; }
      if (m && m.type === 'trade' && s.devSwap && s.devSwap.from === ctrl) dispatch('cancelDevSwap', ctrl);
      if (m && m.type === 'trade' && s.offer && s.offer.from === ctrl) dispatch('cancelTrade', ctrl);
      closeModal();
      break;
    case 'offer-reply':
      replyToOffer(t.dataset.v === '1');
      break;
    case 'takeover': {
      const pl = s.players[Number(t.dataset.pid)];
      if (isHost() && pl && !pl.ai) {
        pl.ai = true;
        pl.takenOver = true;
        G.log(s, `The computer plays for ${pl.name} until they return.`, pl.id, 'system');
        update();
      }
      break;
    }
    case 'copy-link':
      copyInvite();
      break;
    case 'leave':
      leaveRoom();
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
    case 'retry':
      reconnect(true);
      break;
    case 'new-game':
      if (isClient()) { leaveRoom(); break; }
      if (isHost()) closeRoom(true);
      clearTimeout(app.aiTimer);
      try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
      app.screen = 'setup';
      app.state = null;
      app.modal = null;
      app.config.seed = randomSeed();
      renderSetup();
      break;
    case 'sound':
      prefs.sound = t.dataset.v === 'on';
      setSoundEnabled(prefs.sound);
      savePrefs();
      if (prefs.sound) { unlockAudio(); playSound('settlement'); }
      renderGame();
      break;
    case 'duel-sens':
      prefs.duelSens = Math.round(Math.max(0.05, Math.min(5, prefs.duelSens + Number(t.dataset.v) * 0.05)) * 100) / 100;
      savePrefs();
      renderModalInPlace();
      break;
    case 'duel-pick':
      openModal({ type: 'duel' });
      break;
    case 'duel-go':
      app.modal = null;
      app.trade = null;
      dispatch('startDuel', ctrl, Number(t.dataset.pid));
      update();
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
      app.moveFrom = null;
      renderGame();
      break;
    case 'cancel-mode':
      app.mode = null;
      app.moveFrom = null;
      renderGame();
      break;
    case 'piece':
      app.piece = t.dataset.v;
      renderGame();
      break;
    case 'gold-inc':
    case 'gold-dec': {
      const r = t.dataset.r;
      const need = G.goldOwed(s, m.pid);
      if (a === 'gold-inc' && G.handTotal(m.pick) < need && m.pick[r] < s.bank[r]) m.pick[r]++;
      if (a === 'gold-dec' && m.pick[r] > 0) m.pick[r]--;
      renderModalInPlace();
      break;
    }
    case 'confirm-gold':
      if (dispatch('chooseGold', m.pid, m.pick)) app.modal = null;
      afterAction();
      break;
    case 'skip-roads':
      dispatch('skipFreeRoads', ctrl);
      afterAction();
      break;
    case 'buy-dev':
      dispatch('buyDevCard', ctrl);
      afterAction();
      break;
    case 'end-turn':
      if (dispatch('endTurn', ctrl)) {
        app.mode = null;
        const next = s.players[s.current];
        if (!next.ai && humans().length > 1) app.revealed = null;
      }
      afterAction();
      break;
    case 'dev': {
      const type = t.dataset.type;
      if (type === 'knight') { dispatch('playKnight', ctrl); afterAction(); break; }
      if (type === 'roadBuilding') { dispatch('playRoadBuilding', ctrl); afterAction(); break; }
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
      if (m.card === 'yearOfPlenty') ok = dispatch('playYearOfPlenty', ctrl, m.picks[0], m.picks[1]);
      if (m.card === 'monopoly') ok = dispatch('playMonopoly', ctrl, m.pick);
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
      if (dispatch('discard', m.pid, m.pick)) app.modal = null;
      afterAction();
      break;
    case 'steal':
      dispatch('steal', s.current, Number(t.dataset.pid));
      app.modal = null;
      afterAction();
      break;
    case 'trade':
      app.trade = { tab: 'bank', give: null, get: null, offer: G.emptyHand(), want: G.emptyHand() };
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
      if (dispatch('bankTrade', ctrl, give, get)) {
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
      renderModalInPlace();
      break;
    }
    case 'propose': {
      const tr = app.trade;
      dispatch('proposeTrade', ctrl, tr.offer, tr.want);
      update();
      break;
    }
    case 'swap-propose':
      dispatch('proposeDevSwap', ctrl, Number(t.dataset.pid));
      update();
      break;
    case 'swap-resp':
      dispatch('respondDevSwap', Number(t.dataset.pid), t.dataset.v === '1');
      update();
      break;
    case 'swap-reply':
      replyToDevSwap(t.dataset.v === '1');
      break;
    case 'swap-confirm':
      dispatch('confirmDevSwap', ctrl);
      update();
      break;
    case 'swap-cancel':
      dispatch('cancelDevSwap', ctrl);
      update();
      break;
    case 'resp':
      dispatch('respondTrade', Number(t.dataset.pid), t.dataset.v === '1');
      update();
      break;
    case 'do-trade':
      if (dispatch('acceptTrade', ctrl, Number(t.dataset.pid))) {
        app.trade.offer = G.emptyHand();
        app.trade.want = G.emptyHand();
      }
      update();
      break;
    default:
      break;
  }
}

function replyToDevSwap(yes) {
  const s = S();
  if (!s.devSwap) return;
  app.devSwapDismissed = s.devSwap.id;
  dispatch('respondDevSwap', app.net ? app.net.seat : viewerId(), yes);
  app.modal = null;
  update();
}

function replyToOffer(yes) {
  const s = S();
  if (!s.offer) return;
  app.offerDismissed = s.offer.id;
  dispatch('respondTrade', app.net ? app.net.seat : viewerId(), yes);
  app.modal = null;
  update();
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
// Duels
//
// The rules engine only records that a duel started and who won. The fight
// itself runs in js/duel.js on each screen. The host (or this browser, in a
// local game) keeps score: duelists' browsers report their shots, the host
// takes hit points off and relays positions and shots to everyone watching.
// A computer, or a player who is away, is played by the challenger's browser.

const DUEL_HP = 3;

/** Does the duel's target need a computer opponent instead of a person? */
function duelNeedsBot(s, target) {
  const p = s.players[target];
  if (p.ai || !app.net) return true; // offline, only the challenger is at the screen
  return !(s.presence && s.presence[target]);
}

/** Seats this browser plays in the current duel: [you, a bot you run]. */
function duelRoles(s) {
  const d = s.duel;
  const local = app.net ? app.net.seat : d.a;
  const me = local === d.a || local === d.b ? local : null;
  const bot = d.bot && local === d.a ? d.b : null;
  return { me, bot };
}

function syncDuel() {
  const s = S();
  const d = s && s.phase === 'play' ? s.duel : null;
  // Keeping score (host or local game).
  if (!isClient()) {
    if (d && (!app.duelRun || app.duelRun.id !== d.id)) {
      if (app.duelRun) clearTimeout(app.duelRun.timer);
      const left = d.startAt + G.DUEL_COUNTDOWN_MS + G.DUEL_FIGHT_MS + 400 - Date.now();
      app.duelRun = { id: d.id, hp: { [d.a]: DUEL_HP, [d.b]: DUEL_HP }, last: {} };
      app.duelRun.timer = setTimeout(() => finishDuel(d.id, null), Math.max(0, left));
    } else if (!d && app.duelRun) {
      clearTimeout(app.duelRun.timer);
      app.duelRun = null;
    }
  }
  // The scene on this screen.
  if (d && (!app.duelView || app.duelView.id !== d.id) && !(app.duelDone === d.id)) {
    if (app.duelView) app.duelView.close();
    const { me, bot } = duelRoles(s);
    const people = {};
    for (const seat of [d.a, d.b]) people[seat] = { name: s.players[seat].name, color: s.players[seat].colorHex };
    const skew = isClient() ? app.clockSkew : 0;
    const view = openDuel({
      id: d.id,
      seats: [d.a, d.b],
      people,
      me,
      bot,
      startAt: d.startAt - skew,
      countdownMs: G.DUEL_COUNTDOWN_MS,
      fightMs: G.DUEL_FIGHT_MS,
      sens: prefs.duelSens,
      onSens: (v) => { prefs.duelSens = v; savePrefs(); },
      sound: playSound,
      send: (msg) => duelSend(d.id, msg),
      onClose: () => { if (app.duelView === view) app.duelView = null; app.duelDone = d.id; },
    });
    app.duelView = view;
    if (app.duelRun && app.duelRun.id === d.id) view.hp(app.duelRun.hp);
  } else if (!d && app.duelView) {
    app.duelView.finish(duelResultText(s));
  }
  if (!d) app.duelDone = null;
}

function duelResultText(s) {
  const r = s.lastDuel;
  if (!r) return 'Duel over';
  const v = viewerId();
  const name = (id) => esc(s.players[id].name);
  if (r.winner === null) return 'Time! <small>It’s a draw.</small>';
  const card = r.resource && RESOURCE_INFO[r.resource] ? `1 ${RESOURCE_INFO[r.resource].label}` : null;
  if (r.winner === v) return `You win! <small>${card ? `You take ${card} from ${name(r.loser)}.` : `${name(r.loser)} has no cards to take.`}</small>`;
  if (r.loser === v) return `${name(r.winner)} wins <small>${card ? `and takes your ${card}.` : '— you had no cards to lose.'}</small>`;
  return `${name(r.winner)} wins <small>the duel against ${name(r.loser)}.</small>`;
}

/** The scene on this screen sends a position or a shot. */
function duelSend(id, msg) {
  if (isClient()) {
    app.net.link.send({ t: 'duel', id, ...msg });
    return;
  }
  duelIn(id, msg, null, true);
}

const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

/**
 * Host or local game: a position or shot from a duelist. `connId` is the
 * connection it came from (null for this browser); `seats` are the seats that
 * connection may speak for, or true for this browser.
 */
function duelIn(id, msg, connId, seats) {
  const s = S();
  const d = s && s.duel;
  const run = app.duelRun;
  if (!d || d.id !== id || !run || run.id !== id || !msg) return;
  const allowed = (seat) => seats === true || (Array.isArray(seats) && seats.includes(seat));
  // Positions and shots go to everyone but their sender; hit points to all.
  const relay = (out, toSelf, all = false) => {
    if (isHost()) for (const cid of app.net.conns.keys()) if (all || cid !== connId) app.net.room.send(cid, out);
    if (toSelf && app.duelView && app.duelView.id === id) toSelf(app.duelView);
  };
  if (msg.type === 'pos') {
    const seat = msg.seat;
    if (!allowed(seat) || (seat !== d.a && seat !== d.b) || !Array.isArray(msg.s) || msg.s.length !== 5 || !msg.s.every(Number.isFinite)) return;
    const st = msg.s.slice(0, 5);
    relay({ t: 'duelPos', id, seat, s: st }, connId === null ? null : (v) => v.remote(seat, st));
    return;
  }
  if (msg.type !== 'shot') return;
  const by = msg.by;
  if (!allowed(by) || (by !== d.a && by !== d.b) || !vec3(msg.o) || !vec3(msg.e)) return;
  const now = Date.now();
  const fightAt = d.startAt + G.DUEL_COUNTDOWN_MS;
  if (now < fightAt - 300 || now > fightAt + G.DUEL_FIGHT_MS + 500) return;
  if (now - (run.last[by] || 0) < FIRE_MS * 0.75) return; // the pistol is slow
  if (run.hp[by] <= 0) return;
  run.last[by] = now;
  relay({ t: 'duelShot', id, by, o: msg.o, e: msg.e }, connId === null ? null : (v) => v.shot(by, msg.o, msg.e));
  if (msg.part !== 'head' && msg.part !== 'body') return;
  const victim = by === d.a ? d.b : d.a;
  if (run.hp[victim] <= 0) return;
  run.hp[victim] = Math.max(0, run.hp[victim] - (msg.part === 'head' ? DUEL_HP : 1));
  const hp = { ...run.hp };
  relay({ t: 'duelHp', id, hp, by, part: msg.part }, (v) => v.hp(hp, msg.part, by), true);
  if (run.hp[victim] <= 0) setTimeout(() => finishDuel(id, by), 700);
}

function finishDuel(id, winner) {
  const s = S();
  if (!s || !s.duel || s.duel.id !== id) return;
  if (app.duelRun) clearTimeout(app.duelRun.timer);
  app.duelRun = null;
  G.resolveDuel(s, winner);
  update();
}

/** Client: duel traffic from the host. */
function clientDuel(msg) {
  const v = app.duelView;
  if (!v || v.id !== msg.id) return;
  if (msg.t === 'duelPos') v.remote(msg.seat, msg.s);
  else if (msg.t === 'duelShot') v.shot(msg.by, msg.o, msg.e);
  else if (msg.t === 'duelHp' && msg.hp && typeof msg.hp === 'object') v.hp(msg.hp, msg.part, msg.by);
}

// ---------------------------------------------------------------------------
// Online play
//
// The host's browser owns the real game state. Clients send moves as
// {t:'action'} messages; the host checks them with the same rules engine and
// sends every player a copy of the state with other players' cards hidden.

function refresh() {
  if (app.screen === 'game' && app.state) update();
  else renderSetup();
}

const cleanName = (n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Player';

function uniqueName(name) {
  const taken = new Set(app.config.players.map((p) => p.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let k = 2; ; k++) if (!taken.has(`${name} ${k}`.toLowerCase())) return `${name} ${k}`;
}

function lobbyView(you) {
  const c = app.config;
  return {
    players: c.players.map((p) => ({
      name: p.name, color: p.color, ai: !!p.ai, host: !!p.host, connected: p.remote ? !!p.connected : true,
    })),
    shape: c.shape, layout: c.layout, seed: c.seed, size: c.size || 'standard', lakes: !!c.lakes, seas: !!c.seas, target: c.target, turnTime: c.turnTime || 0, you,
  };
}

function hostRoom() {
  const name = cleanName(prefs.name || 'Host');
  prefs.name = name;
  savePrefs();
  const c = app.config;
  const color = (c.players[0] && c.players[0].color) || 'vermilion';
  c.players = [{ name, color, ai: false, host: true }];
  openHostRoom(newRoomCode());
  renderSetup();
}

function openHostRoom(code) {
  const net = { role: 'host', code, status: 'connecting', error: '', seat: 0, conns: new Map(), sentBoard: new Set() };
  app.net = net;
  net.room = new HostRoom(code, {
    onReady: () => { if (app.net !== net) return; net.status = 'open'; net.error = ''; refresh(); },
    onJoin: () => {},
    onMessage: (id, msg) => { if (app.net === net) hostMessage(id, msg); },
    onLeave: (id) => { if (app.net === net) hostLeave(id); },
    onError: (err) => {
      if (app.net !== net) return;
      net.status = 'error';
      net.error = describeError(err);
      if (app.screen === 'game') toast(esc(net.error), 'error');
      refresh();
    },
  });
}

function hostMessage(connId, msg) {
  const net = app.net;
  if (msg.t === 'hello') { hostHello(connId, msg); return; }
  const cid = net.conns.get(connId);
  if (!cid || (msg.t !== 'action' && msg.t !== 'duel')) return;
  const s = S();
  if (!s || app.screen !== 'game') return;
  const seat = s.players.findIndex((p) => p.clientId === cid);
  if (msg.t === 'duel') {
    if (seat < 0 || !s.duel) return;
    const seats = [seat];
    if (s.duel.bot && s.duel.a === seat) seats.push(s.duel.b);
    duelIn(msg.id, msg, connId, seats);
    return;
  }
  if (seat < 0 || s.players[seat].ai) return;
  if (typeof msg.name !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, msg.name) || !Array.isArray(msg.args)) return;
  try {
    applyAction(msg.name, seat, msg.args.slice(0, 3), false);
  } catch (e) {
    if (e instanceof G.RuleError) net.room.send(connId, { t: 'error', message: e.message });
    else console.error(e);
    return;
  }
  update();
}

function hostHello(connId, msg) {
  const net = app.net;
  const cid = String(msg.clientId || '').slice(0, 64);
  if (!cid) return;
  const name = cleanName(msg.name);
  // A player reconnecting replaces their old connection.
  for (const [id, c] of [...net.conns]) {
    if (c === cid && id !== connId) { net.conns.delete(id); net.room.drop(id); }
  }
  const s = S();
  if (app.screen === 'game' && s) {
    let seat = s.players.findIndex((p) => p.clientId === cid);
    if (seat < 0) {
      // Same name, empty seat: someone back on a new device.
      seat = s.players.findIndex((p) => p.clientId && !(s.presence && s.presence[p.id]) && p.name.toLowerCase() === name.toLowerCase());
    }
    if (seat < 0) {
      net.room.send(connId, { t: 'reject', reason: 'That game has already started.' });
      net.room.drop(connId);
      return;
    }
    const p = s.players[seat];
    p.clientId = cid;
    net.conns.set(connId, cid);
    net.sentBoard.delete(connId);
    s.presence = s.presence || {};
    s.presence[seat] = true;
    if (p.takenOver) {
      p.ai = false;
      p.takenOver = false;
      G.log(s, `${p.name} is back and takes over from the computer.`, seat, 'system');
    }
    toast(`${esc(p.name)} is connected.`);
    update();
    return;
  }
  const c = app.config;
  let idx = c.players.findIndex((p) => p.clientId === cid);
  if (idx < 0) {
    if (c.players.length >= maxPlayers(c)) {
      net.room.send(connId, { t: 'reject', reason: 'That room is full.' });
      net.room.drop(connId);
      return;
    }
    const used = new Set(c.players.map((p) => p.color));
    const color = PLAYER_COLORS.find((x) => !used.has(x.id)).id;
    c.players.push({ name: uniqueName(name), color, ai: false, remote: true, clientId: cid, connected: true });
    idx = c.players.length - 1;
    toast(`${esc(name)} joined the room.`);
  } else {
    c.players[idx].connected = true;
  }
  net.conns.set(connId, cid);
  broadcastLobby();
  renderSetup();
}

function hostLeave(connId) {
  const net = app.net;
  const cid = net.conns.get(connId);
  net.conns.delete(connId);
  net.sentBoard.delete(connId);
  if (!cid || [...net.conns.values()].includes(cid)) return;
  const s = S();
  if (app.screen === 'game' && s) {
    const seat = s.players.findIndex((p) => p.clientId === cid);
    if (seat < 0) return;
    s.presence[seat] = false;
    toast(`${esc(s.players[seat].name)} lost connection.`, 'warn');
    update();
    return;
  }
  const idx = app.config.players.findIndex((p) => p.clientId === cid);
  if (idx >= 0) {
    toast(`${esc(app.config.players[idx].name)} left the room.`);
    app.config.players.splice(idx, 1);
    broadcastLobby();
    renderSetup();
  }
}

function kickClient(cid, reason) {
  const net = app.net;
  for (const [id, c] of [...net.conns]) {
    if (c !== cid) continue;
    net.room.send(id, { t: 'reject', reason });
    net.conns.delete(id);
    net.room.drop(id);
  }
}

function broadcastLobby() {
  if (!isHost()) return;
  const net = app.net;
  for (const [connId, cid] of net.conns) {
    const idx = app.config.players.findIndex((p) => p.clientId === cid);
    if (idx >= 0) net.room.send(connId, { t: 'lobby', lobby: lobbyView(idx) });
  }
}

function broadcastState() {
  const s = S();
  const net = app.net;
  for (const [connId, cid] of net.conns) {
    const seat = s.players.findIndex((p) => p.clientId === cid);
    if (seat < 0) continue;
    const copy = G.redactFor(s, seat);
    copy.log = copy.log.slice(-80); // the log panel shows the last 80 entries
    // The board never changes during a game; send it once per connection.
    if (net.sentBoard.has(connId)) delete copy.board;
    else net.sentBoard.add(connId);
    net.room.send(connId, { t: 'state', seat, state: copy, now: Date.now() });
  }
}

function closeRoom(silent = false) {
  const net = app.net;
  if (!net || net.role !== 'host') return;
  for (const id of net.conns.keys()) net.room.send(id, { t: 'closed' });
  setTimeout(() => net.room.close(), 300);
  app.net = null;
  app.config.players = app.config.players.filter((p) => !p.remote).map((p) => ({ name: p.name, color: p.color, ai: !!p.ai }));
  while (app.config.players.length < 2) {
    const used = new Set(app.config.players.map((p) => p.color));
    app.config.players.push({ name: DEFAULT_NAMES[app.config.players.length], color: PLAYER_COLORS.find((x) => !used.has(x.id)).id, ai: true });
  }
  if (!silent) renderSetup();
}

function copyInvite() {
  const link = inviteLink(app.net.code);
  const done = () => toast('Invite link copied. Send it to your friends.');
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(link).then(done, () => toast(`Invite link: ${esc(link)}`));
  } else {
    toast(`Invite link: ${esc(link)}`);
  }
}

// --- Client side ---

function joinRoom(codeRaw) {
  const code = normaliseCode(codeRaw);
  const name = cleanName(prefs.name);
  if (code.length < 4) { app.joinError = 'Enter the room code your host shared.'; renderSetup(); return; }
  if (!String(prefs.name || '').trim()) { app.joinError = 'Enter your name.'; renderSetup(); return; }
  prefs.name = name;
  savePrefs();
  app.joinError = '';
  app.net = { role: 'client', code, status: 'connecting', seat: null, lobby: null, attempts: 0, gaveUp: false, board: null };
  connectClient();
  renderSetup();
}

function connectClient() {
  const net = app.net;
  if (net.link) net.link.close();
  const link = new ClientLink(net.code, {
    onOpen: () => {
      if (app.net !== net || net.link !== link) return;
      net.attempts = 0;
      net.gaveUp = false;
      link.send({ t: 'hello', clientId: getClientId(), name: prefs.name });
    },
    onMessage: (msg) => { if (app.net === net && net.link === link) clientMessage(msg); },
    onClose: () => { if (app.net === net && net.link === link) clientLost(); },
    onError: (err) => { if (app.net === net && net.link === link) clientError(err); },
  });
  net.link = link;
}

function clientMessage(msg) {
  const net = app.net;
  switch (msg.t) {
    case 'lobby':
      net.lobby = msg.lobby;
      net.status = 'open';
      if (app.screen !== 'game') renderSetup();
      break;
    case 'state': {
      const state = msg.state;
      if (typeof msg.now === 'number') app.clockSkew = msg.now - Date.now();
      if (!state.board) state.board = net.board;
      else net.board = state.board;
      if (!state.board) return;
      const first = app.screen !== 'game' || !app.state;
      app.state = state;
      net.seat = msg.seat;
      net.status = 'open';
      if (first) {
        app.screen = 'game';
        app.modal = null;
        app.mode = null;
        app.lastDevCount = null;
        app.lastSeenSteal = state.lastSteal ? state.lastSteal.seq : 0;
        app.lastSeenDuel = state.lastDuel ? state.lastDuel.seq : 0;
        app.lastSeenSwap = state.lastDevSwap ? state.lastDevSwap.seq : 0;
        app.lastRollId = state.rollId || 0;
        app.resultsDismissed = false;
        app.pieces = null;
        app.firstAnnounced = false;
        app.lastTurnCue = null;
      }
      if (app.rolling) app.rolling = null;
      update();
      break;
    }
    case 'duelPos':
    case 'duelShot':
    case 'duelHp':
      clientDuel(msg);
      break;
    case 'error':
      app.rolling = null;
      toast(esc(msg.message || 'That move is not allowed.'), 'error');
      refresh();
      break;
    case 'reject':
    case 'closed':
      endClient(msg.t === 'closed' ? 'The host closed the room.' : (msg.reason || 'Could not join the room.'));
      break;
    default:
      break;
  }
}

function clientLost() {
  const net = app.net;
  if (app.screen !== 'game') {
    endClient(net.lobby ? 'Lost connection to the host.' : 'Could not connect to that room.');
    return;
  }
  net.status = 'lost';
  app.rolling = null;
  scheduleReconnect();
  renderGame();
}

function clientError(err) {
  const net = app.net;
  if (app.screen !== 'game') { endClient(describeError(err)); return; }
  net.status = 'lost';
  scheduleReconnect();
  renderGame();
}

function scheduleReconnect() {
  const net = app.net;
  clearTimeout(net.retryTimer);
  if (net.attempts >= 12) { net.gaveUp = true; return; }
  net.attempts++;
  net.retryTimer = setTimeout(() => { if (app.net === net && net.status === 'lost') connectClient(); }, 2500);
}

function reconnect() {
  const net = app.net;
  if (!net || net.role !== 'client') return;
  net.attempts = 0;
  net.gaveUp = false;
  connectClient();
  renderGame();
}

function endClient(message) {
  const net = app.net;
  if (net) {
    clearTimeout(net.retryTimer);
    if (net.link) net.link.close();
  }
  app.net = null;
  app.state = null;
  app.screen = 'setup';
  app.setupMode = 'online';
  app.modal = null;
  app.joinError = message || '';
  renderSetup();
}

function leaveRoom() {
  if (isHost()) { closeRoom(); return; }
  endClient('');
  if (new URLSearchParams(window.location.search).has('join')) {
    window.history.replaceState(null, '', window.location.pathname);
  }
}

// ---------------------------------------------------------------------------
// Events

root.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-action], [data-vertex], [data-edge], [data-hex], [data-sea]');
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
  if (t.classList.contains('net-name')) {
    prefs.name = t.value;
    savePrefs();
    root.querySelectorAll('.net-name').forEach((other) => { if (other !== t) other.value = t.value; });
  }
  if (t.classList.contains('join-code')) app.joinCode = t.value;
});

root.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || app.screen !== 'setup') return;
  const card = ev.target.closest('.online-card');
  if (card) card.querySelector('button.primary')?.click();
});

root.addEventListener('change', (ev) => {
  if (app.screen !== 'setup') return;
  const t = ev.target;
  if (t.classList.contains('seed')) {
    app.config.seed = t.value.trim().toUpperCase() || randomSeed();
    broadcastLobby();
    renderSetup();
  }
  if (t.classList.contains('pname')) broadcastLobby();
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
  // No shortcut for rolling: R sits next to the browser's reload shortcut.
  if (ev.key === 'e' && ['main', 'specialBuild'].includes(s.step)) root.querySelector('[data-action="end-turn"]')?.click();
});

// Invite links look like ?join=CODE.
const joinParam = normaliseCode(new URLSearchParams(window.location.search).get('join'));
if (joinParam) {
  app.setupMode = 'online';
  app.joinCode = joinParam;
}
initBoardView();
setSoundEnabled(prefs.sound);
// Audio can only start after the player interacts with the page.
document.addEventListener('pointerdown', unlockAudio, { capture: true });
document.addEventListener('keydown', unlockAudio, { capture: true });
app.clock = setInterval(clockTick, 500);
renderSetup();
