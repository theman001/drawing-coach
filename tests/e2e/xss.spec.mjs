import { addConnection, createProject, mockLLM, uploadRefs, expect, test } from './helpers.mjs';

const EVIL = [
  '# 해부 결과',
  '<img src=x onerror="window.__xss=1">',
  '<script>window.__xss=2</script>',
  '**굵게** [링크](javascript:window.__xss=3) <a href="javascript:window.__xss=4">a</a>',
  '<svg onload="window.__xss=5"></svg> <iframe src="javascript:window.__xss=6"></iframe>',
  '| 항목 | 규칙 |',
  '|---|---|',
  '| <img src=y onerror=window.__xss=7> | `<b>코드</b>` |',
  '> <style>body{display:none}</style> 인용',
].join('\n');

test('AI 응답 속 HTML·스크립트는 실행되지 않고 글자 그대로 보인다', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await mockLLM(page, () => EVIL);
  await addConnection(page);
  const id = await createProject(page, 'XSS');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();

  const out = page.locator('.record .md');
  await expect(out).toContainText('<img src=x onerror="window.__xss=1">');
  await expect(out).toContainText('<script>window.__xss=2</script>');
  await expect(out.locator('img, script, a, svg, iframe, style')).toHaveCount(0);
  await expect(out.locator('h3')).toHaveText('해부 결과');
  await expect(out.locator('strong')).toHaveText('굵게');
  await expect(out.locator('table td code')).toHaveText('<b>코드</b>');
  await expect(out.locator('blockquote')).toContainText('<style>');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  expect(errors).toEqual([]);

  // using it as the style sheet keeps it as plain text in a textarea
  await page.getByRole('button', { name: /스타일 시트로 사용/ }).click();
  await expect(page.locator('#style-sheet')).toHaveValue(/<script>/);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test('사용자 입력(프로젝트 이름·연결 이름)도 글자 그대로 보인다', async ({ page }) => {
  const evil = '<img src=x onerror="window.__xss=9">';
  await addConnection(page, { name: evil });
  await expect(page.locator('.conn-name')).toHaveText(evil);
  await createProject(page, evil, evil);
  await expect(page.locator('.project-head h1')).toHaveText(evil);
  await page.goto('/#/projects');
  await expect(page.locator('.project-card h3')).toHaveText(evil);
  await expect(page.locator('.project-card img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test('CSP 메타 태그와 no-referrer가 걸려 있다', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  for (const d of ["script-src 'self'", "object-src 'none'", "base-uri 'none'", "img-src 'self' blob: data:", "connect-src 'self' https: http://localhost:* http://127.0.0.1:*;"])
    expect(csp).toContain(d);
  expect(csp).not.toContain('unsafe-inline');
  expect(csp).not.toContain('unsafe-eval');
  // plain http to anything but this device is refused by the CSP itself (an API key must not travel in clear text)
  const blocked = await page.evaluate(() => new Promise((ok) => {
    document.addEventListener('securitypolicyviolation', (e) => ok(e.blockedURI), { once: true });
    fetch('http://192.168.0.10:11434/v1/chat/completions', { method: 'POST' }).catch(() => {});
  }));
  expect(blocked).toContain('192.168.0.10');
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  // no inline scripts or on* handler attributes in the shell
  expect(await page.locator('script:not([src])').count()).toBe(0);
  expect(await page.evaluate(() => [...document.querySelectorAll('*')].some((el) => [...el.attributes].some((a) => a.name.startsWith('on'))))).toBe(false);
});
