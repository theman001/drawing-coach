import { getAll } from './db.js';
import { initLightbox, pruneUrls } from './images.js';
import { h } from './ui.js';
import { settingsView } from './views/settings.js';
import { projectsView } from './views/projects.js';
import { projectView } from './views/project.js';
import { dataView } from './views/data.js';

const ROUTES = [
  [/^#\/settings$/, settingsView, 'settings', '설정'],
  [/^#\/projects$/, projectsView, 'projects', '프로젝트'],
  [/^#\/project\/([\w-]+)(?:\/(\d+))?$/, projectView, 'projects', '프로젝트'],
  [/^#\/data$/, dataView, 'data', '데이터'],
];

const main = document.getElementById('app');
let seq = 0;

async function render({ keepScroll = false } = {}) {
  const my = ++seq;
  const hash = location.hash;
  const route = ROUTES.find(([re]) => re.test(hash));
  if (!route) {
    // first visit with no connection → settings with the welcome card
    const hasConn = (await getAll('connections')).length > 0;
    location.replace(hash && hash !== '#/' && hash !== '#' ? '#/projects' : hasConn ? '#/projects' : '#/settings');
    return;
  }
  const [re, view, nav, title] = route;
  let el;
  try {
    el = await view(hash.match(re).slice(1), { refresh: () => render({ keepScroll: true }) });
  } catch (e) {
    console.error(e);
    el = h('section', { class: 'card error' }, h('h2', {}, '앗, 화면을 그리다 넘어졌어요 🙈'), h('p', {}, String(e?.message || e)));
  }
  if (my !== seq || !el) return; // a newer navigation won, or the view redirected
  const y = window.scrollY;
  main.replaceChildren(el);
  pruneUrls();
  document.title = `${title} · 드로잉 코치`;
  document.querySelectorAll('[data-nav]').forEach((a) => a.toggleAttribute('aria-current', a.dataset.nav === nav));
  if (keepScroll) window.scrollTo(0, y);
  else { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
}

initLightbox();
window.addEventListener('hashchange', () => render());
render();

// Offline app shell (sw.js). navigator.serviceWorker only exists in secure contexts (https, localhost),
// so a plain-http LAN address quietly skips this. A failed registration never blocks the app.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('서비스 워커 등록 실패:', e));
