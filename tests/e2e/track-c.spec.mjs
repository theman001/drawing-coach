// 진단·시험은 대화 밖에서 독립 채점, 해부도 대화 밖, 긴 대화는 SESSION_TURNS마다 새 대화로 정리, 문맥 초과는 새 대화로 한 번 복구.
import { addConnection, createProject, makeImages, mockLLM, promptOf, systemOf, uploadRefs, expect, test, finishLessons } from './helpers.mjs';

const SHEET = '| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 |';
const seed = (page, rows) => page.evaluate((rows) => new Promise((ok, no) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    const t = e.target.result.transaction('records', 'readwrite');
    rows.forEach((r) => t.objectStore('records').put({ text: '', prompt: '', imageIds: [], model: 'm', ...r }));
    t.oncomplete = ok;
    t.onerror = no;
  };
}), rows);
const getSession = (page) => page.evaluate(() => new Promise((ok) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    e.target.result.transaction('projects').objectStore('projects').getAll().onsuccess = (r) => ok(r.target.result[0].session);
  };
}));
const patchSession = (page, patch) => page.evaluate((patch) => new Promise((ok) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    const store = e.target.result.transaction('projects', 'readwrite').objectStore('projects');
    store.getAll().onsuccess = (r) => { const p = r.target.result[0]; Object.assign(p.session, patch); store.put(p).onsuccess = () => ok(); };
  };
}), patch);

const rulesCards = (page) => page.locator('.record[data-kind=varyRules]');
const ask = async (page, subject) => {
  const before = await rulesCards(page).count();
  await page.fill('#vary-subject', subject);
  await page.getByRole('button', { name: '적용 규칙 받기' }).click();
  await expect(rulesCards(page)).toHaveCount(before + 1);
};

test('진단·졸업 시험·해부는 대화 밖에서 한 번만 보내고(이전 id 없음, 저장 없음), 채점 시스템 프롬프트엔 수준·성장 기록이 없다. 이어 가던 대화는 그대로', async ({ page }) => {
  test.setTimeout(90_000);
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, '독립 채점');
  await finishLessons(page, id);
  await uploadRefs(page, id, 2);

  // 이어 가는 대화 하나를 먼저 만든다
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');
  const chatId = (await getSession(page)).id;
  expect(chatId).toBeTruthy();

  // 해부: 대화 밖 (레퍼런스 그림이 대화에 남지 않게)
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: '그림체 해부하기' }).click();
  await expect(page.locator('.record[data-kind=dissect]')).toHaveCount(1);
  const dissect = calls.at(-1);
  expect(dissect.url).toBe('https://api.openai.com/v1/chat/completions');
  expect(dissect.body.previous_response_id).toBeUndefined();
  expect(dissect.body.store).toBeUndefined();

  await page.fill('#style-sheet', SHEET);
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();

  // 진단
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: '수준 진단 받기' }).click();
  await expect(page.locator('.record[data-kind=diagnosis]')).toHaveCount(1);
  const diag = calls.at(-1);
  expect(diag.url).toBe('https://api.openai.com/v1/chat/completions');
  expect(diag.body.previous_response_id).toBeUndefined();
  expect(systemOf(diag.body)).not.toContain('## 학습자의 도구');

  // 수준을 정하고 점수를 쌓아 둔다 (채점에 끌려갈 재료)
  await page.selectOption('#level-pick', '기초');
  page.once('dialog', (d) => d.accept()); // 수준이 이미 있으면 "코스 점수가 새로 쌓여요"를 묻는다 (클릭 전에 받는다)
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 기초');
  const T = Date.now();
  await seed(page, [6, 6, 6].map((score, i) => ({ id: `s${i}`, projectId: id, step: 3, kind: 'copyFeedback', text: '다음에 고칠 것: 외곽선', meta: { score }, createdAt: T + i })));
  await page.reload();

  // 졸업 시험 (6단계: 수준 지침·성장 기록이 들어가는 단계)
  await page.goto(`/#/project/${id}/6`);
  await page.getByRole('button', { name: '시험 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  const exam = page.locator('.card:not(.coach-note)', { has: page.locator('h2', { hasText: '졸업 시험' }) });
  await exam.locator('.dropzone input[type=file]').setInputFiles(await makeImages(page, 1));
  await page.getByRole('button', { name: '졸업 시험 제출' }).click();
  await expect(page.locator('.record[data-kind=exam]')).toHaveCount(1);
  const ex = calls.at(-1);
  expect(ex.url).toBe('https://api.openai.com/v1/chat/completions');
  expect(ex.body.previous_response_id).toBeUndefined();
  for (const no of ['## 학습자 수준', '## 이 학습자의 성장 기록', '## 학습자의 도구', '이 수준에서 이번 단계의 초점']) expect(systemOf(ex.body)).not.toContain(no);
  expect(systemOf(ex.body)).toContain('## 이번 단계: 6.');

  // 이어 가던 대화는 그대로: 다음 코치 요청이 같은 id를 잇는다
  expect((await getSession(page)).id).toBe(chatId);
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '자전거');
  expect(calls.at(-1).body.previous_response_id).toBe(chatId);
  expect(systemOf(calls.at(-1).body)).toContain('## 학습자 수준');
});

test('대화가 SESSION_TURNS(15)번에 이르면 다음 요청은 안내문·최근 기록과 함께 새 대화로 정리하고 알린다', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '긴 대화');
  await page.goto(`/#/project/${id}/5`);
  await expect(page.locator('.session-keep')).toContainText('15번마다 새 대화로 정리해요');
  await ask(page, '고양이');
  expect((await getSession(page)).turns).toBe(1);
  await ask(page, '자전거');
  expect((await getSession(page)).turns).toBe(2);
  expect(calls.at(-1).body.previous_response_id).toBeTruthy();

  await patchSession(page, { turns: 15 });
  await page.reload();
  await ask(page, '할머니');
  const body = calls.at(-1).body;
  expect(body.previous_response_id).toBeUndefined();
  expect(promptOf(body)).toContain('학습자의 도구');
  expect(promptOf(body)).toContain('고양이'); // 최근 기록이 같이 간다
  await expect(page.locator('.toast', { hasText: '대화가 길어져서 새 대화로 정리했어요' })).toBeVisible();
  expect((await getSession(page)).turns).toBe(1);
  await ask(page, '강아지');
  expect(calls.at(-1).body.previous_response_id).toBeTruthy();
});

test('OpenAI: 이어 가던 대화가 넘치면(context_length_exceeded) 새 대화로 한 번 다시 보내고, 새 대화도 넘치면 전용 안내를 보여 준다', async ({ page }) => {
  let mode = 'ok';
  const over = { status: 400, body: { error: { message: 'too long', type: 'invalid_request_error', code: 'context_length_exceeded' } } };
  const calls = await mockLLM(page, (body) => (mode === 'all' || (mode === 'chat' && body.previous_response_id) ? over : '## 핵심 규칙 3개\n1. 외곽선'));
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '넘침');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');

  mode = 'chat';
  const n = calls.length;
  await ask(page, '자전거');
  expect(calls.length - n).toBe(2);
  expect(calls.at(-1).body.previous_response_id).toBeUndefined();
  expect(promptOf(calls.at(-1).body)).toContain('고양이');
  await expect(page.locator('.toast', { hasText: '대화가 길어져서 새 대화로 정리했어요' })).toBeVisible();

  mode = 'all';
  await page.fill('#vary-subject', '할머니');
  await page.getByRole('button', { name: '적용 규칙 받기' }).click();
  await expect(page.locator('.status.error')).toContainText('보낸 내용이 모델이 한 번에 읽을 수 있는 양을 넘었어요');
  await expect(page.locator('.status.error')).not.toContainText('모델이 이미지를 지원하는지');
});
