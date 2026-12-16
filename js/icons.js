// Inline stroke icons (no emoji). Built with createElementNS, so nothing goes through innerHTML.
// icon('check') → <svg aria-hidden="true">; decorative by default. Pass a label only for an icon that stands alone.

const NS = 'http://www.w3.org/2000/svg';
const P = (d) => ['path', { d }];
const C = (cx, cy, r) => ['circle', { cx, cy, r }];
const R = (x, y, width, height, rx) => ['rect', { x, y, width, height, rx }];

const SHAPES = {
  sun: [C(12, 12, 4), P('M12 3v2'), P('M12 19v2'), P('M3 12h2'), P('M19 12h2'), P('M5.6 5.6l1.4 1.4'), P('M17 17l1.4 1.4'), P('M5.6 18.4L7 17'), P('M17 7l1.4-1.4')],
  moon: [P('M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z')],
  monitor: [R(3, 4, 18, 12, 2), P('M8 20h8'), P('M12 16v4')],
  pencil: [P('M4 20l1-4L16.5 4.5a2 2 0 0 1 3 0l0 0a2 2 0 0 1 0 3L8 19z'), P('M14.5 6.5l3 3')],
  'pencil-off': [P('M4 20l1-4L16.5 4.5a2 2 0 0 1 3 0a2 2 0 0 1 0 3L8 19z'), P('M3 3l18 18')],
  'arrow-right': [P('M5 12h14'), P('M13 6l6 6-6 6')],
  'arrow-left': [P('M19 12H5'), P('M11 6l-6 6 6 6')],
  upload: [P('M12 16V4'), P('M7 9l5-5 5 5'), P('M5 20h14')],
  check: [P('M5 12.5l4.5 4.5L19 7')],
  target: [C(12, 12, 8), C(12, 12, 3.5)],
  lock: [R(5, 11, 14, 9, 2), P('M8 11V8a4 4 0 0 1 8 0v3')],
  shield: [P('M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z')],
  plus: [P('M12 5v14'), P('M5 12h14')],
  close: [P('M6 6l12 12'), P('M18 6L6 18')],
  warn: [C(12, 12, 9), P('M12 8v5'), P('M12 16.5v.01')],
  refresh: [P('M20 12a8 8 0 1 1-2.5-5.8'), P('M20 4v5h-5')],
  image: [R(4, 5, 16, 14, 2), C(9, 10, 1.5), P('M4 17l5-4 4 3 3-2 4 3')],
  more: [C(5, 12, 1.3), C(12, 12, 1.3), C(19, 12, 1.3)],
};

export function icon(name, { size = 20, label } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: `icon icon-${name}` }))
    svg.setAttribute(k, v);
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of SHAPES[name] || []) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}
