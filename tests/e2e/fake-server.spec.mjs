// Real network round trip against tests/fake-llm.mjs (port 4174): exercises the browser's
// CORS preflight for Authorization / x-api-key / x-goog-api-key, which page.route skips.
import { expect, test } from '@playwright/test';
import { addConnection } from './helpers.mjs';

const FAKE = 'http://127.0.0.1:4174';
for (const [provider, baseUrl] of [['openai', `${FAKE}/v1`], ['anthropic', FAKE], ['gemini', `${FAKE}/v1beta`], ['local', `${FAKE}/v1`]]) {
  test(`가짜 LLM 서버 실제 왕복: ${provider}`, async ({ page }) => {
    await addConnection(page, { provider, baseUrl, apiKey: provider === 'local' ? '' : 'fake-key-12345' });
    await page.getByRole('button', { name: '연결 테스트' }).click();
    await expect(page.locator('.conn .status')).toContainText('연결 성공');
    await expect(page.locator('.conn .status')).toContainText('안녕');
  });
}
