// 실력 그래프: 인라인 SVG를 직접 그린다 (라이브러리·CDN 없음). 색·글꼴은 css/style.css의 .ch-* 클래스(토큰)로만 정한다.
import { h } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};

const W = 360, H = 210, CX = 180, CY = 105, R = 70, PAD = 12;

/**
 * 레이더 차트. labels: 항목 이름들, series: [{ name, values(0~10, labels와 같은 길이), cls: 'now' | 'prev' }].
 * 눈금은 0~10 고정이라 서로 비교할 수 있다.
 */
export function radar(labels, series, aria) {
  const n = labels.length;
  const at = (i, v, r = R) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [CX + ((r * v) / 10) * Math.cos(a), CY + ((r * v) / 10) * Math.sin(a)]; };
  const poly = (vals) => vals.map((v, i) => at(i, v).map((x) => x.toFixed(1)).join(',')).join(' ');
  const g = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': aria });
  for (const ring of [2, 4, 6, 8, 10]) g.append(svg('polygon', { class: 'ch-grid', points: poly(labels.map(() => ring)) }));
  labels.forEach((label, i) => {
    const [x, y] = at(i, 10);
    g.append(svg('line', { class: 'ch-spoke', x1: CX, y1: CY, x2: x.toFixed(1), y2: y.toFixed(1) }));
    const [lx, ly] = at(i, 10, R + PAD);
    const side = Math.cos(-Math.PI / 2 + (2 * Math.PI * i) / n);
    g.append(svg('text', { class: 'ch-label', x: lx.toFixed(1), y: (ly + 4).toFixed(1), 'text-anchor': Math.abs(side) < 0.3 ? 'middle' : side > 0 ? 'start' : 'end' }, label));
  });
  // 이전 → 현재 순서로 그려 현재가 위에 온다
  for (const s of [...series].sort((a, b) => (a.cls === 'prev' ? -1 : 1) - (b.cls === 'prev' ? -1 : 1))) {
    g.append(svg('polygon', { class: `ch-area ${s.cls}`, points: poly(s.values) }));
    if (s.cls === 'now') s.values.forEach((v, i) => { const [x, y] = at(i, v); g.append(svg('circle', { class: 'ch-dot', cx: x.toFixed(1), cy: y.toFixed(1), r: 3 })); });
  }
  return g;
}

/** 같은 값을 글로 (스크린리더, 색만으로 구분하지 않기). */
export const valueTable = (labels, series) => h('table', { class: 'ch-table' },
  h('thead', {}, h('tr', {}, h('th', {}, '항목'), series.map((s) => h('th', {}, s.name)))),
  h('tbody', {}, labels.map((label, i) => h('tr', {}, h('th', { scope: 'row' }, label), series.map((s) => h('td', {}, Number.isFinite(s.values[i]) ? s.values[i] : '측정 안 함'))))));

/** 차트 한 덩어리: 제목 + 레이더 + 범례 + 접어 둔 표. */
export function chartBlock(title, labels, series) {
  const aria = `${title} 레이더 차트. ${series.map((s) => `${s.name}: ${labels.map((l, i) => `${l} ${s.values[i]}`).join(', ')}`).join(' / ')}`;
  return h('figure', { class: 'chart-block' },
    h('figcaption', {}, title),
    radar(labels, series, aria),
    h('p', { class: 'ch-legend' }, series.map((s) => h('span', { class: `ch-key ${s.cls}` }, s.name))),
    h('details', { class: 'ch-details' }, h('summary', {}, '표로 보기'), valueTable(labels, series)));
}

const TW = 360, TH = 190, X0 = 36, X1 = 344, Y0 = 150, Y1 = 14;

/**
 * 종합 점수 추이(꺾은선). points: [{ label, kind, score }] 오래된 순, marks: [{ before: 점 번호, name }] 수준이 바뀐 자리.
 * x는 측정 순서대로 같은 간격이다 (측정은 진단·졸업 시험에서만 생겨 드문드문하다).
 */
export function trendBlock(points, marks = []) {
  const n = points.length;
  const x = (i) => (n === 1 ? (X0 + X1) / 2 : X0 + ((X1 - X0) * i) / (n - 1));
  const y = (v) => Y0 - ((Y0 - Y1) * v) / 10;
  const aria = `종합 점수 추이. ${points.map((p) => `${p.label} ${p.kind} ${p.score}`).join(', ')}`;
  const g = svg('svg', { class: 'chart', viewBox: `0 0 ${TW} ${TH}`, role: 'img', 'aria-label': aria });
  for (const v of [0, 5, 10]) {
    g.append(svg('line', { class: 'ch-grid', x1: X0, y1: y(v), x2: X1, y2: y(v) }));
    g.append(svg('text', { class: 'ch-label', x: X0 - 6, y: y(v) + 4, 'text-anchor': 'end' }, String(v)));
  }
  for (const m of marks) {
    const mx = m.before <= 0 ? x(0) : m.before >= n ? X1 : (x(m.before - 1) + x(m.before)) / 2;
    g.append(svg('line', { class: 'ch-mark', x1: mx, y1: Y1 - 4, x2: mx, y2: Y0 }));
    g.append(svg('text', { class: 'ch-label', x: mx, y: Y1 - 6, 'text-anchor': 'middle' }, m.name));
  }
  g.append(svg('polyline', { class: 'ch-line', points: points.map((p, i) => `${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ') }));
  points.forEach((p, i) => {
    g.append(svg('circle', { class: 'ch-dot', cx: x(i).toFixed(1), cy: y(p.score).toFixed(1), r: 4 }));
    if (n <= 8 || i === 0 || i === n - 1) g.append(svg('text', { class: 'ch-label', x: x(i).toFixed(1), y: Y0 + 22, 'text-anchor': 'middle' }, p.label));
  });
  return h('figure', { class: 'chart-block' },
    h('figcaption', {}, '종합 점수 추이'),
    g,
    h('details', { class: 'ch-details' }, h('summary', {}, '표로 보기'), h('table', { class: 'ch-table' },
      h('thead', {}, h('tr', {}, h('th', {}, '날짜'), h('th', {}, '종류'), h('th', {}, '종합'))),
      h('tbody', {}, points.map((p) => h('tr', {}, h('th', { scope: 'row' }, p.label), h('td', {}, p.kind), h('td', {}, p.score)))))));
}
