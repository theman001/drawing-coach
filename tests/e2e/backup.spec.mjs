import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addConnection, countRows, createProject, KEY, mockLLM, uploadRefs } from './helpers.mjs';

async function download(page, click) {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  const path = await dl.path();
  return { path, json: JSON.parse(await readFile(path, 'utf8')), name: dl.suggestedFilename() };
}

test('백업 내보내기 → 전체 초기화 → 불러오기 왕복', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page, { name: '백업용 GPT' });
  const id = await createProject(page, '백업 프로젝트', '왕복 테스트');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await page.getByRole('button', { name: /스타일 시트로 사용/ }).click();
  await expect(page.locator('#style-sheet')).toHaveValue(/외곽선/);

  // storage panel
  await page.goto('/#/data');
  await expect(page.locator('main')).toContainText('프로젝트 1개 · 이미지 2장 · AI 기록 1개 · 연결 1개');
  await expect(page.locator('main')).toContainText('사용 중');

  // export without keys (default)
  const plain = await download(page, () => page.click('#backup-export'));
  expect(plain.name).toMatch(/^drawing-coach-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(plain.json).toMatchObject({ app: 'drawing-coach', version: 1, includesKeys: false });
  expect(plain.json.connections[0].apiKey).toBe('');
  expect(JSON.stringify(plain.json)).not.toContain(KEY);
  expect(plain.json.images).toHaveLength(2);
  expect(plain.json.images[0].dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  expect(plain.json.records[0].prompt).toContain('분해해 줘'); // kept for "다시 받기"

  // export with keys (asks first)
  await page.check('#backup-include-keys');
  page.once('dialog', (d) => d.accept());
  const withKeys = await download(page, () => page.click('#backup-export'));
  expect(withKeys.json.connections[0].apiKey).toBe(KEY);

  // reset: confirm + typed "초기화"
  const answers = [undefined, '초기화'];
  const onDialog = (d) => d.accept(answers.shift());
  page.on('dialog', onDialog);
  await page.click('#reset-all');
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole('heading', { name: /어서 와요/ })).toBeVisible();
  page.off('dialog', onDialog);
  expect(await countRows(page, 'images')).toBe(0);
  expect(await countRows(page, 'projects')).toBe(0);

  // import the key-less backup
  await page.goto('/#/data');
  let summary = '';
  page.once('dialog', (d) => { summary = d.message(); d.accept(); });
  await page.setInputFiles('#backup-import', plain.path);
  await expect(page).toHaveURL(/#\/projects$/);
  expect(summary).toContain('프로젝트 1개, 이미지 2장, AI 기록 1개, 연결 1개');
  await expect(page.locator('.toast', { hasText: '키를 다시 넣어 주세요' })).toBeVisible();
  await expect(page.locator('.project-card')).toContainText('백업 프로젝트');
  await expect(page.locator('.project-card .cover img')).toBeVisible();
  expect(await countRows(page, 'images')).toBe(2);
  await page.goto(`/#/project/${id}/2`);
  await expect(page.locator('#style-sheet')).toHaveValue(/외곽선/);
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record .thumb')).toHaveCount(2);
  await expect(page.locator('.record').getByRole('button', { name: /다시 받기/ })).toBeVisible();
  await page.goto('/#/settings');
  await expect(page.locator('.conn-name')).toHaveText('백업용 GPT');
  await expect(page.locator('.conn-key')).toHaveText('(없음)');
});

const bad = (obj) => ({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)) });
const base = { app: 'drawing-coach', version: 1, connections: [], projects: [{ id: 'p1', name: 'x' }], records: [] };

for (const [name, file, msg] of [
  ['JSON 아님', bad('not json {'), 'JSON 형식이 아니에요'],
  ['다른 앱', bad({ ...base, app: 'other' }), '드로잉 코치 백업'],
  ['data:image/가 아닌 이미지', bad({ ...base, images: [{ id: 'i1', projectId: 'p1', step: 1, kind: 'ref', dataUrl: 'javascript:alert(1)' }] }), 'data:image/'],
  ['SVG 이미지', bad({ ...base, images: [{ id: 'i1', projectId: 'p1', step: 1, kind: 'ref', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }] }), 'data:image/'],
]) {
  test(`잘못된 백업은 거절: ${name}`, async ({ page }) => {
    await page.goto('/#/data');
    page.on('dialog', (d) => { throw new Error(`should not ask: ${d.message()}`); });
    await page.setInputFiles('#backup-import', file);
    await expect(page.locator('.status.error')).toContainText(msg);
    await expect(page).toHaveURL(/#\/data$/);
  });
}
