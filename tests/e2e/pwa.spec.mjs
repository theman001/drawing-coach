// PWA: manifest, icons, service worker (sw.js) offline shell, and proof that the SW never
// intercepts LLM calls (other origin / non-GET).
import { readFileSync, readdirSync } from 'node:fs';
import { addConnection, expect, mockLLM, test } from './helpers.mjs';

// playwright.config.mjs blocks service workers for the other specs; this one needs the real thing.
test.use({ serviceWorkers: 'allow' });

/** Wait until sw.js is active (precache done) and controls this page (clients.claim). */
async function swControlled(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

/** Width×height from a PNG's IHDR chunk. */
const pngSize = (buf) => `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;

test('manifest가 링크되고 유효한 JSON이며, 아이콘 파일이 실제로 있다', async ({ page, request }) => {
  await page.goto('/');
  const manifestUrl = new URL(await page.locator('link[rel=manifest]').getAttribute('href'), page.url());
  const res = await request.get(manifestUrl.href);
  expect(res.ok()).toBe(true);
  const m = JSON.parse(await res.text());
  expect(m).toMatchObject({ name: '드로잉 코치', start_url: './', scope: './', display: 'standalone' });
  const tokens = readFileSync('css/tokens.css', 'utf8');
  const [surface, bg] = ['--c-surface', '--c-bg'].map((v) => tokens.match(new RegExp(`${v}: (#\\w+)`))[1].toLowerCase());
  expect([m.theme_color.toLowerCase(), m.background_color.toLowerCase()]).toEqual([surface, bg]); // 헤더 색, 스플래시 바탕
  expect(m.icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);

  const apple = await page.locator('link[rel=apple-touch-icon]').getAttribute('href');
  for (const [src, sizes, base] of [...m.icons.map((i) => [i.src, i.sizes, manifestUrl]), [apple, '180x180', page.url()]]) {
    const icon = await request.get(new URL(src, base).href);
    expect(icon.ok(), src).toBe(true);
    expect(pngSize(await icon.body()), src).toBe(sizes);
  }
});

test('sw.js 캐시 목록에 앱 셸 파일(js·css)이 빠짐없이 있다', () => {
  const sw = readFileSync('sw.js', 'utf8');
  const files = ['css/style.css', 'css/tokens.css', 'fonts/fonts.css', ...readdirSync('js', { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)];
  for (const f of files) expect(sw, `sw.js SHELL에 '${f}'를 넣고 VERSION을 올리세요`).toContain(`'${f}'`);
});

test('서비스 워커가 페이지를 제어하고, 오프라인에서 새로고침해도 앱 셸이 뜬다', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('내 손의 것');
  await swControlled(page);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('내 손의 것');
  await page.goto('/#/projects'); // same document: hash route only
  await expect(page.getByRole('heading', { name: /작업대/ })).toBeVisible();
  await page.goto('/index.html#/projects'); // full navigation to a URL that isn't precached → falls back to ./
  await expect(page.getByRole('heading', { name: /작업대/ })).toBeVisible();
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: /어서 와요/ })).toBeVisible();
});

test('SW가 켜져 있어도 LLM 요청과 POST·다른 출처 요청은 SW를 거치지 않는다', async ({ page, browserName }) => {
  // Playwright WebKit shows no network events / page.route for SW-controlled pages at all, so this
  // can't be observed there (a real cross-origin round trip with the SW on does work in WebKit).
  test.skip(browserName === 'webkit', 'Playwright WebKit은 SW가 제어하는 페이지의 요청을 관찰할 수 없음');
  const calls = await mockLLM(page);
  await page.goto('/');
  await swControlled(page);
  // control: same-origin GET does go through the SW, so the `false` checks below mean something
  expect((await page.reload()).fromServiceWorker()).toBe(true);

  // the connection test (cross-origin POST with the API key) must reach the page.route mock directly
  await addConnection(page);
  const llm = page.waitForResponse(/api\.openai\.com/);
  await page.getByRole('button', { name: '연결 테스트' }).click();
  expect((await llm).fromServiceWorker()).toBe(false);
  await expect(page.locator('.conn .status.ok')).toBeVisible();
  expect(calls).toHaveLength(1);
  // and nothing but our own shell files ever lands in Cache Storage
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) =>
    (await (await caches.open(name)).keys()).map((r) => `${name} ${r.url}`)))).flat());
  expect(cached.length).toBeGreaterThan(0);
  for (const entry of cached) expect(entry).toMatch(new RegExp(`^drawing-coach-\\S+ ${new URL(page.url()).origin}/`));

  // each guard on its own: same-origin POST, cross-origin GET
  await page.route('https://other.example/**', (r) => r.fulfill({ body: 'ok', headers: { 'Access-Control-Allow-Origin': '*' } }));
  for (const [url, method] of [['manifest.webmanifest', 'POST'], ['https://other.example/x', 'GET']]) {
    const res = page.waitForResponse((r) => r.url().includes(url) && r.request().method() === method);
    await page.evaluate(([url, method]) => fetch(url, { method }), [url, method]);
    expect((await res).fromServiceWorker(), `${method} ${url}`).toBe(false);
  }
});

test('데이터 화면: 브라우저에선 "홈 화면에 추가" 팁, 홈 화면 앱(iOS standalone)에선 숨김', async ({ page }) => {
  await page.goto('/#/data');
  await expect(page.locator('#install-tip')).toContainText('홈 화면에 추가');
  // home screen app on iOS, where persistent storage is usually granted
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
    StorageManager.prototype.persisted = async () => true;
  });
  await page.reload();
  const storage = page.locator('section', { has: page.getByRole('heading', { name: '저장 공간' }) });
  await expect(storage).toContainText('영구 저장이 켜져 있어요');
  await expect(page.locator('#install-tip')).toHaveCount(0);
  await expect(storage).not.toContainText('false');
});
