// "내 실력" 카드: 현재 수준, 수준 정의, 진단·졸업 시험 레이더 차트(직전/처음과 비교), 종합 점수 추이, 졸업 시험 상태, 수준 바꾸기.
// 측정(진단·졸업 시험 기록)에서 계산하고 따로 저장하지 않는다.
import { chartBlock, trendBlock } from '../chart.js';
import { AXES, judgeLevel, LEVEL_NAMES, LEVELS, traceNote } from '../steps.js';
import { fmtShort, h } from '../ui.js';

let cmpFirst = false; // "처음 진단과 비교" 선택 (화면을 다시 그려도 유지)

/** 열 항목이 다 읽힌 진단·졸업 시험 기록, 최신순 */
export const measured = (records) => records.filter((r) => (r.kind === 'diagnosis' || r.kind === 'exam') && judgeLevel(r.meta?.axes)).sort((a, b) => b.createdAt - a.createdAt);
const kindOf = (r) => (r.kind === 'exam' ? (r.meta?.part === 'vary' ? '변주 시험' : '시험') : '진단');

/** 레이더 차트 2개(재현도·기본기). now는 진하게, prev는 점선으로 겹친다. */
export function radars(now, prev, tags = ['이번', '이전']) {
  const sets = [[now, 'now', tags[0]], [prev, 'prev', tags[1]]].filter(([r]) => r);
  return Object.values(AXES).map((g) => {
    const keys = Object.keys(g.items);
    return chartBlock(g.label, Object.values(g.items), sets.map(([r, cls, tag]) => ({ cls, name: `${tag} ${kindOf(r)} ${fmtShort(r.createdAt)}`, values: keys.map((k) => r.meta.axes[k]) })));
  });
}

/** 종합 점수 추이 그래프 (측정이 2번 이상일 때만). all: measured() 결과(최신순), lv: project.level */
export function trendOf(lv, all) {
  const asc = all.slice().reverse();
  const points = asc.map((r) => ({ label: fmtShort(r.createdAt), kind: kindOf(r), score: judgeLevel(r.meta.axes, r.meta.method).overall }));
  const marks = (lv?.history ?? []).map((x) => ({ name: x.to, before: (i => (i < 0 ? points.length : i))(asc.findIndex((r) => r.createdAt >= x.at)) }));
  return points.length >= 2 && trendBlock(points, marks);
}

/** 지난 회차: 승급 기록(history) 사이의 기록 수를 센다. 저장 필드 없이 계산한다. 승급한 적이 없으면 null. */
export function pastRounds(lv, records) {
  const hist = lv?.history ?? [];
  if (!hist.length) return null;
  const count = (kind, a, b) => records.filter((r) => r.kind === kind && r.createdAt >= a && r.createdAt < b).length;
  return h('div', { class: 'level-rounds' }, h('h3', {}, '지난 회차'),
    h('ul', { class: 'plain-list small' }, hist.map((x, i) => {
      const a = i ? hist[i - 1].at : 0;
      return h('li', {}, `회차 ${i + 1} · ${x.from}: 레슨 ${count('lesson', a, x.at) + count('copyFeedback', a, x.at)}회 · 변주 ${count('varyScore', a, x.at)}장 · 졸업 시험 합격`);
    })));
}

/**
 * project.level = { start, current, diagnosed, at, history }. exam: examState() 결과(없으면 null).
 * step: 지금 보고 있는 단계. onPick(name): 수준을 직접 바꿨을 때. onPromote(examRecord): 합격한 시험으로 올라갈 때. refresh(): 화면 다시 그리기.
 */
export function levelCard({ project, records, exam, step, onPick, onPromote, refresh }) {
  const lv = project.level;
  const all = measured(records);
  const [now] = all;
  const prev = cmpFirst && all.length >= 3 ? all.at(-1) : all[1];
  const def = LEVELS.find((l) => l.name === lv?.current);
  const pick = h('select', { id: 'level-pick', 'aria-label': '수준 직접 고르기' }, LEVEL_NAMES.map((n) => h('option', { value: n }, n)));
  pick.value = lv?.current || LEVEL_NAMES[0];
  const judged = now && judgeLevel(now.meta.axes, now.meta.method);
  const last = lv?.history?.at(-1);
  const how = !lv ? '' : last && last.at === lv.at ? '졸업 시험에 합격해서 올라온 수준이에요.' : lv.diagnosed ? '진단으로 추정한 수준이에요. 맞지 않으면 바꿀 수 있어요.' : '직접 고른 수준이에요.';
  return h('section', { class: 'card level-card', 'aria-label': '내 실력' },
    h('span', { class: 'mono-label' }, 'MY LEVEL'),
    h('h2', {}, lv ? `현재 수준: ${lv.current}` : '수준을 아직 몰라요'),
    h('p', { class: 'small muted' }, lv
      ? `${how}${lv.start !== lv.current ? ` (시작은 ${lv.start})` : ''}`
      : '진단 그림을 한 번 따라 그리면 시작 지점을 추정해 줘요. 평가가 아니라 어디서 출발할지 정하는 거예요.'),
    def && h('dl', { class: 'level-def' },
      h('dt', {}, '이 수준에서 요구하는 실력'), h('dd', {}, def.skills),
      h('dt', {}, '그림체 기준'), h('dd', {}, def.style)),
    exam && !exam.top && h('div', { class: 'level-exam' },
      h('h3', {}, `졸업 시험 (${lv.current} → ${exam.to})`),
      h('p', { class: 'small muted' }, `코스 점수 ${exam.course.n ? `최근 ${exam.course.n}장 평균 ${exam.course.avg.toFixed(1)}점` : '아직 없음'} · 응시 기준 ${exam.need}점 · 합격선 ${exam.line}점 · 종합 레슨 ${exam.finalLesson.id} ${exam.finalLesson.done ? '완료' : '아직'}`),
      exam.pending
        ? h('div', { class: 'exam-pass' },
          h('p', {}, h('strong', {}, '합격했어요!'), ` ${exam.to} 수준으로 올라갈까요? 합격한 시험은 졸업 작품으로 남아요.`),
          step === 6 ? h('p', { class: 'small muted' }, '아래 "졸업 시험"에서 올라갈 수 있어요.') : h('button', { type: 'button', class: 'btn primary', onclick: () => onPromote(exam.pending) }, `${exam.to} 수준으로 올라가기`))
        : exam.eligible
          ? (exam.parts.copy && 'vary' in exam.parts ? h('p', { class: 'small' }, '1부 따라 그리기에 합격했어요. ', step === 6 ? '아래에서 2부 변주 시험을 봐요.' : h('a', { href: `#/project/${project.id}/6` }, '5단계에서 2부 변주 시험 보기'))
            : step === 6 ? h('p', { class: 'small' }, '아래 "졸업 시험"에서 응시해요.') : h('p', { class: 'small' }, h('a', { href: `#/project/${project.id}/6` }, '5단계에서 졸업 시험 보기')))
          : h('p', { class: 'small muted' }, '이 수준의 종합 레슨을 마치고, 레슨·변주 점수가 3장 쌓여 평균이 기준에 닿으면 응시할 수 있어요.')),
    judged && h('p', { class: 'level-scores mono' }, `${kindOf(now)} 재현도 ${judged.repro} · 기본기 ${judged.basic} · 종합 ${judged.overall}${traceNote(now.meta.method) ? ` (${traceNote(now.meta.method)})` : ''}`),
    now && radars(now, prev),
    all.length >= 3 && h('label', { class: 'check' },
      h('input', { type: 'checkbox', id: 'cmp-first', checked: cmpFirst, onchange: (e) => { cmpFirst = e.target.checked; refresh(); } }),
      h('span', {}, '직전 대신 처음 진단과 비교')),
    all.length === 1 && h('p', { class: 'small muted' }, '첫 측정이에요. 다음 측정부터 이전 결과와 겹쳐 비교해 줄게요.'),
    trendOf(lv, all),
    pastRounds(lv, records),
    !lv?.diagnosed && !lv?.history?.length && step !== 2 && (project.styleSheet?.trim()
      ? h('p', { class: 'small' }, h('a', { href: `#/project/${project.id}/2` }, '2단계에서 수준 진단 받기'))
      : h('p', { class: 'small muted' }, '2단계에서 스타일 시트를 저장하면 진단을 받을 수 있어요.')),
    h('div', { class: 'row level-pick' },
      h('label', { class: 'field' }, h('span', {}, '직접 바꾸기'), pick),
      h('button', { type: 'button', class: 'btn', onclick: () => onPick(pick.value) }, '수준 바꾸기')));
}
