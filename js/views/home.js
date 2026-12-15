import { getAll } from '../db.js';
import { COACH_RULES, STEPS } from '../steps.js';
import { h } from '../ui.js';
import { doneCount, firstOpenStep } from './projects.js';

export async function homeView() {
  const [projects, conns] = await Promise.all([getAll('projects'), getAll('connections')]);
  const latest = projects.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const open = latest && firstOpenStep(latest);

  const journey = h('section', { class: 'card journey', 'aria-labelledby': 'journey-h' },
    h('h2', { id: 'journey-h' }, '나의 학습 여정'),
    latest
      ? h('p', { class: 'muted' }, `${latest.name} · ${doneCount(latest)} / 6 완료`)
      : h('p', { class: 'muted' }, '프로젝트를 만들면 여기에 진행 상황이 나와요.'),
    h('ol', { class: 'journey-steps' }, STEPS.map((s) => h('li', { class: latest?.done?.[s.n] ? 'done' : open?.n === s.n ? 'now' : '' },
      h('span', { class: 'step-num', 'aria-hidden': 'true' }, latest?.done?.[s.n] ? '✓' : s.n), s.title))),
    latest && h('a', { class: 'btn small', href: `#/project/${latest.id}/${open?.n ?? 1}` }, open ? `${open.n}단계 이어서 하기 →` : '프로젝트 열기 →'));

  return h('div', { class: 'stack home' },
    h('section', { class: 'hero' },
      h('div', {},
        h('h1', {}, '좋아하는 그림체,', h('br'), '코치와 6단계로 ', h('span', { class: 'hl-wrap' }, h('span', { class: 'hl' }, '내 것'), '으로.')),
        h('p', { class: 'lead' }, '수집하고, 뜯어보고, 따라 그리고, 연습하고, 바꿔 그리고, 내 스타일로 정리해요. 코치는 대신 그려 주지 않아요. 내 손이 늘도록 도와요.'),
        h('div', { class: 'row' },
          h('a', { class: 'btn primary big', id: 'start-cta', href: conns.length ? '#/projects' : '#/settings' }, '프로젝트 시작하기'),
          !conns.length && h('span', { class: 'muted small' }, '먼저 AI 연결을 하나 등록해야 해요.'))),
      journey),

    h('section', { 'aria-labelledby': 'steps-h' },
      h('h2', { id: 'steps-h' }, '6단계 로드맵'),
      h('ol', { class: 'step-cards' }, STEPS.map((s) => h('li', { class: 'card' },
        h('span', { class: 'step-num', 'aria-hidden': 'true' }, s.n),
        h('h3', {}, `${s.emoji} ${s.title}`),
        h('p', {}, s.goal))))),

    h('section', { class: 'card', 'aria-labelledby': 'table-h' },
      h('h2', { id: 'table-h' }, '단계별 한눈에 보기'),
      h('table', { class: 'step-table' },
        h('thead', {}, h('tr', {}, ['단계', '할 일', '완료 기준'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, STEPS.map((s) => h('tr', {},
          h('th', { scope: 'row' }, `${s.n}. ${s.title}`),
          h('td', { 'data-label': '할 일' }, h('ul', {}, s.todo.map((t) => h('li', {}, t)))),
          h('td', { 'data-label': '완료 기준' }, s.criteria)))))),

    h('section', { class: 'principles', 'aria-labelledby': 'rules-h' },
      h('h2', { id: 'rules-h' }, '코치의 네 가지 원칙'),
      h('ul', {}, COACH_RULES.map(([title, body]) => h('li', {}, h('strong', {}, title), h('span', {}, body))))));
}
