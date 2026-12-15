import { addConnection, KEY, mockLLM, systemOf, expect, test } from './helpers.mjs';

const bearer = (h) => h.authorization === `Bearer ${KEY}`;
const CASES = [
  { provider: 'openai', url: 'https://api.openai.com/v1/chat/completions', auth: bearer, format: 'openai' },
  {
    provider: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:generateContent', format: 'gemini',
    auth: (h) => h['x-goog-api-key'] === KEY && !h.authorization,
  },
  { provider: 'xai', url: 'https://api.x.ai/v1/chat/completions', auth: bearer, format: 'openai' },
];

for (const c of CASES) {
  test(`${c.provider}: 연결 테스트의 URL·헤더·텍스트 전용 본문`, async ({ page }) => {
    const calls = await mockLLM(page);
    const logs = [];
    page.on('console', (m) => logs.push(m.text()));
    await addConnection(page, { provider: c.provider });
    await page.getByRole('button', { name: '연결 테스트' }).click();
    await expect(page.locator('.conn .status')).toContainText('연결 성공');
    await expect(page.locator('.conn .status')).toContainText('안녕');
    await expect(page.locator('.conn .status')).toContainText(/\d+\.\d{2}초/);

    expect(calls).toHaveLength(1);
    const { url, headers, body } = calls[0];
    expect(url).toBe(c.url);
    expect(c.auth(headers)).toBe(true);
    expect(systemOf(body)).toContain('연결 테스트');
    if (c.format === 'openai') {
      expect(body.messages[0].role).toBe('system');
      expect(typeof body.messages[1].content).toBe('string'); // text-only → plain string
    } else {
      expect(body.contents[0].parts).toEqual([{ text: expect.any(String) }]);
    }
    expect(logs.join('\n')).not.toContain(KEY);
  });
}

test('이미지 필드 형식: OpenAI·xAI image_url · Gemini inline_data', async ({ page }) => {
  const calls = await mockLLM(page);
  await page.goto('/#/settings');
  await page.evaluate(async (key) => {
    const { callLLM } = await import('/js/llm.js');
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' });
    for (const provider of ['openai', 'xai', 'gemini'])
      await callLLM({ provider, model: 'test-model', apiKey: key }, { system: 'SYS', text: 'TXT', images: [blob, blob] });
  }, KEY);
  expect(calls).toHaveLength(3);

  const [oa, xa, ge] = calls.map((c) => c.body);
  for (const b of [oa, xa]) {
    const parts = b.messages[1].content;
    expect(parts[0]).toEqual({ type: 'text', text: 'TXT' });
    expect(parts.slice(1)).toHaveLength(2);
    expect(parts[1].image_url.url).toMatch(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/);
  }

  expect(ge.system_instruction.parts[0].text).toBe('SYS');
  expect(ge.contents[0].parts[0]).toEqual({ text: 'TXT' });
  expect(ge.contents[0].parts[1]).toEqual({ inline_data: { mime_type: 'image/jpeg', data: expect.any(String) } });
  expect(calls[2].url).toContain('/models/test-model:generateContent');
});
