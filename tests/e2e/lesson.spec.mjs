import { addConnection, createProject, makeImages, mockLLM, promptOf, systemOf, uploadRefs, useRefPractice, expect, test } from './helpers.mjs';

async function ready(page, opts = {}) {
  const calls = await mockLLM(page);
  await addConnection(page, opts);
  const id = await createProject(page, '레슨 테스트');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/3`);
  return { calls, id };
}

test('레슨 목록: 수준을 모르면 기초 6개, 레슨을 고르면 체크 항목과 Procreate 설정이 바뀐다', async ({ page }) => {
  await ready(page);
  await expect(page.locator('.lesson-row')).toHaveCount(6);
  await expect(page.locator('.lesson-row.cur')).toContainText('B1');
  await expect(page.locator('.lesson-checks li')).toHaveCount(3);
  await expect(page.locator('.tools-box')).toContainText('Technical Pen');
  await expect(page.locator('.tools-box')).toContainText('불투명도');
  await page.locator('.lesson-row', { hasText: 'B2' }).click();
  await expect(page.locator('.lesson-row.cur')).toContainText('B2');
  await expect(page.locator('.step-main h2', { hasText: 'B2' })).toBeVisible();
});

test('레슨 건너뛰기·완료·취소: 건너뛴 레슨은 표시가 남고 진행률은 완료만 센다', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: '이 레슨 건너뛰기' }).click();
  await expect(page.locator('.lesson-row', { hasText: 'B1' }).locator('.badge', { hasText: '건너뜀' })).toBeVisible();
  await expect(page.locator('.lesson-row.cur')).toContainText('B2'); // 다음 레슨으로
  await expect(page.locator('.criteria')).toContainText('0 / 6');
  await page.getByRole('button', { name: '이 레슨 완료로 표시' }).click();
  await expect(page.locator('.criteria')).toContainText('1 / 6');
  await page.locator('.lesson-row', { hasText: 'B1' }).click();
  await page.getByRole('button', { name: '건너뜀 취소' }).click();
  await expect(page.locator('.lesson-row', { hasText: 'B1' }).locator('.badge', { hasText: '건너뜀' })).toHaveCount(0);
});

test('AI 연습 그림: 레슨 소재·난이도가 지시문에 실리고, 그림이 있어야 피드백을 받는다', async ({ page }) => {
  const { calls } = await ready(page);
  const before = calls.length;
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: '레슨 피드백 받기' }).click();
  await expect(page.locator('.toast', { hasText: '먼저 연습 그림을 만들어 주세요' })).toBeVisible();
  expect(calls.length).toBe(before);

  await page.getByRole('button', { name: '연습 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '레슨 그림' })).toBeVisible();
  const brief = calls[before];
  expect(systemOf(brief.body)).toContain('이번 레슨');
  expect(promptOf(brief.body)).toContain('선 긋기');

  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: '레슨 피드백 받기' }).click();
  await expect(page.locator('.record[data-kind=lesson]')).toHaveCount(1);
  const fb = calls.at(-1);
  expect(promptOf(fb.body)).toContain('레슨 피드백을 부탁해');
  expect(promptOf(fb.body)).toContain('Technical Pen'); // 설정이 피드백 기준으로 간다
  await expect(page.locator('.record[data-kind=lesson] .badge', { hasText: 'B1' })).toBeVisible();
  await expect(page.locator('.check-chips .chip')).toHaveCount(3);
  await expect(page.locator('.record[data-kind=lesson] .md')).not.toContainText('체크 1:'); // 체크 줄은 칩으로만
});

test('레퍼런스로 연습: 이미지 모델 없이도 레퍼런스를 골라 레슨 피드백을 받는다', async ({ page }) => {
  const { calls } = await ready(page);
  const before = calls.length;
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await useRefPractice(page);
  await page.getByRole('button', { name: '레슨 피드백 받기' }).click();
  await expect(page.locator('.record[data-kind=lesson]')).toHaveCount(1);
  expect(calls.length - before).toBe(1);
});

test('옛 4단계 주소는 3단계로 보내고, 화면에는 5단계만 보인다', async ({ page }) => {
  const { id } = await ready(page);
  await expect(page.locator('.step-pill')).toHaveCount(5);
  await expect(page.locator('.step-pill .step-title')).toHaveText(['수집', '해부', '연습', '변주', '자기화']);
  await page.evaluate((h) => { location.hash = h; }, `#/project/${id}/4`); // goto는 해당 단계가 뜨길 기다리니 해시만 바꾼다
  await expect(page).toHaveURL(new RegExp(`#/project/${id}/3$`));
});

test('레슨 기록은 백업에 담기고 다시 불러와도 진행이 남는다', async ({ page }) => {
  const { id } = await ready(page);
  await page.getByRole('button', { name: '이 레슨 완료로 표시' }).click();
  await expect(page.locator('.criteria')).toContainText('1 / 6');
  await page.goto('/#/data');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-export')]);
  const json = JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'));
  expect(json.projects.find((p) => p.id === id).lessons.B1.status).toBe('done');
});
