// Hand-drawn resource glyphs (24x24 viewBox, stroke = currentColor).

const PATHS = {
  lumber: `
    <path d="M12 2.5 6.2 10h3.1l-4.1 5.6h3.6L4.6 21h14.8l-4.2-5.4h3.6L14.7 10h3.1z" fill="currentColor" fill-opacity=".18"/>
    <path d="M12 2.5 6.2 10h3.1l-4.1 5.6h3.6L4.6 21h14.8l-4.2-5.4h3.6L14.7 10h3.1zM12 21v1.5"/>`,
  brick: `
    <rect x="2.5" y="5" width="19" height="14" rx="1.2" fill="currentColor" fill-opacity=".18"/>
    <path d="M2.5 9.7h19M2.5 14.3h19M8 5v4.7M16 5v4.7M12 9.7v4.6M5.5 14.3V19M18.5 14.3V19M10 14.3V19"/>
    <rect x="2.5" y="5" width="19" height="14" rx="1.2"/>`,
  wool: `
    <path d="M7 16.5c-2.5 0-4-1.8-4-3.8 0-1.8 1.3-3.1 2.9-3.4.3-2 2-3.3 3.9-3.3 1.1 0 2.1.4 2.8 1.2.7-.6 1.6-1 2.6-1 2 0 3.6 1.4 3.9 3.3 1.5.4 2.4 1.7 2.4 3.2 0 2-1.6 3.8-4 3.8z" fill="currentColor" fill-opacity=".18"/>
    <path d="M7 16.5c-2.5 0-4-1.8-4-3.8 0-1.8 1.3-3.1 2.9-3.4.3-2 2-3.3 3.9-3.3 1.1 0 2.1.4 2.8 1.2.7-.6 1.6-1 2.6-1 2 0 3.6 1.4 3.9 3.3 1.5.4 2.4 1.7 2.4 3.2 0 2-1.6 3.8-4 3.8zM8 16.5V20M16 16.5V20"/>`,
  grain: `
    <path d="M12 22V6.5"/>
    <path d="M12 7.5c-1.8-.4-3-1.9-3-3.9 1.8.3 3 1.8 3 3.9zM12 7.5c1.8-.4 3-1.9 3-3.9-1.8.3-3 1.8-3 3.9zM12 12c-2-.4-3.4-2-3.4-4.2 2 .4 3.4 2 3.4 4.2zM12 12c2-.4 3.4-2 3.4-4.2-2 .4-3.4 2-3.4 4.2zM12 16.5c-2-.4-3.4-2-3.4-4.2 2 .4 3.4 2 3.4 4.2zM12 16.5c2-.4 3.4-2 3.4-4.2-2 .4-3.4 2-3.4 4.2z" fill="currentColor" fill-opacity=".25"/>`,
  ore: `
    <path d="m3 15.5 4.5-8 5-3 6 4 2.5 7-6 4.5h-8z" fill="currentColor" fill-opacity=".18"/>
    <path d="m3 15.5 4.5-8 5-3 6 4 2.5 7-6 4.5h-8zM7.5 7.5l3.5 5 7.5-4M11 12.5l-1.5 7.5M11 12.5l4 7.5M3 15.5l8-3 10 2.5"/>`,
  any: `
    <circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity=".12"/>
    <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6 6 18" stroke-opacity=".5"/>
    <circle cx="12" cy="12" r="8.5"/>`,
  card: `
    <rect x="5" y="3" width="14" height="18" rx="2" fill="currentColor" fill-opacity=".14"/>
    <rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>`,
  dev: `
    <rect x="5" y="3" width="14" height="18" rx="2" fill="currentColor" fill-opacity=".14"/>
    <rect x="5" y="3" width="14" height="18" rx="2"/><path d="m12 7 1.4 2.9 3.1.4-2.3 2.2.6 3.1-2.8-1.5-2.8 1.5.6-3.1-2.3-2.2 3.1-.4z"/>`,
  knight: `
    <path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6z" fill="currentColor" fill-opacity=".16"/>
    <path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6zM12 7.5v9M8.5 11h7"/>`,
  ship: `<path d="M3 15h18l-3 4H6z"/><path d="M12 3v12M12 4l6 9h-6M12 6l-5 7h5"/>`,
  island: `<path d="M5 16c1.5-4 4-6.5 7-6.5s5.5 2.5 7 6.5z" fill="currentColor" fill-opacity=".18"/><path d="M5 16c1.5-4 4-6.5 7-6.5s5.5 2.5 7 6.5M12 9.5V4l4 2-4 2M3 19.5c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0"/>`,
  road: `<path d="M4 18 20 6" stroke-width="4"/>`,
  trophy: `
    <path d="M7 4h10v5a5 5 0 0 1-10 0z" fill="currentColor" fill-opacity=".16"/>
    <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4.5a3 3 0 0 0 3 4M17 6h2.5a3 3 0 0 1-3 4M12 14v4M8.5 20.5h7"/>`,
  settlement: `<path d="M5 20V11l7-6.5 7 6.5v9z" fill="currentColor" fill-opacity=".18"/><path d="M5 20V11l7-6.5 7 6.5v9zM10 20v-5h4v5"/>`,
  city: `<path d="M3 20V11h7V7l4.5-4L19 7v13z" fill="currentColor" fill-opacity=".18"/><path d="M3 20V11h7V7l4.5-4L19 7v13zM10 20v-9M13 11h3M13 15h3"/>`,
  duel: `<circle cx="12" cy="12" r="7.5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>`,
  trade: `<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>`,
  dice: `<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>`,
  bandit: `<path d="M12 3.5a3.2 3.2 0 0 1 3.2 3.2c0 1.2-.6 2.2-1.5 2.8 2.3.9 3.8 3.4 3.8 6.4V20h-11v-4.1c0-3 1.5-5.5 3.8-6.4-.9-.6-1.5-1.6-1.5-2.8A3.2 3.2 0 0 1 12 3.5z" fill="currentColor" fill-opacity=".2"/><path d="M12 3.5a3.2 3.2 0 0 1 3.2 3.2c0 1.2-.6 2.2-1.5 2.8 2.3.9 3.8 3.4 3.8 6.4V20h-11v-4.1c0-3 1.5-5.5 3.8-6.4-.9-.6-1.5-1.6-1.5-2.8A3.2 3.2 0 0 1 12 3.5z"/>`,
  end: `<path d="M5 12h12M13 7l5 5-5 5"/>`,
  globe: `<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z"/>`,
  link: `<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>`,
  close: `<path d="M6 6l12 12M18 6 6 18"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  minus: `<path d="M5 12h14"/>`,
  menu: `<path d="M4 7h16M4 12h16M4 17h16"/>`,
  book: `<path d="M4 5.5C6.5 4 9.5 4 12 5.5v14C9.5 18 6.5 18 4 19.5zM20 5.5C17.5 4 14.5 4 12 5.5v14c2.5-1.5 5.5-1.5 8 0z"/>`,
  refresh: `<path d="M19 8a7.5 7.5 0 1 0 1 6M19 3.5V8h-4.5"/>`,
  user: `<circle cx="12" cy="8" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6"/>`,
  sound: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" fill-opacity=".18"/><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>`,
  mute: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" fill-opacity=".18"/><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5"/>`,
  clock: `<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>`,
  cpu: `<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>`,
};

export function icon(name, { size = 20, cls = '', strokeWidth = 1.6 } = {}) {
  return `<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
}

// Same glyph as an SVG group for use inside the board.
export function iconGroup(name, x, y, size, color, strokeWidth = 1.7) {
  const s = size / 24;
  return `<g transform="translate(${x - size / 2} ${y - size / 2}) scale(${s})" fill="none" stroke="${color}" color="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ''}</g>`;
}
