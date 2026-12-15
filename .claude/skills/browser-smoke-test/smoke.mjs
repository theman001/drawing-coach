#!/usr/bin/env node
// Browser smoke test: real static server + real fake LLM server (CORS included),
// walks the main flow once, then screenshots key screens on iPad / mobile / desktop, light + dark.
//
//   node .claude/skills/browser-smoke-test/smoke.mjs [--out screenshots] [--headed] [--browser chromium|webkit]
//   --browser webkit: Safari engine with touch + mobile viewport emulation, files prefixed webkit-
//
// Exit code 1 on any console error, page error or failed step.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from '@playwright/test';
import { startStatic } from '../../../scripts/serve.mjs';
import { startFakeLLM } from '../../../tests/fake-llm.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const OUT = arg('--out', 'screenshots');
const BROWSER = arg('--browser', 'chromium');
if (!['chromium', 'webkit'].includes(BROWSER)) throw new Error(`--browser chromium|webkit (got ${BROWSER})`);
const PREFIX = BROWSER === 'webkit' ? 'webkit-' : '';
const PORT = Number(process.env.SMOKE_PORT) || 4183; // app on PORT, fake LLM on PORT + 1
const APP = `http://127.0.0.1:${PORT}`;
const FAKE = `http://127.0.0.1:${PORT + 1}/v1`;
const VIEWPORTS = {
  'ipad-1024x1366': { width: 1024, height: 1366 },
  'ipad-820x1180': { width: 820, height: 1180 },
  'mobile-390x844': { width: 390, height: 844 },
  'desktop-1440x900': { width: 1440, height: 900 },
};

const servers = [await startStatic(PORT), await startFakeLLM(PORT + 1)];
const headless = !process.argv.includes('--headed');
const viewport = VIEWPORTS['desktop-1440x900'];
// Plain WebKit contexts act like Safari Private Browsing (IndexedDB refuses Blobs),
// so WebKit gets a throwaway persistent profile = a normal Safari tab.
const profile = BROWSER === 'webkit' && await mkdtemp(join(tmpdir(), 'drawing-coach-smoke-'));
const browser = profile
  ? await webkit.launchPersistentContext(profile, { headless, viewport, isMobile: true, hasTouch: true })
  : await chromium.launch({ headless });
const page = profile ? browser.pages()[0] : await browser.newPage({ viewport });
const problems = [];
// WebKit: page.screenshot injects its own <style>, which the app's CSP (rightly) refuses. Ignore only that.
let shooting = false;
const shot = async (file) => { shooting = true; await page.screenshot({ path: join(OUT, `${PREFIX}${file}`), fullPage: true }); shooting = false; };
page.on('console', (m) => m.type() === 'error' && !(shooting && /^Refused to apply a stylesheet/.test(m.text())) && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('dialog', (d) => d.accept());

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};

/** Little character portraits drawn on a canvas, as PNG upload payloads. */
async function drawings(count, seed = 0) {
  const urls = await page.evaluate(({ count, seed }) => Array.from({ length: count }, (_, i) => {
    const hue = (seed + i) * 53 % 360;
    const c = Object.assign(document.createElement('canvas'), { width: 900, height: 1200 });
    const x = c.getContext('2d');
    x.fillStyle = `hsl(${hue} 60% 90%)`; x.fillRect(0, 0, 900, 1200);
    x.lineWidth = 14; x.strokeStyle = '#3a2a2a';
    x.fillStyle = `hsl(${hue + 20} 70% 70%)`; x.beginPath(); x.ellipse(450, 1050, 300, 260, 0, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = '#ffe9d9'; x.beginPath(); x.arc(450, 520, 280, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = `hsl(${hue} 45% 35%)`; x.beginPath(); x.arc(450, 450, 300, Math.PI, 0); x.fill(); x.stroke();
    x.fillStyle = '#3a2a2a';
    for (const ex of [350, 550]) { x.beginPath(); x.ellipse(ex, 560, 34, 50, 0, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = '#fff'; for (const ex of [362, 562]) { x.beginPath(); x.arc(ex, 540, 12, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = 'hsl(350 80% 80%)'; for (const ex of [300, 600]) { x.beginPath(); x.ellipse(ex, 650, 40, 22, 0, 0, Math.PI * 2); x.fill(); }
    x.lineWidth = 8; x.beginPath(); x.arc(450, 660, 40, 0.2, Math.PI - 0.2); x.stroke();
    return c.toDataURL('image/png');
  }), { count, seed });
  return urls.map((u, i) => ({ name: `drawing-${seed}-${i}.png`, mimeType: 'image/png', buffer: Buffer.from(u.split(',')[1], 'base64') }));
}

let projectId;
try {
  await step('첫 접속 → 홈 → 설정 + 환영 카드', async () => {
    await page.goto(APP);
    await page.locator('#start-cta').waitFor();
    await page.click('#start-cta');
    await page.waitForURL(/#\/settings$/);
    await page.getByRole('heading', { name: /어서 와요/ }).waitFor();
    await mkdir(OUT, { recursive: true });
    await shot('desktop-1440x900-welcome.png');
  });
  await step('OpenAI 형식 연결 등록 + 연결 테스트 (가짜 서버, 실제 CORS)', async () => {
    await page.locator('#conn-provider label:has(input[value="openai"])').click();
    await page.fill('#conn-name', '내 코치');
    await page.fill('#conn-key', 'fake-key-12345');
    await page.fill('#conn-base', FAKE);
    await page.click('#conn-form button[type=submit]');
    await page.getByRole('button', { name: '연결 테스트' }).click();
    await page.locator('.conn .status.ok').waitFor();
  });
  await step('프로젝트 생성 + 레퍼런스 4장', async () => {
    await page.goto(`${APP}/#/projects`);
    await page.getByRole('button', { name: '새 프로젝트' }).first().click(); // 모달
    await page.fill('#new-project-name', '파스텔 동화풍 캐릭터');
    await page.fill('#new-project-goal', '이 그림체로 내 오리지널 캐릭터 일러스트를 완성하기');
    await page.click('#new-project-form button[type=submit]');
    await page.waitForURL(/#\/project\/[\w-]+\/1$/);
    projectId = page.url().match(/project\/([\w-]+)\//)[1];
    await page.setInputFiles('.dropzone input[type=file]', await drawings(4));
    await page.locator('.thumb-wrap').nth(3).waitFor();
    await page.fill('#project-style', '굵은 외곽선, 2단 셀 음영, 채도 낮은 파스텔 톤, 큰 눈');
    await page.getByRole('button', { name: '저장', exact: true }).click();
  });
  await step('2단계 해부 → 스타일 시트로 사용', async () => {
    await page.goto(`${APP}/#/project/${projectId}/2`);
    await page.getByRole('button', { name: /그림체 해부하기/ }).click();
    await page.locator('.record table').waitFor();
    await page.getByRole('button', { name: /스타일 시트로 사용/ }).click();
    await page.locator('.step-pill.done').nth(1).waitFor();
  });
  await step('3단계 모작 피드백', async () => {
    await page.goto(`${APP}/#/project/${projectId}/3`);
    await page.setInputFiles('.dropzone input[type=file]', await drawings(1, 7));
    await page.fill('#copy-memo', '눈꼬리 각도가 어려웠어요');
    await page.getByRole('button', { name: /모작 피드백 받기/ }).click();
    await page.locator('.record').waitFor();
    await page.check('#step-done');
  });
  await step('4단계 연습 그림 만들기 (지시문 → 이미지, 가짜 서버)', async () => {
    await page.goto(`${APP}/#/project/${projectId}/4`);
    await page.fill('#drill-focus', '손 비율');
    await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
    await page.locator('.record[data-kind=practiceImage] img').waitFor();
  });
  await step('5단계 적용 규칙 + 채점', async () => {
    await page.goto(`${APP}/#/project/${projectId}/5`);
    await page.fill('#vary-subject', '고양이');
    await page.getByRole('button', { name: /적용 규칙 받기/ }).click();
    await page.locator('.record').waitFor();
    await page.fill('#vary-subject', '고양이');
    await page.setInputFiles('.dropzone input[type=file]', await drawings(1, 3));
    await page.getByRole('button', { name: /일치도 채점 받기/ }).click();
    await page.locator('.record .badge.ok').waitFor();
  });

  await step('토스트 자동 사라짐', () => page.waitForFunction(() => !document.querySelector('#toasts').children.length, null, { timeout: 10_000 }));

  const screens = { home: '#/', settings: '#/settings', projects: '#/projects', step1: `#/project/${projectId}/1`, step2: `#/project/${projectId}/2`, step3: `#/project/${projectId}/3`, step4: `#/project/${projectId}/4`, step5: `#/project/${projectId}/5`, data: '#/data' };
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
      if (scheme === 'dark' && vpName !== 'ipad-1024x1366' && vpName !== 'mobile-390x844') continue;
      await step(`스크린샷 ${vpName} ${scheme}`, async () => {
        await page.setViewportSize(vp);
        for (const [name, hash] of Object.entries(screens)) {
          await page.goto(`${APP}/${hash}`);
          await page.locator('main > *').first().waitFor();
          // blob: images decode async (WebKit is slower): shoot only once every <img> has loaded
          await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 5000 });
          await page.waitForTimeout(150);
          // layout check: nothing may overflow the viewport horizontally
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (overflow > 1) problems.push(`${vpName}/${name}: 가로 넘침 ${overflow}px`);
          await shot(`${vpName}-${scheme}-${name}.png`);
        }
      });
    }
  }
} catch (e) {
  problems.push(`step failed: ${e.message.split('\n')[0]}`);
  console.log('FAILED');
} finally {
  await browser.close();
  if (profile) await rm(profile, { recursive: true, force: true });
  servers.forEach((s) => s.close());
}

if (problems.length) {
  console.error(`\n✗ ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`\n✓ smoke test passed · screenshots in ${OUT}/`);
