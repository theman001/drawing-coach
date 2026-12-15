// Real network round trip against tests/fake-llm.mjs (FAKE_LLM_PORT, default 4174): exercises the browser's
// CORS preflight for Authorization / x-goog-api-key, which page.route skips.
import { addConnection, createProject, expect, test, uploadRefs } from './helpers.mjs';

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
    await page.goto(`/#/project/${id}/4`);
    await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
    const card = page.locator('.record[data-kind=practiceImage]');
    await expect(card).toHaveCount(1);
    await expect(card.locator('img')).toBeVisible();
    await expect(card.locator('details')).toContainText('pastel storybook-style');
  });
}
