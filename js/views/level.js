// "내 실력" 카드: 현재 수준, 수준 정의, 진단 레이더 차트, 수준 바꾸기. 진단 기록(records)에서 계산하고 따로 저장하지 않는다.
import { chartBlock } from '../chart.js';
import { AXES, judgeLevel, LEVEL_NAMES, LEVELS } from '../steps.js';
import { fmtShort, h } from '../ui.js';

/** 진단 기록 중 열 항목이 다 읽힌 것, 최신순 */
export const measured = (records) => records.filter((r) => r.kind === 'diagnosis' && judgeLevel(r.meta?.axes)).sort((a, b) => b.createdAt - a.createdAt);

/**
 * project: level이 있으면 { start, current, diagnosed }. onPick(name): 수준을 직접 바꿨을 때.
 * here2: 2단계 화면이면 true (거기선 진단 링크가 필요 없다).
 */
export function levelCard({ project, records, onPick, here2 }) {
  const lv = project.level;
  const [now, prev] = measured(records);
  const def = LEVELS.find((l) => l.name === lv?.current);
  const pick = h('select', { id: 'level-pick', 'aria-label': '수준 직접 고르기' }, LEVEL_NAMES.map((n) => h('option', { value: n }, n)));
  pick.value = lv?.current || LEVEL_NAMES[0];
  const serie = (r, cls) => ({ cls, name: `${cls === 'now' ? '이번' : '이전'} 진단 ${fmtShort(r.createdAt)}`, axes: r.meta.axes });
  const series = [now && serie(now, 'now'), prev && serie(prev, 'prev')].filter(Boolean);
  const judged = now && judgeLevel(now.meta.axes);
  return h('section', { class: 'card level-card', 'aria-label': '내 실력' },
    h('span', { class: 'mono-label' }, 'MY LEVEL'),
    h('h2', {}, lv ? `현재 수준: ${lv.current}` : '수준을 아직 몰라요'),
    h('p', { class: 'small muted' }, lv
      ? `${lv.diagnosed ? '진단으로 추정한 수준이에요. 맞지 않으면 바꿀 수 있어요.' : '직접 고른 수준이에요.'}${lv.start !== lv.current ? ` (시작은 ${lv.start})` : ''}`
      : '진단 그림을 한 번 따라 그리면 시작 지점을 추정해 줘요. 평가가 아니라 어디서 출발할지 정하는 거예요.'),
    def && h('dl', { class: 'level-def' },
      h('dt', {}, '이 수준에서 요구하는 실력'), h('dd', {}, def.skills),
      h('dt', {}, '그림체 기준'), h('dd', {}, def.style)),
    judged && h('p', { class: 'level-scores mono' }, `재현도 ${judged.repro} · 기본기 ${judged.basic} · 종합 ${judged.overall}`),
    series.length > 0 && Object.values(AXES).map((g) => {
      const labels = Object.values(g.items);
      const keys = Object.keys(g.items);
      return chartBlock(g.label, labels, series.map((s) => ({ cls: s.cls, name: s.name, values: keys.map((k) => s.axes[k]) })));
    }),
    series.length === 1 && h('p', { class: 'small muted' }, '첫 측정이에요. 다음 진단부터 이전 결과와 겹쳐 비교해 줄게요.'),
    !lv?.diagnosed && !here2 && (project.styleSheet?.trim()
      ? h('p', { class: 'small' }, h('a', { href: `#/project/${project.id}/2` }, '2단계에서 수준 진단 받기'))
      : h('p', { class: 'small muted' }, '2단계에서 스타일 시트를 저장하면 진단을 받을 수 있어요.')),
    h('div', { class: 'row level-pick' },
      h('label', { class: 'field' }, h('span', {}, '직접 바꾸기'), pick),
      h('button', { type: 'button', class: 'btn', onclick: () => onPick(pick.value) }, '수준 바꾸기')));
}
