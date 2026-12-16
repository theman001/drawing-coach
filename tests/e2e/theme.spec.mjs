// 화면 모드 버튼: 시스템(기본) → 라이트 → 다크 → 시스템. 직접 고르면 시스템 설정보다 우선하고 새로고침해도 남는다.
import { expect, test } from './helpers.mjs';

const bg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme ?? null);

test('기본은 시스템 설정을 따르고, 버튼으로 라이트·다크·시스템을 돌린다 (시스템이 다크여도 라이트를 고를 수 있다)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/projects');
  const btn = page.locator('#theme-toggle');
  expect(await theme(page)).toBeNull();
  await expect(btn).toHaveAttribute('aria-label', /시스템 설정/);
  const dark = await bg(page);

  await btn.click(); // → 라이트
  expect(await theme(page)).toBe('light');
  await expect(btn).toHaveAttribute('aria-label', /라이트/);
  const light = await bg(page);
  expect(light).not.toBe(dark);

  await page.reload(); // 고른 값은 남는다
  expect(await theme(page)).toBe('light');
  expect(await bg(page)).toBe(light);

  await page.locator('#theme-toggle').click(); // → 다크
  expect(await theme(page)).toBe('dark');
  expect(await bg(page)).toBe(dark);

  await page.emulateMedia({ colorScheme: 'light' }); // 시스템이 라이트여도 다크를 고정한다
  expect(await bg(page)).toBe(dark);

  await page.locator('#theme-toggle').click(); // → 시스템 (저장값 삭제)
  expect(await theme(page)).toBeNull();
  expect(await bg(page)).toBe(light); // 시스템이 라이트
  await page.reload();
  expect(await theme(page)).toBeNull();
});
