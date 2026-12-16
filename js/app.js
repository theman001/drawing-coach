import { initLightbox, pruneUrls } from './images.js';
import { icon } from './icons.js';
import { h } from './ui.js';
import { getAll, getMeta } from './db.js';
import { homeView } from './views/home.js';
import { settingsView } from './views/settings.js';
import { projectsView } from './views/projects.js';
import { projectView } from './views/project.js';
import { dataView } from './views/data.js';
import { reportView } from './views/report.js';

const ROUTES = [
  [/^(?:#\/?)?$/, homeView, 'home', '홈'],
  [/^#\/settings$/, settingsView, 'settings', 'AI 코치 연결'],
  [/^#\/projects$/, projectsView, 'projects', '작업대'],
  [/^#\/project\/([\w-]+)\/report$/, reportView, 'projects', '성장 기록'],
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

// 화면 모드 버튼: 시스템(기본) → 라이트 → 다크 → 시스템. 시스템이면 저장값을 지우고 시스템 설정을 따른다.
const MODES = [['system', '시스템 설정', 'monitor'], ['light', '라이트', 'sun'], ['dark', '다크', 'moon']];
const themeBtn = document.getElementById('theme-toggle');
function showTheme() {
  const cur = document.documentElement.dataset.theme || 'system';
  const [, label, ic] = MODES.find(([m]) => m === cur);
  const next = MODES[(MODES.findIndex(([m]) => m === cur) + 1) % MODES.length][1];
  themeBtn.replaceChildren(icon(ic, { size: 18 }), h('span', { class: 'theme-label' }, label));
  themeBtn.title = `화면 모드: ${label} (누르면 ${next})`;
  themeBtn.setAttribute('aria-label', `화면 모드: ${label}. 누르면 ${next}로 바뀌어요`);
  // 주소창 색은 시스템을 따르다가, 직접 고르면 그 모드 색으로 고정한다
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => {
    m.content = cur === 'system' ? (m.media?.includes('dark') ? '#191c22' : '#ffffff') : cur === 'dark' ? '#191c22' : '#ffffff';
  });
}
themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme || 'system';
  const [next] = MODES[(MODES.findIndex(([m]) => m === cur) + 1) % MODES.length];
  if (next === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
  try { next === 'system' ? localStorage.removeItem('drawing-coach-theme') : localStorage.setItem('drawing-coach-theme', next); } catch { /* 저장 못 해도 이번 방문엔 적용된다 */ }
  showTheme();
});
showTheme();

initLightbox();
window.addEventListener('hashchange', () => render());
render();

// Offline app shell (sw.js). navigator.serviceWorker only exists in secure contexts (https, localhost),
// so a plain-http LAN address quietly skips this. A failed registration never blocks the app.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('서비스 워커 등록 실패:', e));
