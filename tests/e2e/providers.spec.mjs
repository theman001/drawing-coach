import { expect, test } from '@playwright/test';
import { addConnection, createProject, KEY, mockLLM, systemOf, uploadRefs } from './helpers.mjs';

const bearer = (h) => h.authorization === `Bearer ${KEY}`;
const CASES = [
  { provider: 'openai', url: 'https://api.openai.com/v1/chat/completions', auth: bearer, format: 'openai' },
  {
    provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', format: 'anthropic',
    auth: (h) => h['x-api-key'] === KEY && h['anthropic-version'] === '2023-06-01' && h['anthropic-dangerous-direct-browser-access'] === 'true' && !h.authorization,
  },
  {
    provider: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:generateContent', format: 'gemini',
    auth: (h) => h['x-goog-api-key'] === KEY && !h.authorization,
  },
  { provider: 'deepseek', url: 'https://api.deepseek.com/chat/completions', auth: bearer, format: 'openai' },
  { provider: 'local', key: '', url: 'http://localhost:11434/v1/chat/completions', auth: (h) => !h.authorization, format: 'openai' },
];

for (const c of CASES) {
  test(`${c.provider}: 연결 테스트의 URL·헤더·텍스트 전용 본문`, async ({ page }) => {
    const calls = await mockLLM(page);
    const logs = [];
    page.on('console', (m) => logs.push(m.text()));
    await addConnection(page, { provider: c.provider, apiKey: c.key ?? KEY });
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
    } else if (c.format === 'anthropic') {
      expect(body.max_tokens).toBeGreaterThan(0);
      expect(typeof body.messages[0].content).toBe('string');
    } else {
      expect(body.contents[0].parts).toEqual([{ text: expect.any(String) }]);
    }
    expect(logs.join('\n')).not.toContain(KEY);
  });
}

test('이미지 필드 형식: OpenAI image_url · Anthropic base64 source · Gemini inline_data', async ({ page }) => {
  const calls = await mockLLM(page);
  await page.goto('/#/settings');
  await page.evaluate(async (key) => {
    const { callLLM } = await import('/js/llm.js');
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' });
    for (const provider of ['openai', 'anthropic', 'gemini'])
      await callLLM({ provider, model: 'test-model', apiKey: key }, { system: 'SYS', text: 'TXT', images: [blob, blob] });
  }, KEY);
  expect(calls).toHaveLength(3);

  const [oa, an, ge] = calls.map((c) => c.body);
  const oaParts = oa.messages[1].content;
  expect(oaParts[0]).toEqual({ type: 'text', text: 'TXT' });
  expect(oaParts.slice(1)).toHaveLength(2);
  expect(oaParts[1].image_url.url).toMatch(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/);

  expect(an.system).toBe('SYS');
  expect(an.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: expect.stringMatching(/^[A-Za-z0-9+/=]+$/) } });
  expect(an.messages[0].content.at(-1)).toEqual({ type: 'text', text: 'TXT' });

  expect(ge.system_instruction.parts[0].text).toBe('SYS');
  expect(ge.contents[0].parts[0]).toEqual({ text: 'TXT' });
  expect(ge.contents[0].parts[1]).toEqual({ inline_data: { mime_type: 'image/jpeg', data: expect.any(String) } });
  expect(calls[2].url).toContain('/models/test-model:generateContent');
});

test('DeepSeek 텍스트 전용 모델은 이미지 요청 전에 경고하고, 취소하면 보내지 않는다', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'deepseek', model: 'deepseek-v4-pro' });
  const id = await createProject(page, '딥시크');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  let msg = '';
  page.once('dialog', (d) => { msg = d.message(); d.dismiss(); });
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await expect.poll(() => msg).toContain('이미지를 못 읽을 수도');
  await expect(page.locator('.ai-btn').first()).toBeEnabled();
  expect(calls).toHaveLength(0);
});

test('DeepSeek 비전 모델(deepseek-flash)은 경고 없이 이미지를 보낸다', async ({ page }) => {
  const calls = await mockLLM(page);
  page.on('dialog', (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
  await addConnection(page, { provider: 'deepseek', model: 'deepseek-flash' });
  const id = await createProject(page, '딥시크 비전');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  expect(calls[0].body.messages[1].content[1].type).toBe('image_url');
});
