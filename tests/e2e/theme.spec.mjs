// 화면 모드 버튼: 처음엔 시스템 설정이 정한 모드로 열리고, 버튼은 라이트 ↔ 다크만 바꾼다. 고른 값은 시스템 설정보다 우선하고 새로고침해도 남는다.
import { expect, test } from './helpers.mjs';

const bg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme ?? null);

for (const system of ['dark', 'light']) {
  test(`시스템이 ${system}이면 그 모드로 열리고, 버튼은 반대 모드로 바꾸며 새로고침·시스템 변경에도 유지된다`, async ({ page }) => {
    const other = system === 'dark' ? 'light' : 'dark';
    await page.emulateMedia({ colorScheme: system });
    await page.goto('/#/projects');
    const btn = page.locator('#theme-toggle');
    expect(await theme(page)).toBeNull(); // 고르기 전엔 저장값이 없다
    await expect(btn).toHaveAttribute('aria-label', system === 'dark' ? /다크.*라이트로/ : /라이트.*다크로/);
    const first = await bg(page);

    await btn.click();
    expect(await theme(page)).toBe(other);
    await expect(btn).toHaveAttribute('aria-label', system === 'dark' ? /라이트.*다크로/ : /다크.*라이트로/);
    const second = await bg(page);
    expect(second).not.toBe(first);

    await page.reload();
    expect(await theme(page)).toBe(other);
    expect(await bg(page)).toBe(second);
    await page.emulateMedia({ colorScheme: other === 'dark' ? 'light' : 'dark' }); // 시스템이 바뀌어도 고른 모드가 우선
    expect(await bg(page)).toBe(second);

    await page.locator('#theme-toggle').click(); // 다시 누르면 원래 모드
    expect(await theme(page)).toBe(system);
    expect(await bg(page)).toBe(first);
  });
}

test('고르기 전에 시스템 설정이 바뀌면 화면과 버튼 표시가 따라간다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#/projects');
  await expect(page.locator('#theme-toggle')).toHaveAttribute('aria-label', /라이트/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('#theme-toggle')).toHaveAttribute('aria-label', /다크/);
  expect(await theme(page)).toBeNull();
});
