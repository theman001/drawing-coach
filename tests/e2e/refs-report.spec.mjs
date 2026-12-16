// 레퍼런스 보충(모작 원본 5장 미만이면 AI가 채움)과 6단계 성장 기록(화면 + HTML 다운로드)
import { addConnection, countRows, createProject, makeImages, mockLLM, uploadRefs, expect, test } from './helpers.mjs';

const SHEET = '| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 |';

async function ready(page, refs = 2) {
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, '보충 프로젝트', '동화풍 캐릭터');
  await uploadRefs(page, id, refs);
  await page.goto(`/#/project/${id}/2`);
  await page.fill('#style-sheet', SHEET);
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();
  return id;
}

test('레퍼런스 보충: 꺼 두면 그냥 넘어가고, 켜면 3단계로 넘어갈 때 모자란 3장을 AI가 채운다', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page, 2);
  await expect(page.locator('#fill-refs')).not.toBeChecked();
  const before = calls.length;
  await page.getByRole('link', { name: /3단계 모작으로/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/3$`));
  expect(calls.length).toBe(before); // 꺼져 있으면 AI를 부르지 않는다
  await expect(page.locator('.choice')).toHaveCount(2);

  await page.goto(`/#/project/${id}/2`);
  await page.check('#fill-refs');
  await expect(page.locator('.toast', { hasText: '켰어요' })).toBeVisible();
  await page.getByRole('link', { name: /3단계 모작으로/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/3$`));
  await expect(page.locator('.choice')).toHaveCount(5);
  await expect(page.locator('.choice .ai-tag')).toHaveCount(3);
  const added = calls.slice(before);
  expect(added.filter((c) => /\/images\/generations/.test(c.url))).toHaveLength(3);
  expect(added.filter((c) => /\/responses|\/chat\/completions/.test(c.url))).toHaveLength(1); // 지시문 한 번에 3개
  expect(JSON.stringify(added[0].body)).toContain('3장');
  expect(JSON.stringify(added.slice(1).map((c) => c.body.prompt))).toContain('character study number 2'); // 서로 다른 지시문
  await expect(page.locator('.thumb-wrap .ai-tag')).toHaveCount(3);
  expect(await countRows(page, 'images')).toBe(5);

  // 이미 5장이면 다시 부르지 않는다
  const n = calls.length;
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('link', { name: /3단계 모작으로/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/3$`));
  expect(calls.length).toBe(n);
});

test('레퍼런스 보충: 레퍼런스가 이미 5장이면 옵션이 보이지 않는다', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  await page.goto('/#/settings');
  const id = await createProject(page, '다섯 장', '');
  await uploadRefs(page, id, 5);
  await page.goto(`/#/project/${id}/2`);
  await expect(page.locator('#fill-refs')).toHaveCount(0);
});

test('성장 기록: 영역(레퍼런스·AI 생성·내 그림)이 나뉘어 보이고 HTML 한 파일로 내려받는다', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page, 5);
  await page.goto(`/#/project/${id}/3`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: /모작 피드백 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await page.goto(`/#/project/${id}/4`);
  await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  expect(calls.length).toBeGreaterThan(2);

  await page.goto(`/#/project/${id}/6`);
  await page.getByRole('link', { name: '성장 기록 보기' }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/report$`));
  const report = page.locator('.report');
  await expect(report.locator('h1')).toContainText('보충 프로젝트');
  await expect(report.locator('.rp-fig.rp-ref')).toHaveCount(5 + 1); // 1단계 5장 + 모작 원본 1장
  await expect(report.locator('.rp-fig.rp-mine')).toHaveCount(1);
  await expect(report.locator('.rp-fig.rp-ai')).toHaveCount(1);
  await expect(report.locator('.rp-score')).toContainText('6/10');
  await expect(report.locator('.rp-fix')).toContainText('외곽선만 1.5배 굵게');
  await expect(report.locator('.rp-step h2')).toContainText(['1. 수집', '2. 해부', '3. 모작', '4. 드릴', '5. 변주', '6. 자기화']);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /다운로드/ }).click()]);
  expect(download.suggestedFilename()).toBe('보충-프로젝트-성장기록.html');
  const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  expect(html).not.toContain('blob:'); // 그림은 모두 문서 안에 들어 있다
  expect(html.match(/src="data:image\/jpeg;base64,/g)).toHaveLength(8);
  expect(html).not.toMatch(/<script|onclick|<link|https?:\/\/(?!www\.w3\.org)/); // 외부 자원 없음
  // 내려받은 파일을 다시 열어도 같은 구조 (>가 &gt;로 깨진 CSS 없이)
  const parsed = await page.evaluate((src) => {
    const d = new DOMParser().parseFromString(src, 'text/html');
    return { figs: d.querySelectorAll('.rp-fig').length, mine: d.querySelectorAll('.rp-fig.rp-mine').length, css: d.querySelector('style').textContent };
  }, html);
  expect(parsed.figs).toBe(8);
  expect(parsed.mine).toBe(1);
  expect(parsed.css).toContain('.rp-fig.rp-mine');
  expect(parsed.css).not.toContain('&gt;');
});

test('성장 기록 다운로드: 프로젝트명·목표·시트·AI 답장 속 HTML은 글자일 뿐이고, 파일 이름의 위험 문자는 빠지며, 파일에 CSP가 있다', async ({ page }) => {
  const evil = '"><img src=x onerror=alert(1)></title><script>alert(2)</script>';
  await mockLLM(page, () => `${evil}\n\n점수: 7/10\n다음에 고칠 것: ${evil}`);
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, `‮gpj.${evil}/..\\x`, evil);
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await page.fill('#style-sheet', evil);
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();
  await page.goto(`/#/project/${id}/3`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: /모작 피드백 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await page.goto(`/#/project/${id}/report`);
  await expect(page.locator('.report h1')).toContainText('<script>'); // 글자로 보인다
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /다운로드/ }).click()]);
  const name = download.suggestedFilename();
  expect(name).toMatch(/\.html$/);
  expect(name).not.toMatch(/[\\/:*?"<>|‪-‮⁦-⁩]/);
  const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  expect(html).toContain("Content-Security-Policy");
  const dom = await page.evaluate((src) => {
    const d = new DOMParser().parseFromString(src, 'text/html');
    return { scripts: d.querySelectorAll('script').length, handlers: [...d.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length,
      badImgs: [...d.querySelectorAll('img')].filter((i) => !i.src.startsWith('data:image/')).length, title: d.title, h1: d.querySelector('h1').textContent };
  }, html);
  expect(dom.scripts).toBe(0);
  expect(dom.handlers).toBe(0);
  expect(dom.badImgs).toBe(0);
  expect(dom.title).toContain('<script>'); // <title> 안에서도 글자
  expect(dom.h1).toContain('<script>');
});

test('성장 기록 압축: 그림 크기를 고르면 파일이 작아지고 그림 해상도가 그 크기 이하이며, 기본은 균형이다', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '압축', '');
  await page.goto(`/#/project/${id}/1`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 2, { w: 2400, h: 1800 })); // 저장될 때 긴 변 1568px로 줄어든다
  await expect(page.locator('.thumb-wrap')).toHaveCount(2);
  await page.goto(`/#/project/${id}/report`);
  await expect(page.locator('#report-size')).toHaveValue('balanced');
  const sizes = {};
  for (const level of ['original', 'balanced', 'small']) {
    await page.selectOption('#report-size', level);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /다운로드/ }).click()]);
    const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
    const dims = await page.evaluate(async (src) => {
      const d = new DOMParser().parseFromString(src, 'text/html');
      const out = [];
      for (const im of d.querySelectorAll('img')) { const x = new Image(); x.src = im.src; await x.decode(); out.push(Math.max(x.naturalWidth, x.naturalHeight)); }
      return out;
    }, html);
    sizes[level] = { bytes: html.length, side: Math.max(...dims) };
    await expect(page.locator('.toast', { hasText: 'MB' }).last()).toBeVisible();
  }
  expect(sizes.original.side).toBe(1568);
  expect(sizes.balanced.side).toBeLessThanOrEqual(1000);
  expect(sizes.small.side).toBeLessThanOrEqual(640);
  expect(sizes.balanced.bytes).toBeLessThan(sizes.original.bytes);
  expect(sizes.small.bytes).toBeLessThan(sizes.balanced.bytes);
});
