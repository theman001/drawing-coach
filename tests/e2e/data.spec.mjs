import { expect, test } from './helpers.mjs';

test('좁은 화면에서도 통계 라벨이 한 줄로 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/#/data');
  const label = page.locator('.stat span', { hasText: '프로젝트' });
  const lh = await label.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || el.getBoundingClientRect().height);
  expect((await label.boundingBox()).height).toBeLessThan(lh * 1.6);
});
