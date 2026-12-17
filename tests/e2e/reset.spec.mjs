// 초기화 3종: 전체 / API(연결만) / 프로젝트(프로젝트·이미지·기록만). 모두 확인창 + "초기화" 입력.
import { addConnection, countRows, createProject, mockLLM, uploadRefs, expect, test } from './helpers.mjs';

async function seed(page) {
  await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '초기화 프로젝트');
  await uploadRefs(page, id, 2);
  await page.goto('/#/data');
  expect(await countRows(page, 'connections')).toBe(1);
  expect(await countRows(page, 'projects')).toBe(1);
  expect(await countRows(page, 'images')).toBe(2);
}
const confirmWith = (page, typed) => {
  const answers = [undefined, typed]; // confirm → accept, prompt → typed
  const onDialog = (d) => d.accept(answers.shift());
  page.on('dialog', onDialog);
  return () => page.off('dialog', onDialog);
};
const defaultConn = (page) => page.evaluate(() => new Promise((ok) => { indexedDB.open('drawing-coach').onsuccess = (e) => { e.target.result.transaction('meta').objectStore('meta').get('defaultConnectionId').onsuccess = (r) => ok(r.target.result?.value ?? null); }; }));

test('API 초기화: 연결만 모두 지우고 프로젝트·이미지는 남긴다 (기본 연결 표시도 지운다)', async ({ page }) => {
  await seed(page);
  const off = confirmWith(page, '초기화');
  await page.click('#reset-api');
  await expect(page).toHaveURL(/#\/settings$/);
  off();
  expect(await countRows(page, 'connections')).toBe(0);
  expect(await defaultConn(page)).toBeNull();
  expect(await countRows(page, 'projects')).toBe(1);
  expect(await countRows(page, 'images')).toBe(2);
  await expect(page.locator('#coach-chip-text')).toContainText('코치 미연결');
  await page.goto('/#/projects'); // 프로젝트는 그대로 열린다
  await expect(page.locator('.project-card, .card', { hasText: '초기화 프로젝트' }).first()).toBeVisible();
});

test('프로젝트 초기화: 프로젝트·이미지·기록만 지우고 연결은 남긴다', async ({ page }) => {
  await seed(page);
  const off = confirmWith(page, '초기화');
  await page.click('#reset-projects');
  await expect(page).toHaveURL(/#\/projects$/);
  off();
  expect(await countRows(page, 'projects')).toBe(0);
  expect(await countRows(page, 'images')).toBe(0);
  expect(await countRows(page, 'records')).toBe(0);
  expect(await countRows(page, 'connections')).toBe(1);
});

test('초기화는 입력이 틀리면 취소되고, 지울 게 없으면 확인창 없이 알려 준다', async ({ page }) => {
  await seed(page);
  const off = confirmWith(page, '아니요');
  await page.click('#reset-api');
  await expect(page.locator('.toast', { hasText: '취소했어요' })).toBeVisible();
  off();
  expect(await countRows(page, 'connections')).toBe(1);

  const off2 = confirmWith(page, '초기화');
  await page.click('#reset-all');
  await expect(page).toHaveURL(/#\/settings$/);
  off2();
  expect(await countRows(page, 'projects')).toBe(0);
  await page.goto('/#/data');
  let dialogs = 0;
  page.on('dialog', (d) => { dialogs++; d.dismiss(); });
  await page.click('#reset-projects');
  await expect(page.locator('.toast', { hasText: '지울 게 아직 없어요' })).toBeVisible();
  await page.click('#reset-api');
  expect(dialogs).toBe(0);
});
