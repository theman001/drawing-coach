import { byProject, get } from '../db.js';
import { icon } from '../icons.js';
import { imageUrl, toJpeg } from '../images.js';
import { escapeHtml, md } from '../markdown.js';
import { AXES, graduationWorks, KIND_LABEL, LEVEL_NAMES, VISIBLE_STEPS, traceNote } from '../steps.js';
import { fmtDate, h, section, toast } from '../ui.js';
import { measured, radars, trendOf } from './level.js';
import { nextFix } from './projects.js';

// 성장 기록: 1단계 레퍼런스부터 5단계까지의 그림과 코치 피드백을 한 문서에 모은다. 화면과 다운로드(HTML 한 파일)가 같은 DOM을 쓴다.
// 그림은 출처별로 영역이 갈린다: 레퍼런스(남이 그린 것) / AI 생성(연습 재료·채운 원본) / 내 그림. 영역마다 라벨과 테두리 색이 다르다.

const AREA = { ref: ['rp-ref', '레퍼런스'], ai: ['rp-ai', 'AI 생성'], mine: ['rp-mine', '내 그림'] };
const areaOf = (img) => (img.kind === 'ref' ? 'ref' : img.kind === 'gen' ? 'ai' : 'mine');
const oldest = (a, b) => a.createdAt - b.createdAt;
const stripLines = (text) => text.replace(/^.*다음에 고칠 것\s*[:：].*$/m, '').replace(/^\W*점수\s*[:：].*$/m, '');

/** 수준 흐름: 시작 → 승급 이력 → 지금, 처음 vs 지금 레이더, 종합 점수 추이. 측정이 없으면 false. */
function growth(project, records) {
  const lv = project.level;
  const all = measured(records);
  if (!lv || !all.length) return false;
  const steps = [['시작', lv.start], ...(lv.history ?? []).map((x) => [fmtDate(x.at), `${x.from} → ${x.to}`]), ['지금', lv.current]];
  return [
    h('ol', { class: 'rp-flow' }, steps.map(([when, what]) => h('li', {}, h('small', {}, when), h('b', {}, what)))),
    all.length >= 2 ? radars(all[0], all.at(-1), ['지금', '처음']) : [radars(all[0], null), h('p', { class: 'rp-empty' }, '측정이 한 번뿐이라 비교는 다음 측정부터 보여줘요.')],
    trendOf(lv, all)];
}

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
  const block = (n, ...kids) => h('section', { class: 'rp-step' }, h('h2', {}, `${n}. ${VISIBLE_STEPS[n - 1].title}`, h('small', {}, VISIBLE_STEPS[n - 1].short)), ...kids);

  const refs = images.filter((i) => i.kind === 'ref').sort(oldest);
  const copies = of('lesson', 'copyFeedback').filter((r) => imgsOf(r).length >= 2);
  const fills = images.filter((i) => i.kind === 'gen' && i.fill).sort(oldest);
  const mineCount = images.filter((i) => areaOf(i) === 'mine').length;
  const aiCount = images.filter((i) => areaOf(i) === 'ai').length;
  const first = copies[0];
  const last = copies.at(-1);
  const trend = (label, list) => list.length > 0 && h('div', { class: 'rp-trend' }, h('b', {}, label),
    list.map((r, i) => h('div', { class: 'rp-row' }, h('span', {}, `#${i + 1}`), h('progress', { max: 10, value: r.meta.score }), h('span', {}, `${r.meta.score}`))));
  const copyScores = of('lesson', 'copyFeedback').filter((r) => Number.isFinite(r.meta?.score));
  const varyScores = of('varyScore').filter((r) => Number.isFinite(r.meta?.score));
  const times = [...recs, ...images].map((x) => x.createdAt);
  const flow = growth(project, recs);

  return h('article', { class: 'report' },
    h('header', { class: 'rp-head' },
      h('h1', {}, project.name, h('small', {}, '그림 성장 기록')),
      times.length > 0 && h('p', {}, `${fmtDate(Math.min(...times))} ~ ${fmtDate(Math.max(...times))}`),
      project.goal && h('p', {}, h('b', {}, '목표 '), project.goal),
      h('ul', { class: 'rp-legend' },
        Object.values(AREA).map(([cls, label]) => h('li', { class: cls }, label)),
        h('li', {}, '네모 테두리 색이 그림의 출처예요')),
      h('p', { class: 'rp-stats' }, `레퍼런스 ${refs.length}장 · AI 생성 ${aiCount}장 · 내 그림 ${mineCount}장 · 코치 피드백 ${recs.filter((r) => ['lesson', 'copyFeedback', 'drillCheck', 'varyScore', 'ownCheck'].includes(r.kind)).length}번`)),
    (first && first !== last) && h('section', { class: 'rp-step' }, h('h2', {}, '처음과 지금', h('small', {}, '첫 연습 vs 가장 최근 연습')),
      h('div', { class: 'rp-figs' }, fig(imgsOf(first)[1], `처음 · ${fmtDate(first.createdAt)}${Number.isFinite(first.meta?.score) ? ` · ${first.meta.score}/10` : ''}`),
        fig(imgsOf(last)[1], `지금 · ${fmtDate(last.createdAt)}${Number.isFinite(last.meta?.score) ? ` · ${last.meta.score}/10` : ''}`))),
    flow && h('section', { class: 'rp-step' }, h('h2', {}, '수준 흐름', h('small', {}, '진단과 졸업 시험으로 잰 실력')), flow),
    (copyScores.length > 0 || varyScores.length > 0) && h('section', { class: 'rp-step' }, h('h2', {}, '점수 흐름', h('small', {}, '코치가 준 일치도 점수')),
      trend('연습', copyScores), trend('변주', varyScores)),

    block(1, refs.length ? figs(refs.map((i, k) => fig(i, `${k + 1}`))) : empty()),
    block(2, project.styleSheet?.trim() ? h('div', { class: 'rp-sheet' }, md(project.styleSheet)) : empty('스타일 시트가 아직 없어요.')),
    block(3, listOr(of('lesson', 'copyFeedback').map((r, i) => entry(r, { title: `${r.meta?.lessonId ? `레슨 ${r.meta.lessonId}` : '모작'} #${i + 1}`, pics: imgsOf(r), text: stripLines(r.text), fix: nextFix(r.text) }))),
      fills.length > 0 && h('div', { class: 'rp-note' }, h('b', {}, 'AI가 채운 원본 '), figs(fills.map((i, k) => fig(i, `${k + 1}`)))),
      of('drillAssign', 'drillCheck', 'practiceImage').filter((r) => r.step === 4 || (r.step === 3 && r.meta?.lessonId)).map((r) => entry(r, {
        pics: imgsOf(r), text: r.kind === 'practiceImage' ? '' : r.text, title: r.kind === 'practiceImage' ? (r.meta?.sheet ? '앱이 그린 연습지' : 'AI가 만든 연습 그림') : r.kind === 'drillAssign' ? '미니 과제' : '미니 과제 결과' }))),
    block(4, listOr(of('varyRules', 'varyScore', 'practiceImage').filter((r) => r.step === 5).map((r) => entry(r, {
      pics: imgsOf(r), text: r.kind === 'practiceImage' ? '' : r.kind === 'varyScore' ? stripLines(r.text) : r.text, title: r.kind === 'practiceImage' ? 'AI가 만든 소재 그림' : undefined })))),
    block(5, project.mySheet?.trim() && h('div', { class: 'rp-sheet' }, h('b', {}, '내 스타일 시트'), md(project.mySheet)),
      of('ownCheck').map((r, i) => entry(r, { title: `일관성 체크 #${i + 1}`, pics: imgsOf(r), text: r.text })),
      !project.mySheet?.trim() && !of('ownCheck').length && empty()));
}

/** 졸업 작품집 DOM: 맨 앞에 실력 상승 요약, 이어서 수준별 졸업 작품(AI 원본 + 내 그림 + 축별 점수 + 코치 피드백). */
export function buildPortfolio(project, images, records) {
  const byId = new Map(images.map((i) => [i.id, i]));
  const works = graduationWorks(project, records);
  const fig = (img, caption) => {
    const [cls, label] = AREA[areaOf(img)];
    return h('figure', { class: `rp-fig ${cls}` }, h('img', { src: imageUrl(img), alt: caption, 'data-img': img.id }), h('figcaption', {}, h('b', {}, label), ` · ${caption}`));
  };
  // 한 부분(따라 그리기 또는 변주): 판정, AI 그림 + 내 그림, 축별 점수, 코치 피드백
  const part = ({ record: r, verdict: v }, vary) => {
    const imgs = (r.imageIds || []).map((x) => byId.get(x)).filter(Boolean);
    const orig = imgs.find((i) => areaOf(i) === 'ai');
    const mine = imgs.find((i) => areaOf(i) === 'mine');
    const fix = nextFix(r.text);
    return [
      h('p', { class: 'rp-verdict' }, h('b', {}, '합격'), r.meta?.method === 'trace' && h('span', { class: 'rp-tag' }, '트레이싱'), ` 종합 ${v.overall} (합격선 ${v.line}) · 그림체 재현도 ${v.repro} · 드로잉 기본기 ${v.basic}${traceNote(r.meta?.method) ? ` (${traceNote(r.meta.method)})` : ''}`),
      h('div', { class: 'rp-figs' }, orig && fig(orig, vary ? 'AI가 만든 시험 소재 (그림체 없음)' : 'AI가 만든 시험 원본'), mine && fig(mine, vary ? '내가 그림체로 옮긴 그림' : '내가 따라 그린 졸업 작품')),
      h('div', { class: 'rp-axes' }, Object.values(AXES).map((g) => h('table', {},
        h('caption', {}, g.label),
        h('tbody', {}, Object.entries(g.items).map(([k, name]) => h('tr', {}, h('th', { scope: 'row' }, name), h('td', {}, r.meta.axes[k]))))))),
      fix && h('p', { class: 'rp-fix' }, h('b', {}, '다음에 고칠 것 '), fix),
      r.text && h('details', { class: 'rp-more' }, h('summary', {}, '코치 피드백 전체'), md(stripLines(r.text)))];
  };
  const work = ({ level, record, verdict, vary }) => {
    const next = LEVEL_NAMES[LEVEL_NAMES.indexOf(level) + 1];
    return h('section', { class: 'rp-step rp-work' },
      h('h2', {}, `${level} 졸업 작품`, h('small', {}, `${next} 수준으로 올라가는 시험 · ${fmtDate(record.createdAt)}`)),
      vary && h('h3', {}, '1부 따라 그리기'),
      part({ record, verdict }),
      vary && [h('h3', {}, '2부 변주', h('small', {}, ` · ${fmtDate(vary.record.createdAt)}`)), part(vary, true)]);
  };
  const times = works.map((w) => w.record.createdAt);
  const flow = growth(project, records);
  return h('article', { class: 'report' },
    h('header', { class: 'rp-head' },
      h('h1', {}, project.name, h('small', {}, '졸업 작품집')),
      works.length > 0 && h('p', {}, `${works.length > 1 ? `${works[0].level} → ${works.at(-1).level}` : works[0].level} 졸업작 ${works.length}점 · ${fmtDate(Math.min(...times))} ~ ${fmtDate(Math.max(...times))}`),
      project.goal && h('p', {}, h('b', {}, '목표 '), project.goal)),
    flow && h('section', { class: 'rp-step' }, h('h2', {}, '실력 상승 요약', h('small', {}, '처음 진단과 지금')), flow),
    works.length ? works.map(work) : h('p', { class: 'rp-empty' }, '아직 졸업 작품이 없어요. 졸업 시험에 합격하면 여기에 모여요.'));
}

// ---------- 다운로드 ----------
const dataUrl = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });

/** Rules the report needs, copied from the loaded stylesheets so the file looks like the app (tokens + .report/.rp-/.md/.chart/.ch- rules). */
function reportCss() {
  const out = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = [...sheet.cssRules]; } catch { continue; }
    const tokens = /tokens\.css/.test(sheet.href || '');
    for (const r of rules) {
      if (tokens || (r.selectorText && /\.(report|rp-|md|chart|ch-)\b/.test(r.selectorText))) out.push(r.cssText);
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
const DOCS = { report: [buildReport, '그림 성장 기록', '성장기록'], portfolio: [buildPortfolio, '졸업 작품집', '졸업작품집'] };

export async function reportHtml(project, images, records, level = 'balanced', kind = 'report') {
  const root = DOCS[kind][0](project, images, records);
  const byId = new Map(images.map((i) => [i.id, i]));
  const done = new Map(); // 같은 그림이 여러 곳에 나와도 한 번만 줄인다
  for (const im of root.querySelectorAll('img[data-img]')) {
    const id = im.dataset.img;
    if (!done.has(id)) done.set(id, await inline(byId.get(id), LEVELS[level] || LEVELS.balanced));
    im.src = done.get(id);
  }
  const body = new XMLSerializer().serializeToString(root); // not outerHTML: the app keeps HTML-string APIs in markdown.js only
  return `<!DOCTYPE html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer">`
    + `<title>${escapeHtml(project.name)} · ${DOCS[kind][1]}</title><style>body{margin:0;padding:24px;background:var(--c-bg);color:var(--c-ink);font-family:var(--font-sans)}\n${reportCss()}</style></head>`
    + `<body>${body}</body></html>`;
}

const safeName = (s) => s.replace(/[\\/:*?"<>|\s\p{C}\u202a-\u202e\u2066-\u2069]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'drawing-coach';

async function docView(id, kind) {
  const [build, , suffix] = DOCS[kind];
  const project = await get('projects', id);
  if (!project) return section('프로젝트를 찾을 수 없어요', h('a', { href: '#/projects', class: 'btn' }, icon('arrow-left', { size: 18 }), '작업대로'));
  const [images, records] = await Promise.all([byProject('images', id), byProject('records', id)]);
  const none = kind === 'portfolio' && graduationWorks(project, records).length === 0; // 졸업 작품이 없으면 출력 못 한다
  const status = h('span', { class: 'muted small', role: 'status' });
  const level = h('select', { id: 'report-size', 'aria-label': '다운로드할 그림 크기' }, Object.entries(LEVELS).map(([k, [, , name]]) => h('option', { value: k }, name)));
  level.value = 'balanced';
  const btn = h('button', { type: 'button', class: 'btn primary', disabled: none, onclick: async () => {
    btn.disabled = true;
    status.textContent = '그림을 문서에 담는 중…';
    try {
      const file = new Blob([await reportHtml(project, images, records, level.value, kind)], { type: 'text/html' });
      const url = URL.createObjectURL(file);
      const a = h('a', { href: url, download: `${safeName(project.name)}-${suffix}.html` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      status.textContent = '';
      toast(`${DOCS[kind][1]}을 내려받았어요 (${(file.size / 1048576).toFixed(1)}MB). 인터넷 없이도 열려요.`, 'success');
    } catch (e) {
      status.textContent = `내려받지 못했어요: ${e.message}`;
    } finally { btn.disabled = false; }
  } }, '다운로드 (HTML 한 파일)');
  const noWorks = kind === 'report' && graduationWorks(project, records).length === 0;
  return h('div', { class: 'stack' },
    h('div', { class: 'row report-bar' },
      kind === 'report' ? h('a', { href: `#/project/${id}/6`, class: 'back' }, icon('arrow-left', { size: 16 }), '5단계로') : h('a', { href: `#/project/${id}/report`, class: 'back' }, icon('arrow-left', { size: 16 }), '성장 기록으로'),
      kind === 'report' && h('button', { type: 'button', class: 'btn', id: 'to-portfolio', disabled: noWorks, title: noWorks ? '졸업 시험에 합격하면 열려요' : null, onclick: () => { location.hash = `#/project/${id}/portfolio`; } }, '졸업 작품집'),
      h('label', { class: 'report-size' }, h('span', { class: 'muted small' }, '그림 크기'), level), btn, status),
    build(project, images, records));
}

export const reportView = ([id]) => docView(id, 'report');
export const portfolioView = ([id]) => docView(id, 'portfolio');
