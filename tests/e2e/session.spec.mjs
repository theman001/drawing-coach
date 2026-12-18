// Gemini는 프로젝트마다 서버의 대화 하나를 이어 간다 (Interactions API, previous_interaction_id). 끄는 설정은 없다.
import { addConnection, createProject, formatOf, mockLLM, promptOf, systemOf, expect, test } from './helpers.mjs';

const rulesCards = (page) => page.locator('.record[data-kind=varyRules]');
// 새 기록 카드가 생길 때까지 기다린다 (이전 토스트가 아직 떠 있어도 헷갈리지 않게)
const ask = async (page, subject) => {
  const before = await rulesCards(page).count();
  await page.fill('#vary-subject', subject);
  await page.getByRole('button', { name: '적용 규칙 받기' }).click();
  await expect(rulesCards(page)).toHaveCount(before + 1);
};

/** 연결 + 프로젝트를 만들고 5단계로. */
async function ready(page, conn) {
  await addConnection(page, { provider: 'gemini', ...conn });
  const id = await createProject(page, '세션 프로젝트');
  await page.goto(`/#/project/${id}/5`);
  return id;
}

test('설정: 체크박스는 없고, Gemini·OpenAI·xAI를 고르면 서버 저장 안내(기간·그림 포함·앱에서 못 지움)가 보인다', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.locator('#conn-session')).toHaveCount(0);
  const hint = page.locator('.session-hint');
  await expect(hint).toBeVisible(); // 첫 플랫폼은 OpenAI
  await expect(hint).toContainText('OpenAI 서버');
  await expect(hint).toContainText('30일');
  await page.locator('#conn-provider label:has(input[value="gemini"])').click();
  await expect(hint).toContainText('Google 서버');
  await expect(hint).toContainText('55일');
  await expect(hint).toContainText('보낸 그림');
  await expect(hint).toContainText('지울 수 없고');
  await page.locator('#conn-provider label:has(input[value="xai"])').click();
  await expect(hint).toContainText('xAI 서버');
  await expect(hint).toContainText('30일');
});

test('OpenAI: /responses로 프로젝트마다 대화 하나. 첫 턴 안내문, 다음 턴 previous_response_id, 새 대화로 시작하면 다시 안내문', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '오픈AI');
  await page.goto(`/#/project/${id}/5`);
  await expect(page.locator('.session-keep')).toContainText('OpenAI 서버에 30일 저장돼요'); // 첫 요청 전에도 보인다
  await ask(page, '고양이');
  const first = calls.at(-1);
  expect(first.url).toBe('https://api.openai.com/v1/responses');
  expect(first.body.previous_response_id).toBeUndefined();
  expect(first.body.store).toBe(true);
  expect(promptOf(first.body)).toContain('학습자의 도구');
  expect(systemOf(first.body)).not.toContain('학습자의 도구');
  await expect(page.locator('.session-note')).toContainText('대화 이어가는 중');
  await ask(page, '자전거');
  expect(calls.at(-1).body.previous_response_id).toBe('resp_1');
  expect(promptOf(calls.at(-1).body)).not.toContain('학습자의 도구');
  await page.getByRole('button', { name: '새 대화로 시작' }).click();
  await ask(page, '할머니');
  expect(calls.at(-1).body.previous_response_id).toBeUndefined();
  expect(promptOf(calls.at(-1).body)).toContain('학습자의 도구');
});

test('OpenAI: 이어 가던 응답 id를 서버가 모르면(400 previous_response_not_found) 새 대화로 다시 보낸다', async ({ page }) => {
  let lose = false;
  const calls = await mockLLM(page, (body) => (lose && body.previous_response_id
    ? { status: 400, body: { error: { message: "Previous response with id 'resp_1' not found.", type: 'invalid_request_error', param: 'previous_response_id', code: 'previous_response_not_found' } } }
    : '## 핵심 규칙 3개\n1. 외곽선'));
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '오픈AI 만료');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');
  lose = true;
  await ask(page, '자전거');
  lose = false;
  expect(calls.slice(-2).map((c) => c.body.previous_response_id)).toEqual(['resp_1', undefined]);
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
});

test('xAI: /responses로 프로젝트마다 대화 하나. 시스템 프롬프트는 instructions 대신 input의 system 항목(previous_response_id와 같이 못 보내서)', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'xai' });
  const id = await createProject(page, 'xAI');
  await page.goto(`/#/project/${id}/5`);
  await expect(page.locator('.session-keep')).toContainText('xAI 서버에 30일 저장돼요');
  await ask(page, '고양이');
  const first = calls.at(-1);
  expect(first.url).toBe('https://api.x.ai/v1/responses');
  expect(first.body.instructions).toBeUndefined();
  expect(first.body.previous_response_id).toBeUndefined();
  expect(systemOf(first.body)).toContain('코치');
  expect(systemOf(first.body)).not.toContain('학습자의 도구');
  expect(promptOf(first.body)).toContain('학습자의 도구');
  await ask(page, '자전거');
  const second = calls.at(-1);
  expect(second.body.previous_response_id).toBe('resp_1');
  expect(second.body.instructions).toBeUndefined();
  expect(systemOf(second.body)).toContain('코치');
  expect(promptOf(second.body)).not.toContain('학습자의 도구');
  await expect(page.locator('.session-note')).toContainText('대화 이어가는 중');
});

test('xAI: 이어 가던 응답을 서버가 모르면(404 not-found) 새 대화로 다시 보낸다', async ({ page }) => {
  let lose = false;
  const calls = await mockLLM(page, (body) => (lose && body.previous_response_id
    ? { status: 404, body: { code: 'not-found', error: 'Response with id=resp_1 not found' } }
    : '## 핵심 규칙 3개\n1. 외곽선'));
  await addConnection(page, { provider: 'xai' });
  const id = await createProject(page, 'xAI 만료');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');
  lose = true;
  await ask(page, '자전거');
  lose = false;
  expect(calls.slice(-2).map((c) => c.body.previous_response_id)).toEqual(['resp_1', undefined]);
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
});

test('Gemini: 첫 턴에 안내문, 다음 턴엔 previous_interaction_id만; 새 대화로 시작하면 다시 안내문', async ({ page }) => {
  const calls = await mockLLM(page);
  await ready(page, {});

  await ask(page, '고양이');
  const first = calls.at(-1);
  expect(first.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
  expect(first.headers['api-revision']).toBeUndefined();
  expect(first.body.previous_interaction_id).toBeUndefined();
  expect(first.body.store).toBe(true);
  expect(promptOf(first.body)).toContain('학습자의 도구'); // 안내문은 사용자 입력 맨 앞에
  expect(promptOf(first.body)).toContain('고양이');
  expect(systemOf(first.body)).not.toContain('학습자의 도구'); // 시스템 프롬프트엔 없다
  await expect(page.locator('.session-note')).toContainText('대화 이어가는 중');

  await ask(page, '자전거');
  const second = calls.at(-1);
  expect(second.body.previous_interaction_id).toBe('v1_1'); // 첫 응답의 id
  expect(promptOf(second.body)).not.toContain('학습자의 도구');
  expect(promptOf(second.body)).toContain('자전거');
  expect(systemOf(second.body)).toContain('코치'); // system_instruction은 턴마다 다시 보낸다
  await expect(rulesCards(page)).toHaveCount(2);

  await page.getByRole('button', { name: '새 대화로 시작' }).click();
  await expect(page.locator('.session-note')).toHaveCount(0);
  await ask(page, '할머니');
  const third = calls.at(-1);
  expect(third.body.previous_interaction_id).toBeUndefined();
  expect(promptOf(third.body)).toContain('학습자의 도구');
});

test('이어 가던 대화가 서버에서 사라지면(404) 새 대화로 다시 보내고 알려 준다. 답장은 저장된다', async ({ page }) => {
  let expired = false;
  const calls = await mockLLM(page, (body) => {
    if (expired && body.previous_interaction_id) { expired = false; return { status: 404, body: { error: { message: 'Interaction not found' } } }; }
    return '## 핵심 규칙 3개\n1. 외곽선';
  });
  await ready(page, {});
  await ask(page, '고양이');
  expired = true;
  await ask(page, '자전거');
  const last3 = calls.slice(-2);
  expect(last3[0].body.previous_interaction_id).toBeDefined(); // 먼저 이어 보내 보고
  expect(last3[1].body.previous_interaction_id).toBeUndefined(); // 안 되니 새로
  expect(promptOf(last3[1].body)).toContain('학습자의 도구');
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
  await expect(rulesCards(page)).toHaveCount(2);
});

test('실패한 호출은 세션 id를 바꾸지 않는다', async ({ page }) => {
  let fail = false;
  const calls = await mockLLM(page, () => (fail ? { status: 500, body: { error: { message: 'boom' } } } : '## 핵심 규칙 3개\n1. 외곽선'));
  await ready(page, {});
  await ask(page, '고양이'); // v1_1
  fail = true;
  await page.fill('#vary-subject', '자전거');
  await page.getByRole('button', { name: '적용 규칙 받기' }).click();
  await expect(page.locator('.status.error')).toBeVisible();
  fail = false;
  await ask(page, '할머니');
  expect(calls.at(-1).body.previous_interaction_id).toBe('v1_1'); // 실패한 v1_2가 아니라
});

test('그림 지시문(연습 그림)은 세션을 타지 않는다: 저장 없이 generateContent', async ({ page }) => {
  const calls = await mockLLM(page);
  await ready(page, { imageModel: 'gemini-nano-banana-3' });
  await ask(page, '고양이'); // 세션 시작
  const before = calls.length;
  await page.fill('#vary-subject', '자전거');
  await page.getByRole('button', { name: /소재 그림 만들기/ }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  const brief = calls[before];
  expect(brief.url).toMatch(/:generateContent$/);
  expect(brief.body.previous_interaction_id).toBeUndefined();
});

test('백업에는 대화 id가 들어가지 않는다', async ({ page }) => {
  await mockLLM(page);
  await ready(page, {});
  await ask(page, '고양이');
  const json = await page.evaluate(async () => {
    const { buildBackup } = await import('/js/backup.js');
    return JSON.stringify(await buildBackup({ includeKeys: false }));
  });
  const data = JSON.parse(json);
  expect(data.projects[0].session).toBeUndefined();
  expect(json).not.toContain('v1_1');
  expect(data.connections[0].session).toBeUndefined();
});

// 서버가 대화를 못 쓰게 된 경우(보관 기간·모델 변경·서버가 잃음)엔 로컬 기록을 새 대화에 같이 보낸다. "새 대화로 시작"한 뒤엔 보내지 않는다.
const editSession = (page, patch) => page.evaluate((patch) => new Promise((ok) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    const store = e.target.result.transaction('projects', 'readwrite').objectStore('projects');
    store.getAll().onsuccess = (r) => { const p = r.target.result[0]; if (patch.ageDays) p.session.at -= patch.ageDays * 864e5; if (patch.model) p.session.model = patch.model; store.put(p).onsuccess = () => ok(); };
  };
}), patch);

test('OpenAI: 보관 30일이 지난 대화는 미리 새로 시작하고 로컬 기록을 같이 보낸다', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '만료');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');
  await editSession(page, { ageDays: 31 });
  await page.reload();
  const before = calls.length;
  await ask(page, '자전거');
  expect(calls.length - before).toBe(1); // 실패할 요청을 먼저 보내지 않는다
  const body = calls.at(-1).body;
  expect(body.previous_response_id).toBeUndefined();
  expect(promptOf(body)).toContain('학습자의 도구');
  expect(promptOf(body)).toContain('이전 대화를 잃어서');
  expect(promptOf(body)).toContain('고양이'); // 이전 요청이 요약에 들어 있다
  await expect(page.locator('.toast', { hasText: '최근 기록을 새 대화에 같이 보냈어요' })).toBeVisible();
  await ask(page, '할머니'); // 새 대화가 이어진다
  expect(calls.at(-1).body.previous_response_id).toBeTruthy();
  expect(promptOf(calls.at(-1).body)).not.toContain('이전 대화를 잃어서');
});

test('모델을 바꾸면(같은 연결) 이어 가지 않고 새 대화에 로컬 기록을 같이 보낸다', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '모델 변경');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');
  await editSession(page, { model: 'some-older-model' });
  await page.reload();
  await ask(page, '자전거');
  expect(calls.at(-1).body.previous_response_id).toBeUndefined();
  expect(promptOf(calls.at(-1).body)).toContain('고양이');
});

test('서버가 대화를 잃어서 새로 시작할 때도 로컬 기록을 같이 보내고, "새 대화로 시작" 뒤엔 기록을 보내지 않는다', async ({ page }) => {
  let lose = false;
  const calls = await mockLLM(page, (body) => (lose && body.previous_response_id
    ? { status: 400, body: { error: { message: 'gone', code: 'previous_response_not_found' } } }
    : '## 핵심 규칙 3개\n1. 외곽선'));
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '잃음');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이');
  lose = true;
  await ask(page, '자전거');
  lose = false;
  expect(promptOf(calls.at(-1).body)).toContain('이전 대화를 잃어서');
  expect(promptOf(calls.at(-1).body)).toContain('고양이');
  expect(systemOf(calls.at(-1).body)).not.toContain('이전 대화를 잃어서'); // 기록은 시스템 프롬프트가 아니라 사용자 글로만
  await page.getByRole('button', { name: '새 대화로 시작' }).click();
  await ask(page, '할머니');
  expect(promptOf(calls.at(-1).body)).not.toContain('이전 대화를 잃어서');
  expect(promptOf(calls.at(-1).body)).not.toContain('고양이');
});

test('프로젝트에서 AI 코치를 바꾸면 주의 사항 모달이 뜨고, 취소·Esc는 그대로, 확인해야 바뀌며, 같은 코치로의 전환은 묻지 않는다', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai', name: 'A코치' });
  await addConnection(page, { provider: 'gemini', name: 'B코치' });
  const id = await createProject(page, '코치 변경');
  await page.goto(`/#/project/${id}/5`);
  await ask(page, '고양이'); // 기본 연결(A, OpenAI)과의 대화 하나가 생긴다
  const pickOf = async (name) => page.locator('#project-connection option:not([value=""])', { hasText: name }).getAttribute('value');
  const [a, b] = [await pickOf('A코치'), await pickOf('B코치')];
  const dlg = page.locator('#coach-change');
  await expect(page.locator('#project-connection')).toHaveValue('');

  // 같은 코치로 돌아오는 선택(기본 연결 ↔ A를 직접 고르기)은 묻지 않고 바로 적용
  await page.selectOption('#project-connection', a);
  await expect(page.locator('.toast', { hasText: '이 프로젝트의 AI 연결을 바꿨어요' }).first()).toBeVisible();
  await expect(dlg).toHaveCount(0);
  await page.selectOption('#project-connection', '');
  await expect(dlg).toHaveCount(0);

  // 다른 코치(B)를 고르면 모달: 무엇에서 무엇으로, 대화가 이어지지 않음, 넘겨 주는 것·못 넘기는 것, 서버에 남는 대화
  await page.selectOption('#project-connection', b);
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('h2')).toHaveText('AI 코치를 바꿀까요?');
  await expect(dlg).toContainText('A코치');
  await expect(dlg).toContainText('B코치');
  await expect(dlg).toContainText('새 코치에게 이어지지 않고 새 대화로 시작해요');
  await expect(dlg).toContainText('그림은 다시 보내지 않아서');
  await expect(dlg).toContainText('코치 기록은 1건');
  await expect(dlg).toContainText('OpenAI) 서버에 남은 대화는 30일 저장돼요');
  await expect(dlg).toContainText('이 프로젝트에만 적용돼요');
  await expect(page.locator('#coach-change-cancel')).toBeFocused(); // 엔터를 잘못 눌러도 취소

  // 취소 → 선택이 원래대로, 연결 설정은 그대로
  await page.locator('#coach-change-cancel').click();
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('#project-connection')).toHaveValue('');
  // Esc도 취소
  await page.selectOption('#project-connection', b);
  await expect(dlg).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('#project-connection')).toHaveValue('');
  const n = calls.length;
  expect(await page.evaluate(async (pid) => (await (await import('/js/db.js')).get('projects', pid)).connectionId ?? null, id)).toBeNull();

  // 확인 → 바뀌고, 다음 요청은 B(Gemini)로 새 대화 + 최근 기록을 같이 보낸다
  await page.selectOption('#project-connection', b);
  await page.locator('#coach-change-ok').click();
  await expect(page.locator('.toast', { hasText: '이 프로젝트의 AI 연결을 바꿨어요' }).first()).toBeVisible();
  await expect(page.locator('#project-connection')).toHaveValue(b);
  expect(calls.length).toBe(n); // 바꾸는 것 자체는 AI를 부르지 않는다
  await ask(page, '자전거');
  expect(formatOf(calls.at(-1).url)).toBe('interactions');
  expect(calls.at(-1).body.previous_interaction_id).toBeUndefined();
  expect(promptOf(calls.at(-1).body)).toContain('고양이');
});
