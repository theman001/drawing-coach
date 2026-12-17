import { initLightbox, pruneUrls } from './images.js';
import { icon } from './icons.js';
import { h } from './ui.js';
import { getAll, getMeta } from './db.js';
import { homeView } from './views/home.js';
import { settingsView } from './views/settings.js';
import { projectsView } from './views/projects.js';
import { projectView } from './views/project.js';
import { dataView } from './views/data.js';
import { portfolioView, reportView } from './views/report.js';

const ROUTES = [
  [/^(?:#\/?)?$/, homeView, 'home', '홈'],
  [/^#\/settings$/, settingsView, 'settings', 'AI 코치 연결'],
  [/^#\/projects$/, projectsView, 'projects', '작업대'],
  [/^#\/project\/([\w-]+)\/report$/, reportView, 'projects', '성장 기록'],
  [/^#\/project\/([\w-]+)\/portfolio$/, portfolioView, 'projects', '졸업 작품집'],
  [/^#\/project\/([\w-]+)(?:\/(\d+))?$/, projectView, 'projects', '작업대'],
  [/^#\/data$/, dataView, 'data', '데이터'],
];

const main = document.getElementById('app');
const chip = document.getElementById('coach-chip');

// 헤더의 코치 상태 칩: 기본 연결 이름이 보이면 "연결됨", 없으면 "코치 미연결".
async function updateChip() {
  try {
    const conns = await getAll('connections');
    const saved = await getMeta('defaultConnectionId');
    const c = conns.find((x) => x.id === saved) || conns[0];
    chip.classList.toggle('on', !!c);
    document.getElementById('coach-chip-text').textContent = c ? `${c.name} · 연결됨` : '코치 미연결';
  } catch { /* 칩은 장식이다. DB가 안 열려도 화면은 계속 그린다 */ }
}
let seq = 0;

async function render({ keepScroll = false } = {}) {
  const my = ++seq;
  const hash = location.hash;
  const route = ROUTES.find(([re]) => re.test(hash));
  if (!route) {
    location.replace('#/'); // unknown hash → home
    return;
  }
  const [re, view, nav, title] = route;
  let el;
  try {
    el = await view(hash.match(re).slice(1), { refresh: () => render({ keepScroll: true }) });
  } catch (e) {
    console.error(e);
    el = h('section', { class: 'card error' }, h('h2', {}, '앗, 화면을 그리다 넘어졌어요'), h('p', {}, String(e?.message || e)));
  }
  if (my !== seq || !el) return; // a newer navigation won, or the view redirected
  const y = window.scrollY;
  main.replaceChildren(el);
  pruneUrls();
  document.title = `${title} · 드로잉 코치`;
  updateChip();
  document.querySelectorAll('[data-nav]').forEach((a) => a.toggleAttribute('aria-current', a.dataset.nav === nav));
  if (keepScroll) window.scrollTo(0, y);
  else { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
}

// 화면 모드 버튼: 라이트 ↔ 다크. 처음엔 시스템 설정이 정한 모드로 열리고, 버튼을 누르면 반대 모드로 바꿔 저장한다.
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const themeBtn = document.getElementById('theme-toggle');
const currentTheme = () => document.documentElement.dataset.theme || (darkQuery.matches ? 'dark' : 'light');
function showTheme() {
  const cur = currentTheme();
  const [label, other, ic] = cur === 'dark' ? ['다크', '라이트', 'moon'] : ['라이트', '다크', 'sun'];
  themeBtn.replaceChildren(icon(ic, { size: 18 }), h('span', { class: 'theme-label' }, label));
  themeBtn.title = `화면 모드: ${label} (누르면 ${other})`;
  themeBtn.setAttribute('aria-label', `화면 모드: ${label}. 누르면 ${other}로 바뀌어요`);
  // 직접 고른 뒤엔 주소창 색도 그 모드로 맞춘다 (고르기 전엔 HTML의 시스템 기준 값 그대로)
  if (document.documentElement.dataset.theme)
    document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = cur === 'dark' ? '#191c22' : '#ffffff'; });
}
themeBtn.addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('drawing-coach-theme', next); } catch { /* 저장 못 해도 이번 방문엔 적용된다 */ }
  showTheme();
});
darkQuery.addEventListener('change', showTheme); // 고르기 전에 시스템 설정이 바뀌면 버튼 표시도 따라간다
showTheme();

initLightbox();
window.addEventListener('hashchange', () => render());
render();

// Offline app shell (sw.js). navigator.serviceWorker only exists in secure contexts (https, localhost),
// so a plain-http LAN address quietly skips this. A failed registration never blocks the app.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('서비스 워커 등록 실패:', e));
