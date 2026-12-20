// Service worker: opens the app shell offline. Never touches IndexedDB (user data).
// Same-origin GET → network first (online = always the latest files), cache only when the network fails.
// Adding or renaming an app shell file? Update SHELL *and* bump VERSION (a byte change is what triggers an update).
const VERSION = 'v10';
const CACHE = `drawing-coach-${VERSION}`;
const SHELL = [
  './', // not index.html: some hosts redirect it to ./, and a redirected response can't answer a navigation
  'css/style.css', 'css/tokens.css', 'fonts/fonts.css',
  'js/app.js', 'js/backup.js', 'js/chart.js', 'js/db.js', 'js/icons.js', 'js/images.js', 'js/llm.js', 'js/markdown.js', 'js/sheets.js', 'js/steps.js', 'js/theme-init.js', 'js/ui.js',
  'js/views/data.js', 'js/views/home.js', 'js/views/level.js', 'js/views/project.js', 'js/views/projects.js', 'js/views/report.js', 'js/views/settings.js',
  'icon.svg', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];
const SHELL_URLS = new Set(SHELL.map((url) => new URL(url, self.location).href));

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the HTTP cache so a new version never precaches stale files
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  // only our own old caches: other apps may share this origin (e.g. user.github.io/*)
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('drawing-coach-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // SECURITY: other origins (LLM APIs, requests carrying API keys) and non-GET requests are never
  // intercepted — no respondWith, so the browser sends them exactly as if there were no service worker.
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(fetch(req).then((res) => {
    // refresh the offline copy, but only for shell files: nothing else ever lands in Cache Storage
    if (res.status === 200 && SHELL_URLS.has(req.url)) {
      const copy = res.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(req, copy)));
    }
    return res;
  }).catch(async () => {
    const cache = await caches.open(CACHE); // only our cache: other apps may share this origin
    return (await cache.match(req)) || (req.mode === 'navigate' && await cache.match('./')) || Response.error();
  }));
});
