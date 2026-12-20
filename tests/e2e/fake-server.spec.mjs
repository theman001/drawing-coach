// Real network round trip against tests/fake-llm.mjs (FAKE_LLM_PORT, default 4174): exercises the browser's
// CORS preflight for Authorization / x-goog-api-key, which page.route skips.
import { addConnection, createProject, expect, test, uploadRefs, openLesson } from './helpers.mjs';

const FAKE = `http://127.0.0.1:${Number(process.env.FAKE_LLM_PORT) || 4174}`;
for (const [provider, baseUrl] of [['openai', `${FAKE}/v1`], ['gemini', `${FAKE}/v1beta`]]) {
  test(`가짜 LLM 서버 실제 왕복: ${provider}`, async ({ page }) => {
    await addConnection(page, { provider, baseUrl, apiKey: 'fake-key-12345' });
    await page.getByRole('button', { name: '연결 테스트' }).click();
    await expect(page.locator('.conn .status')).toContainText('연결 성공');
    await expect(page.locator('.conn .status')).toContainText('안녕');
  });
}

// 이미지 생성도 실제 CORS 왕복 (OpenAI/xAI 경로 /images/generations, Gemini :generateContent + IMAGE 모달리티)
for (const [provider, baseUrl] of [['openai', `${FAKE}/v1`], ['gemini', `${FAKE}/v1beta`]]) {
  test(`가짜 LLM 서버 실제 왕복: 연습 그림 (${provider})`, async ({ page }) => {
    await addConnection(page, { provider, baseUrl, apiKey: 'fake-key-12345' });
    const id = await createProject(page, '왕복');
    await uploadRefs(page, id, 1);
    await page.goto(`/#/project/${id}/3`);
    await openLesson(page, 'B3');
    await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
    const card = page.locator('.record[data-kind=practiceImage]');
    await expect(card).toHaveCount(1);
    await expect(card.locator('img')).toBeVisible();
    await expect(card.locator('details')).toContainText('pastel storybook-style');
  });
}

// Gemini 대화 이어가기: 실제 CORS 프리플라이트(x-goog-api-key만 허용, Api-Revision은 403)와 실제 SSE 스트림, 서버가 대화를 모를 때의 복구.
// 가짜 서버는 브라우저(chromium·webkit) 테스트가 같이 쓰니, 요청은 page.on('request')로 보고 만료는 저장된 id를 바꿔 흉내 낸다.
test('가짜 LLM 서버 실제 왕복: Gemini 대화 이어가기 (스트리밍, 이어 가기, 서버가 모르면 새 대화)', async ({ page }) => {
  const sent = [];
  page.on('request', (r) => { if (r.url().endsWith('/interactions')) sent.push({ headers: r.headers(), body: r.postDataJSON() }); });
  await addConnection(page, { provider: 'gemini', baseUrl: `${FAKE}/v1beta`, apiKey: 'fake-key-12345' });
  const id = await createProject(page, '이어가기');
  await page.goto(`/#/project/${id}/5`);
  const cards = page.locator('.record[data-kind=varyRules]');
  const ask = async (subject, n) => {
    await page.fill('#vary-subject', subject);
    await page.getByRole('button', { name: '적용 규칙 받기' }).click();
    await expect(cards).toHaveCount(n);
  };
  await ask('고양이', 1);
  await expect(page.locator('.session-note')).toContainText('대화 이어가는 중');
  await ask('자전거', 2);
  expect(sent).toHaveLength(2);
  expect(sent[0].body.previous_interaction_id).toBeUndefined();
  expect(sent[0].body.input).toContain('Procreate');
  expect(sent[1].body.previous_interaction_id).toMatch(/^v1_\d+$/); // 서버가 돌려준 진짜 id
  expect(sent[1].body.input).not.toContain('Procreate'); // 안내문은 첫 턴에만
  expect(sent[1].headers['api-revision']).toBeUndefined();
  await expect(cards.first()).not.toContainText('비밀'); // 생각 요약은 스트림에서 걸러진다

  // 서버가 모르는 id (만료): 404 → 안내문과 함께 새 대화
  await page.evaluate(() => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      const store = e.target.result.transaction('projects', 'readwrite').objectStore('projects');
      store.getAll().onsuccess = (r) => { const p = r.target.result[0]; p.session.id = 'v1_expired'; store.put(p).onsuccess = () => ok(); };
    };
  }));
  await page.reload(); // 같은 주소로 goto하면 화면이 다시 안 그려져서, 저장된 id를 읽도록 새로 고친다
  await ask('할머니', 3);
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
  expect(sent).toHaveLength(4); // 이어 보내 본 것 + 새로 보낸 것
  expect(sent[2].body.previous_interaction_id).toBe('v1_expired');
  expect(sent[3].body.previous_interaction_id).toBeUndefined();
  expect(sent[3].body.input).toContain('Procreate');
});

// OpenAI Responses: 실제 CORS 프리플라이트(authorization·content-type)와 실제 SSE 스트림, 서버가 모르는 id(400)의 복구
test('가짜 LLM 서버 실제 왕복: OpenAI 프로젝트당 대화 하나 (스트리밍, 이어 가기, 서버가 모르면 새 대화)', async ({ page }) => {
  const sent = [];
  page.on('request', (r) => { if (r.url().endsWith('/responses')) sent.push({ body: r.postDataJSON() }); });
  await addConnection(page, { provider: 'openai', baseUrl: `${FAKE}/v1`, apiKey: 'fake-key-12345' });
  const id = await createProject(page, '오픈AI 이어가기');
  await page.goto(`/#/project/${id}/5`);
  const cards = page.locator('.record[data-kind=varyRules]');
  const ask = async (subject, n) => {
    await page.fill('#vary-subject', subject);
    await page.getByRole('button', { name: '적용 규칙 받기' }).click();
    await expect(cards).toHaveCount(n);
  };
  await ask('고양이', 1);
  await ask('자전거', 2);
  expect(sent).toHaveLength(2);
  expect(sent[0].body.previous_response_id).toBeUndefined();
  expect(sent[0].body.input).toContain('Procreate');
  expect(sent[1].body.previous_response_id).toMatch(/^resp_\d+$/);
  expect(sent[1].body.input).not.toContain('Procreate');
  await expect(cards.first()).not.toContainText('비밀'); // 생각 요약 이벤트는 걸러진다

  await page.evaluate(() => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      const store = e.target.result.transaction('projects', 'readwrite').objectStore('projects');
      store.getAll().onsuccess = (r) => { const p = r.target.result[0]; p.session.id = 'resp_expired'; store.put(p).onsuccess = () => ok(); };
    };
  }));
  await page.reload();
  await ask('할머니', 3);
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
  expect(sent).toHaveLength(4);
  expect(sent[2].body.previous_response_id).toBe('resp_expired');
  expect(sent[3].body.previous_response_id).toBeUndefined();
  expect(sent[3].body.input).toContain('Procreate');
});

// xAI Responses: 가짜 서버의 /xai/ 경로는 xAI처럼 instructions+previous_response_id를 400으로 막고 모르는 id를 404로 답한다.
test('가짜 LLM 서버 실제 왕복: xAI 프로젝트당 대화 하나 (system 항목, 이어 가기, 서버가 모르면 새 대화)', async ({ page }) => {
  const sent = [];
  page.on('request', (r) => { if (r.url().endsWith('/responses')) sent.push({ body: r.postDataJSON() }); });
  await addConnection(page, { provider: 'xai', baseUrl: `${FAKE}/xai/v1`, apiKey: 'fake-key-12345' });
  const id = await createProject(page, 'xAI 이어가기');
  await page.goto(`/#/project/${id}/5`);
  const cards = page.locator('.record[data-kind=varyRules]');
  const ask = async (subject, n) => {
    await page.fill('#vary-subject', subject);
    await page.getByRole('button', { name: '적용 규칙 받기' }).click();
    await expect(cards).toHaveCount(n);
  };
  await ask('고양이', 1);
  await ask('자전거', 2);
  expect(sent).toHaveLength(2);
  expect(sent[0].body.instructions).toBeUndefined();
  expect(sent[0].body.input[0].role).toBe('system');
  expect(sent[0].body.input[1].content).toContain('Procreate');
  expect(sent[1].body.previous_response_id).toMatch(/^resp_\d+$/);
  expect(sent[1].body.input[0].role).toBe('system'); // 시스템 프롬프트는 매 턴 input 항목으로
  expect(sent[1].body.input[1].content).not.toContain('Procreate');

  await page.evaluate(() => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      const store = e.target.result.transaction('projects', 'readwrite').objectStore('projects');
      store.getAll().onsuccess = (r) => { const p = r.target.result[0]; p.session.id = 'resp_expired'; store.put(p).onsuccess = () => ok(); };
    };
  }));
  await page.reload();
  await ask('할머니', 3);
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
  expect(sent).toHaveLength(4);
  expect(sent[2].body.previous_response_id).toBe('resp_expired');
  expect(sent[3].body.previous_response_id).toBeUndefined();
  expect(sent[3].body.input[1].content).toContain('Procreate');
});
