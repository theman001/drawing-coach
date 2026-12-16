// Gemini "대화 이어가기": 프로젝트마다 서버의 대화 하나를 이어 간다 (Interactions API, previous_interaction_id).
import { addConnection, createProject, mockLLM, promptOf, systemOf, expect, test } from './helpers.mjs';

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

test('연결의 체크박스는 Gemini에만 보이고, 켜 두면 연결 카드에 표시된다', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.locator('#conn-session')).toBeHidden(); // 첫 플랫폼은 OpenAI
  await page.locator('#conn-provider label:has(input[value="gemini"])').click();
  await expect(page.locator('#conn-session')).toBeVisible();
  await expect(page.locator('.hint', { hasText: '55일' })).toBeVisible(); // 저장 기간 경고
  await page.locator('#conn-provider label:has(input[value="openai"])').click();
  await expect(page.locator('#conn-session')).toBeHidden();
  await page.locator('#conn-provider label:has(input[value="gemini"])').click();
  await page.check('#conn-session');
  await page.fill('#conn-key', 'AIza-test-1234567890');
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toContainText('이어가기 (Google 서버에 저장)');
  await page.getByRole('button', { name: '수정' }).click(); // 수정 폼에도 체크 상태가 돌아온다
  await expect(page.locator('#conn-session')).toBeChecked();
});

test('꺼져 있으면 기존 방식: generateContent, Procreate 안내는 시스템 프롬프트에', async ({ page }) => {
  const calls = await mockLLM(page);
  await ready(page, {});
  await ask(page, '고양이');
  expect(calls.at(-1).url).toMatch(/:streamGenerateContent/);
  expect(systemOf(calls.at(-1).body)).toContain('Procreate');
  await expect(page.locator('.session-note')).toHaveCount(0);
});

test('켜면 첫 턴에 안내문, 다음 턴엔 previous_interaction_id만; 새 대화로 시작하면 다시 안내문', async ({ page }) => {
  const calls = await mockLLM(page);
  await ready(page, { session: true });

  await ask(page, '고양이');
  const first = calls.at(-1);
  expect(first.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
  expect(first.headers['api-revision']).toBeUndefined();
  expect(first.body.previous_interaction_id).toBeUndefined();
  expect(first.body.store).toBe(true);
  expect(promptOf(first.body)).toContain('Procreate'); // 안내문은 사용자 입력 맨 앞에
  expect(promptOf(first.body)).toContain('고양이');
  expect(systemOf(first.body)).not.toContain('Procreate'); // 시스템 프롬프트엔 없다
  await expect(page.locator('.session-note')).toContainText('대화 이어가는 중');

  await ask(page, '자전거');
  const second = calls.at(-1);
  expect(second.body.previous_interaction_id).toBe('v1_1'); // 첫 응답의 id
  expect(promptOf(second.body)).not.toContain('Procreate');
  expect(promptOf(second.body)).toContain('자전거');
  expect(systemOf(second.body)).toContain('코치'); // system_instruction은 턴마다 다시 보낸다
  await expect(rulesCards(page)).toHaveCount(2);

  await page.getByRole('button', { name: '새 대화로 시작' }).click();
  await expect(page.locator('.session-note')).toHaveCount(0);
  await ask(page, '할머니');
  const third = calls.at(-1);
  expect(third.body.previous_interaction_id).toBeUndefined();
  expect(promptOf(third.body)).toContain('Procreate');
});

test('이어 가던 대화가 서버에서 사라지면(404) 새 대화로 다시 보내고 알려 준다. 답장은 저장된다', async ({ page }) => {
  let expired = false;
  const calls = await mockLLM(page, (body) => {
    if (expired && body.previous_interaction_id) { expired = false; return { status: 404, body: { error: { message: 'Interaction not found' } } }; }
    return '## 핵심 규칙 3개\n1. 외곽선';
  });
  await ready(page, { session: true });
  await ask(page, '고양이');
  expired = true;
  await ask(page, '자전거');
  const last3 = calls.slice(-2);
  expect(last3[0].body.previous_interaction_id).toBeDefined(); // 먼저 이어 보내 보고
  expect(last3[1].body.previous_interaction_id).toBeUndefined(); // 안 되니 새로
  expect(promptOf(last3[1].body)).toContain('Procreate');
  await expect(page.locator('.toast', { hasText: '새 대화로 시작했어요' })).toBeVisible();
  await expect(rulesCards(page)).toHaveCount(2);
});

test('실패한 호출은 세션 id를 바꾸지 않는다', async ({ page }) => {
  let fail = false;
  const calls = await mockLLM(page, () => (fail ? { status: 500, body: { error: { message: 'boom' } } } : '## 핵심 규칙 3개\n1. 외곽선'));
  await ready(page, { session: true });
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
  await ready(page, { session: true, imageModel: 'gemini-nano-banana-3' });
  await ask(page, '고양이'); // 세션 시작
  const before = calls.length;
  await page.fill('#vary-subject', '자전거');
  await page.getByRole('button', { name: /소재 그림 만들기/ }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  const brief = calls[before];
  expect(brief.url).toMatch(/:generateContent$/);
  expect(brief.body.previous_interaction_id).toBeUndefined();
});

test('백업에는 대화 id가 들어가지 않는다. 불러오면 "이어가기"는 꺼진 채 들어온다', async ({ page }) => {
  await mockLLM(page);
  await ready(page, { session: true });
  await ask(page, '고양이');
  const json = await page.evaluate(async () => {
    const { buildBackup } = await import('/js/backup.js');
    return JSON.stringify(await buildBackup({ includeKeys: false }));
  });
  const data = JSON.parse(json);
  expect(data.projects[0].session).toBeUndefined();
  expect(json).not.toContain('v1_1');
  // 불러올 때 session이 꺼지는 규칙은 단위 테스트(parseBackup)가 본다
});
