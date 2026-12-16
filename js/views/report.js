import { byProject, get } from '../db.js';
import { icon } from '../icons.js';
import { imageUrl, toJpeg } from '../images.js';
import { escapeHtml, md } from '../markdown.js';
import { KIND_LABEL, STEPS } from '../steps.js';
import { fmtDate, h, section, toast } from '../ui.js';
import { nextFix } from './projects.js';

// 성장 기록: 1단계 레퍼런스부터 6단계까지의 그림과 코치 피드백을 한 문서에 모은다. 화면과 다운로드(HTML 한 파일)가 같은 DOM을 쓴다.
// 그림은 출처별로 영역이 갈린다: 레퍼런스(남이 그린 것) / AI 생성(연습 재료·채운 원본) / 내 그림. 영역마다 라벨과 테두리 색이 다르다.

const AREA = { ref: ['rp-ref', '레퍼런스'], ai: ['rp-ai', 'AI 생성'], mine: ['rp-mine', '내 그림'] };
const areaOf = (img) => (img.kind === 'ref' ? 'ref' : img.kind === 'gen' ? 'ai' : 'mine');
const oldest = (a, b) => a.createdAt - b.createdAt;
const stripLines = (text) => text.replace(/^.*다음에 고칠 것\s*[:：].*$/m, '').replace(/^\W*점수\s*[:：].*$/m, '');

/** The report DOM. `img` is an <img data-img="id"> with the in-app object URL; the download swaps in data URLs. */
export function buildReport(project, images, records) {
  const byId = new Map(images.map((i) => [i.id, i]));
  const recs = [...records].sort(oldest);
  const of = (...kinds) => recs.filter((r) => kinds.includes(r.kind));
  const imgsOf = (r) => (r.imageIds || []).map((x) => byId.get(x)).filter(Boolean);

  const fig = (img, caption) => {
    const [cls, label] = AREA[areaOf(img)];
    return h('figure', { class: `rp-fig ${cls}` },
      h('img', { src: imageUrl(img), alt: caption || label, 'data-img': img.id }),
      h('figcaption', {}, h('b', {}, label), caption && ` · ${caption}`));
  };
  const figs = (list) => list.length > 0 && h('div', { class: 'rp-figs' }, list);
  const score = (r) => Number.isFinite(r.meta?.score) && h('span', { class: 'rp-score' }, `${r.meta.score}/10`);
  const entry = (r, { title, pics, text, fix }) => h('article', { class: 'rp-entry' },
    h('header', {}, h('b', {}, title || KIND_LABEL[r.kind]), r.meta?.subject && h('span', {}, ` · ${r.meta.subject}`), score(r), h('time', {}, fmtDate(r.createdAt))),
    figs(pics.map((i) => fig(i))),
    text && md(text),
    fix && h('p', { class: 'rp-fix' }, h('b', {}, '다음에 고칠 것 '), fix));
  const empty = (msg = '이 단계의 기록이 아직 없어요.') => h('p', { class: 'rp-empty' }, msg);
  const listOr = (list) => (list.length ? list : empty());
  const block = (n, ...kids) => h('section', { class: 'rp-step' }, h('h2', {}, `${n}. ${STEPS[n - 1].title}`, h('small', {}, STEPS[n - 1].short)), ...kids);

  const refs = images.filter((i) => i.kind === 'ref').sort(oldest);
  const copies = of('copyFeedback').filter((r) => imgsOf(r).length >= 2);
  const fills = images.filter((i) => i.kind === 'gen' && i.fill).sort(oldest);
  const mineCount = images.filter((i) => areaOf(i) === 'mine').length;
  const aiCount = images.filter((i) => areaOf(i) === 'ai').length;
  const first = copies[0];
  const last = copies.at(-1);
  const trend = (label, list) => list.length > 0 && h('div', { class: 'rp-trend' }, h('b', {}, label),
    list.map((r, i) => h('div', { class: 'rp-row' }, h('span', {}, `#${i + 1}`), h('progress', { max: 10, value: r.meta.score }), h('span', {}, `${r.meta.score}`))));
  const copyScores = of('copyFeedback').filter((r) => Number.isFinite(r.meta?.score));
  const varyScores = of('varyScore').filter((r) => Number.isFinite(r.meta?.score));
  const times = [...recs, ...images].map((x) => x.createdAt);

  return h('article', { class: 'report' },
    h('header', { class: 'rp-head' },
      h('h1', {}, project.name, h('small', {}, '그림 성장 기록')),
      times.length > 0 && h('p', {}, `${fmtDate(Math.min(...times))} ~ ${fmtDate(Math.max(...times))}`),
      project.goal && h('p', {}, h('b', {}, '목표 '), project.goal),
      h('ul', { class: 'rp-legend' },
        Object.values(AREA).map(([cls, label]) => h('li', { class: cls }, label)),
        h('li', {}, '네모 테두리 색이 그림의 출처예요')),
      h('p', { class: 'rp-stats' }, `레퍼런스 ${refs.length}장 · AI 생성 ${aiCount}장 · 내 그림 ${mineCount}장 · 코치 피드백 ${recs.filter((r) => ['copyFeedback', 'drillCheck', 'varyScore', 'ownCheck'].includes(r.kind)).length}번`)),
    (first && first !== last) && h('section', { class: 'rp-step' }, h('h2', {}, '처음과 지금', h('small', {}, '첫 모작 vs 가장 최근 모작')),
      h('div', { class: 'rp-figs' }, fig(imgsOf(first)[1], `처음 · ${fmtDate(first.createdAt)}${Number.isFinite(first.meta?.score) ? ` · ${first.meta.score}/10` : ''}`),
        fig(imgsOf(last)[1], `지금 · ${fmtDate(last.createdAt)}${Number.isFinite(last.meta?.score) ? ` · ${last.meta.score}/10` : ''}`))),
    (copyScores.length > 0 || varyScores.length > 0) && h('section', { class: 'rp-step' }, h('h2', {}, '점수 흐름', h('small', {}, '코치가 준 일치도 점수')),
      trend('모작', copyScores), trend('변주', varyScores)),

    block(1, refs.length ? figs(refs.map((i, k) => fig(i, `${k + 1}`))) : empty()),
    block(2, project.styleSheet?.trim() ? h('div', { class: 'rp-sheet' }, md(project.styleSheet)) : empty('스타일 시트가 아직 없어요.')),
    block(3, listOr(of('copyFeedback').map((r, i) => entry(r, { title: `모작 #${i + 1}`, pics: imgsOf(r), text: stripLines(r.text), fix: nextFix(r.text) }))),
      fills.length > 0 && h('div', { class: 'rp-note' }, h('b', {}, 'AI가 채운 원본 '), figs(fills.map((i, k) => fig(i, `${k + 1}`))))),
    block(4, listOr(of('drillAssign', 'drillCheck', 'practiceImage').filter((r) => r.step === 4).map((r) => entry(r, {
      pics: imgsOf(r), text: r.kind === 'practiceImage' ? '' : r.text, title: r.kind === 'practiceImage' ? 'AI가 만든 연습 그림' : undefined })))),
    block(5, listOr(of('varyRules', 'varyScore', 'practiceImage').filter((r) => r.step === 5).map((r) => entry(r, {
      pics: imgsOf(r), text: r.kind === 'practiceImage' ? '' : r.kind === 'varyScore' ? stripLines(r.text) : r.text, title: r.kind === 'practiceImage' ? 'AI가 만든 소재 그림' : undefined })))),
    block(6, project.mySheet?.trim() && h('div', { class: 'rp-sheet' }, h('b', {}, '내 스타일 시트'), md(project.mySheet)),
      of('ownCheck').map((r, i) => entry(r, { title: `일관성 체크 #${i + 1}`, pics: imgsOf(r), text: r.text })),
      !project.mySheet?.trim() && !of('ownCheck').length && empty()));
}

// ---------- 다운로드 ----------
const dataUrl = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });

/** Rules the report needs, copied from the loaded stylesheets so the file looks like the app (tokens + .report/.rp-/.md rules). */
function reportCss() {
  const out = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = [...sheet.cssRules]; } catch { continue; }
    const tokens = /tokens\.css/.test(sheet.href || '');
    for (const r of rules) {
      if (tokens || (r.selectorText && /\.(report|rp-|md)\b/.test(r.selectorText))) out.push(r.cssText);
    }
  }
  return out.join('\n').replace(/<\/style/gi, '');
}

/** 그림 크기 선택지: [긴 변 px(0 = 저장된 그대로), JPEG 품질, 이름]. 저장된 그림은 이미 긴 변 1568px JPEG다. */
export const LEVELS = {
  original: [0, 0, '원본 그대로 (가장 큼)'],
  balanced: [1000, 0.8, '균형 (긴 변 1000px)'],
  small: [640, 0.7, '작게 (긴 변 640px)'],
};

/** The image as a data URL at the chosen level; never bigger than the stored one (a small picture stays as it is). */
async function inline(img, [side, quality]) {
  if (!side) return dataUrl(img.blob);
  try {
    const { blob } = await toJpeg(img.blob, side, quality);
    return dataUrl(blob.size < img.blob.size ? blob : img.blob);
  } catch { return dataUrl(img.blob); } // 줄이지 못하는 그림은 그대로 담는다
}

/** One standalone HTML file: the report DOM with every image inlined as a data URL. */
export async function reportHtml(project, images, records, level = 'balanced') {
  const root = buildReport(project, images, records);
  const byId = new Map(images.map((i) => [i.id, i]));
  const done = new Map(); // 같은 그림이 여러 곳에 나와도 한 번만 줄인다
  for (const im of root.querySelectorAll('img[data-img]')) {
    const id = im.dataset.img;
    if (!done.has(id)) done.set(id, await inline(byId.get(id), LEVELS[level] || LEVELS.balanced));
    im.src = done.get(id);
  }
  const body = new XMLSerializer().serializeToString(root); // not outerHTML: the app keeps HTML-string APIs in markdown.js only
  return `<!DOCTYPE html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="referrer" content="no-referrer">`
    + `<title>${escapeHtml(project.name)} · 그림 성장 기록</title><style>body{margin:0;padding:24px;background:var(--c-bg);color:var(--c-ink);font-family:var(--font-sans)}\n${reportCss()}</style></head>`
    + `<body>${body}</body></html>`;
}

const safeName = (s) => s.replace(/[\\/:*?"<>|\s\p{C}\u202a-\u202e\u2066-\u2069]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'drawing-coach';

export async function reportView([id]) {
  const project = await get('projects', id);
  if (!project) return section('프로젝트를 찾을 수 없어요', h('a', { href: '#/projects', class: 'btn' }, icon('arrow-left', { size: 18 }), '작업대로'));
  const [images, records] = await Promise.all([byProject('images', id), byProject('records', id)]);
  const status = h('span', { class: 'muted small', role: 'status' });
  const level = h('select', { id: 'report-size', 'aria-label': '다운로드할 그림 크기' }, Object.entries(LEVELS).map(([k, [, , name]]) => h('option', { value: k }, name)));
  level.value = 'balanced';
  const btn = h('button', { type: 'button', class: 'btn primary', onclick: async () => {
    btn.disabled = true;
    status.textContent = '그림을 문서에 담는 중…';
    try {
      const file = new Blob([await reportHtml(project, images, records, level.value)], { type: 'text/html' });
      const url = URL.createObjectURL(file);
      const a = h('a', { href: url, download: `${safeName(project.name)}-성장기록.html` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      status.textContent = '';
      toast(`성장 기록을 내려받았어요 (${(file.size / 1048576).toFixed(1)}MB). 인터넷 없이도 열려요.`, 'success');
    } catch (e) {
      status.textContent = `내려받지 못했어요: ${e.message}`;
    } finally { btn.disabled = false; }
  } }, '다운로드 (HTML 한 파일)');
  return h('div', { class: 'stack' },
    h('div', { class: 'row report-bar' }, h('a', { href: `#/project/${id}/6`, class: 'back' }, icon('arrow-left', { size: 16 }), '6단계로'),
      h('label', { class: 'report-size' }, h('span', { class: 'muted small' }, '그림 크기'), level), btn, status),
    buildReport(project, images, records));
}
