import { getAll } from '../db.js';
import { icon } from '../icons.js';
import { COACH_RULES, STEPS } from '../steps.js';
import { h } from '../ui.js';
import { doneCount, firstOpenStep } from './projects.js';

export async function homeView() {
  const [projects, conns] = await Promise.all([getAll('projects'), getAll('connections')]);
  const latest = projects.filter((p) => firstOpenStep(p)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const open = latest && firstOpenStep(latest);
  const connected = conns.length > 0;
  const startHref = connected ? '#/projects' : '#/settings';
  const num = (n) => String(n).padStart(2, '0');

  const row = (s) => h('li', {}, h('span', { class: 'n' }, num(s.n)), h('b', {}, s.title), h('span', {}, s.short));
  const loop = h('section', { class: 'card loop-card', 'aria-labelledby': 'loop-h' },
    h('header', {}, h('h2', { id: 'loop-h' }, '한 프로젝트 = 한 그림체'), h('span', { class: 'muted small' }, '6단계')),
    h('ol', { class: 'loop-list' },
      row(STEPS[0]), row(STEPS[1]),
      h('li', { class: 'loop-group' },
        h('ol', { class: 'loop-list' }, row(STEPS[2]), row(STEPS[3])),
        h('span', { class: 'tag' }, icon('refresh', { size: 14 }), '필요한 만큼 반복하는 구간')),
      row(STEPS[4]), row(STEPS[5])));

  return h('div', { class: 'stack home' },
    h('section', { class: 'hero' },
      h('div', { class: 'hero-in' },
        h('div', {},
          h('span', { class: 'mono-label' }, 'AI DRAWING COACH · iPad + Procreate'),
          h('h1', {}, '좋아하는 그림체를 내 손의 것으로.'),
          h('p', { class: 'lead' }, '레퍼런스를 모으고, 규칙으로 쪼개고, 따라 그리고, 약점을 고치고, 바꿔 그리고, 내 시트로 정리해요. 코치는 대신 그려 주지 않아요. 무엇이 다른지 짚어 줄 뿐이에요.'),
          h('div', { class: 'row' },
            h('a', { class: 'btn primary big', id: 'start-cta', href: startHref }, connected ? '작업대로 가기' : 'AI 코치 연결하고 시작하기', icon('arrow-right', { size: 18 })),
            !connected && h('a', { class: 'btn big', href: '#/projects' }, '내 작업대 열기')),
          latest && h('p', { class: 'fine' }, '이어서 하기 · ', h('a', { href: `#/project/${latest.id}/${open.n}` }, `${latest.name} (${open.n}단계 ${open.title}, ${doneCount(latest)} / 6 완료)`)),
          h('p', { class: 'fine' }, '서버 없음 · 그림, 기록, API 키는 이 브라우저에만 저장돼요')),
        loop)),

    h('section', { 'aria-labelledby': 'rules-h' },
      h('h2', { id: 'rules-h', class: 'section-title' }, '코치는 이렇게 일해요'),
      h('div', { class: 'principles-grid' }, COACH_RULES.map(([ic, title, body]) => h('article', { class: 'card principle' },
        icon(ic, { size: 28 }), h('h3', {}, title), h('p', {}, body))))),

    h('section', { 'aria-labelledby': 'steps-h' },
      h('div', { class: 'section-head' },
        h('h2', { id: 'steps-h', class: 'section-title' }, '6단계와 완료 기준'),
        h('span', { class: 'muted small' }, '1·2단계는 자동으로 체크되고, 3~6단계는 내가 완료를 표시해요.')),
      h('ol', { class: 'step-cards' }, STEPS.map((s) => h('li', {},
        h('article', { class: 'card' },
          h('span', { class: 'mono-label' }, `STEP ${num(s.n)}`),
          h('h3', {}, s.title),
          h('p', {}, s.goal),
          h('p', { class: 'crit' }, s.criteria))))) ),

    h('section', { class: 'cta-band' },
      h('div', {}, h('h2', {}, '첫 프로젝트는 레퍼런스 한 장이면 시작돼요'), h('p', {}, 'AI 코치 연결은 30초면 끝나요. OpenAI, Google, xAI 중 하나를 고르세요.')),
      h('a', { class: 'btn big', href: startHref }, '시작하기')),

    h('footer', { class: 'site-footer' }, h('span', {}, '드로잉 코치 · 정적 웹앱 · 데이터는 IndexedDB에만 저장'), h('a', { href: '#/data' }, '백업과 데이터 관리')));
}
