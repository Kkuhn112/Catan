// Zoom and pan for the game board.
//
// The board is one SVG. Zooming changes its viewBox rather than scaling the
// element, so pieces stay sharp and clicks still land on the right targets.
// The view lives here, outside the game state: it is local to this screen and
// survives the frequent re-renders of the game view.
//
//   wheel / trackpad pinch   zoom around the pointer
//   hold the wheel and drag  pan (left-drag also pans once zoomed in)
//   two fingers              pinch to zoom and pan on touch screens
//   + / - / 0                zoom in, zoom out, fit the whole board

const MIN_K = 1;
const MAX_K = 4;
const DRAG_START_PX = 6;

const view = { base: null, k: 1, cx: 0, cy: 0 };
let pan = null; // { id, x, y, started, button }
const touches = new Map(); // pointerId -> { x, y }
let pinch = null; // { dist, k }
let swallowClick = false;
let onChange = () => {};

const svgEl = () => document.querySelector('.board-holder .board-svg');
const holderEl = () => document.querySelector('.board-holder');

function readBase(svg) {
  if (!svg.dataset.base) svg.dataset.base = svg.getAttribute('viewBox');
  const [x, y, w, h] = svg.dataset.base.split(/\s+/).map(Number);
  return { x, y, w, h, key: svg.dataset.base };
}

function clamp() {
  const b = view.base;
  if (!b) return;
  view.k = Math.min(MAX_K, Math.max(MIN_K, view.k));
  const hw = b.w / (2 * view.k), hh = b.h / (2 * view.k);
  view.cx = Math.min(b.x + b.w - hw, Math.max(b.x + hw, view.cx));
  view.cy = Math.min(b.y + b.h - hh, Math.max(b.y + hh, view.cy));
}

function fit() {
  const b = view.base;
  view.k = 1;
  view.cx = b.x + b.w / 2;
  view.cy = b.y + b.h / 2;
}

/** Apply the current view to the board just rendered. Call after every render. */
export function applyBoardView() {
  const svg = svgEl();
  if (!svg) return;
  const base = readBase(svg);
  // A different board (new game, different map): start from the whole board.
  if (!view.base || view.base.key !== base.key) { view.base = base; fit(); }
  clamp();
  const w = view.base.w / view.k, h = view.base.h / view.k;
  svg.setAttribute('viewBox', `${view.cx - w / 2} ${view.cy - h / 2} ${w} ${h}`);
  const holder = holderEl();
  if (holder) {
    holder.classList.toggle('zoomed', view.k > 1.001);
    holder.classList.toggle('panning', !!(pan && pan.started));
  }
  const label = document.querySelector('.board-zoom .zoom-level');
  if (label) label.textContent = `${Math.round(view.k * 100)}%`;
  const out = document.querySelector('.board-zoom [data-zoom="out"]');
  if (out) out.disabled = view.k <= MIN_K + 0.001;
  const inn = document.querySelector('.board-zoom [data-zoom="in"]');
  if (inn) inn.disabled = view.k >= MAX_K - 0.001;
  const fitBtn = document.querySelector('.board-zoom [data-zoom="fit"]');
  if (fitBtn) fitBtn.disabled = view.k <= MIN_K + 0.001;
}

/** Screen point to board coordinates. */
function toBoard(svg, clientX, clientY) {
  const m = svg.getScreenCTM();
  if (!m) return null;
  const p = svg.createSVGPoint();
  p.x = clientX; p.y = clientY;
  return p.matrixTransform(m.inverse());
}

/** Zoom to `k`, keeping the board point under (clientX, clientY) where it is. */
function zoomAt(k, clientX, clientY) {
  const svg = svgEl();
  if (!svg || !view.base) return;
  const nk = Math.min(MAX_K, Math.max(MIN_K, k));
  if (Math.abs(nk - view.k) < 1e-4) return;
  const p = clientX === undefined ? { x: view.cx, y: view.cy } : toBoard(svg, clientX, clientY);
  if (!p) return;
  const r = view.k / nk;
  view.cx = p.x - (p.x - view.cx) * r;
  view.cy = p.y - (p.y - view.cy) * r;
  view.k = nk;
  applyBoardView();
  onChange();
}

/** Move the view by a screen distance in pixels. */
function panBy(dx, dy) {
  const svg = svgEl();
  if (!svg) return;
  const m = svg.getScreenCTM();
  if (!m || !m.a) return;
  view.cx -= dx / m.a;
  view.cy -= dy / m.d;
  applyBoardView();
}

export function zoomBy(factor) {
  const holder = holderEl();
  if (!holder) return;
  const r = holder.getBoundingClientRect();
  zoomAt(view.k * factor, r.left + r.width / 2, r.top + r.height / 2);
}

export function resetBoardView() {
  if (!view.base) return;
  fit();
  applyBoardView();
  onChange();
}

const inBoard = (t) => t instanceof Element && !!t.closest('.board-holder');

function wheelDelta(ev) {
  const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
  return ev.deltaY * unit;
}

/** Attach the listeners once. `changed` runs after a zoom (e.g. to save nothing, or log). */
export function initBoardView({ changed } = {}) {
  if (changed) onChange = changed;

  window.addEventListener('wheel', (ev) => {
    if (!inBoard(ev.target) || document.querySelector('.modal-root, .cover')) return;
    ev.preventDefault();
    // Trackpad pinches arrive as ctrl+wheel with small deltas: make them count more.
    const d = wheelDelta(ev) * (ev.ctrlKey ? 2.2 : 1);
    zoomAt(view.k * Math.exp(-d * 0.0016), ev.clientX, ev.clientY);
  }, { passive: false });

  window.addEventListener('pointerdown', (ev) => {
    if (!inBoard(ev.target) || ev.target.closest('.board-zoom, .prompt')) return;
    if (ev.pointerType === 'touch') {
      touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: view.k, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        pan = null;
        return;
      }
    }
    if (ev.button === 1) {
      // Middle button: pan straight away, and keep the browser's autoscroll off.
      ev.preventDefault();
      pan = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, started: true, button: 1 };
      applyBoardView();
    } else if (ev.button === 0 && view.k > 1.001) {
      // Left button or one finger: pan only once it moves, so taps still place pieces.
      pan = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, started: false, button: 0 };
    }
  });

  window.addEventListener('pointermove', (ev) => {
    if (touches.has(ev.pointerId)) touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      panBy(mx - pinch.mx, my - pinch.my);
      pinch.mx = mx; pinch.my = my;
      if (pinch.dist > 0) zoomAt(pinch.k * (dist / pinch.dist), mx, my);
      swallowClick = true;
      return;
    }
    if (!pan || pan.id !== ev.pointerId) return;
    const dx = ev.clientX - pan.x, dy = ev.clientY - pan.y;
    if (!pan.started) {
      if (Math.hypot(dx, dy) < DRAG_START_PX) return;
      pan.started = true;
    }
    pan.x = ev.clientX; pan.y = ev.clientY;
    panBy(dx, dy);
  });

  const end = (ev) => {
    touches.delete(ev.pointerId);
    if (touches.size < 2) pinch = null;
    if (pan && pan.id === ev.pointerId) {
      if (pan.started && pan.button === 0) swallowClick = true;
      pan = null;
      applyBoardView();
    }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);

  // A drag that panned the board must not also place a piece where it ended.
  window.addEventListener('click', (ev) => {
    if (!swallowClick) return;
    swallowClick = false;
    if (inBoard(ev.target)) { ev.stopPropagation(); ev.preventDefault(); }
  }, true);
  // Middle clicks would paste (Linux) or open links in some browsers.
  window.addEventListener('auxclick', (ev) => { if (ev.button === 1 && inBoard(ev.target)) ev.preventDefault(); });
  window.addEventListener('mousedown', (ev) => { if (ev.button === 1 && inBoard(ev.target)) ev.preventDefault(); });

  // Zoom buttons.
  window.addEventListener('click', (ev) => {
    const b = ev.target instanceof Element && ev.target.closest('[data-zoom]');
    if (!b || b.disabled) return;
    ev.stopPropagation();
    if (b.dataset.zoom === 'in') zoomBy(1.4);
    else if (b.dataset.zoom === 'out') zoomBy(1 / 1.4);
    else resetBoardView();
  }, true);

  // Keyboard: + and - zoom, 0 fits the board.
  document.addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.target instanceof Element && ev.target.matches('input, textarea, select')) return;
    if (!svgEl() || document.querySelector('.modal-root, .cover')) return;
    if (ev.key === '+' || ev.key === '=') { zoomBy(1.4); ev.preventDefault(); }
    else if (ev.key === '-' || ev.key === '_') { zoomBy(1 / 1.4); ev.preventDefault(); }
    else if (ev.key === '0') { resetBoardView(); ev.preventDefault(); }
  });
}

export function zoomControls() {
  return `<div class="board-zoom" title="Scroll to zoom · hold the scroll wheel and drag to move the map">
    <button type="button" data-zoom="out" aria-label="Zoom out">−</button>
    <span class="zoom-level">100%</span>
    <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
    <button type="button" data-zoom="fit" class="zoom-fit" aria-label="Show the whole board">Fit</button>
  </div>`;
}
