import { expect, pickProvider, test } from './helpers.mjs';

test('첫 접속 → 홈 → 설정 화면 → 연결 등록·수정·기본 지정·삭제', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('내 손의 것');
  await expect(page.locator('.principle')).toHaveCount(3);
  await page.click('#start-cta'); // 연결이 없으면 설정으로
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole('heading', { name: /어서 와요/ })).toBeVisible();
  await expect(page.locator('.notice')).toContainText('평문');

  // only the three platforms; each one fills its own reasoning + image model lists
  await expect(page.locator('#conn-provider label')).toHaveText(['OpenAI (GPT)', 'Google (Gemini)', 'xAI (Grok)']);
  await expect(page.locator('#conn-model')).toHaveValue('gpt-6.3-astra');
  await expect(page.locator('#conn-image-model')).toHaveValue('gpt-image-2.6-sunburst');
  await expect(page.locator('#conn-base')).toHaveValue('https://api.openai.com/v1');
  await expect(page.locator('#conn-model option')).toHaveCount(5);
  await expect(page.locator('#conn-image-model option')).toHaveCount(4);
  await pickProvider(page, 'gemini');
  await expect(page.locator('#conn-model')).toHaveValue('gemini-4-carbon');
  await expect(page.locator('#conn-image-model')).toHaveValue('gemini-nano-banana-3');
  await expect(page.locator('#conn-image-model option')).toContainText(['gemini-3-pro-image']);
  await pickProvider(page, 'openai');
  await expect(page.locator('#conn-base')).toHaveValue('https://api.openai.com/v1');

  // key show/hide toggle
  await page.fill('#conn-key', 'sk-secret-abcdefgh1234');
  await expect(page.locator('#conn-key')).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: '보기' }).click();
  await expect(page.locator('#conn-key')).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '숨기기' }).click();
  await expect(page.locator('#conn-key')).toHaveAttribute('type', 'password');

  // create
  await page.fill('#conn-name', '내 GPT');
  await page.click('#conn-form button[type=submit]');
  const gpt = page.locator('.conn', { hasText: 'OpenAI (GPT)' });
  await expect(gpt.locator('.conn-name')).toHaveText('내 GPT');
  await expect(gpt.locator('.conn-key')).toHaveText('sk-••••1234');
  await expect(gpt).not.toContainText('secret');
  await expect(gpt.locator('.badge')).toHaveText('기본');

  // edit
  await gpt.getByRole('button', { name: '수정' }).click();
  await expect(page.locator('#conn-name')).toHaveValue('내 GPT');
  await expect(page.locator('#conn-key')).toHaveValue('sk-secret-abcdefgh1234');
  await page.fill('#conn-name', '내 GPT (수정)');
  await expect(page.locator('#conn-image-model')).toHaveValue('gpt-image-2.6-sunburst');
  await page.selectOption('#conn-model', 'gpt-6-luna');
  await page.selectOption('#conn-image-model', 'gpt-image-2.5-flare');
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toHaveCount(1);
  await expect(gpt.locator('.conn-name')).toHaveText('내 GPT (수정)');
  await expect(gpt).toContainText('gpt-6-luna');
  await expect(gpt).toContainText('gpt-image-2.5-flare');

  // second connection, switching provider refills models/base
  await pickProvider(page, 'xai');
  await expect(page.locator('#conn-model')).toHaveValue('grok-4.7');
  await expect(page.locator('#conn-image-model')).toHaveValue('grok-imagine-image-2.0');
  await expect(page.locator('#conn-base')).toHaveValue('https://api.x.ai/v1');
  await page.fill('#conn-key', 'xai-xyz-987654321');
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toHaveCount(2);
  const grok = page.locator('.conn', { hasText: 'xAI (Grok)' });

  // set default
  await grok.getByRole('button', { name: '기본으로 지정' }).click();
  await expect(grok.locator('.badge')).toHaveText('기본');
  await expect(gpt.locator('.badge')).toHaveCount(0);

  // survives reload (IndexedDB)
  await page.reload();
  await expect(page.locator('.conn')).toHaveCount(2);
  await expect(grok.locator('.badge')).toHaveText('기본');

  // delete the default → the other one becomes default
  page.once('dialog', (d) => d.accept());
  await grok.getByRole('button', { name: '삭제' }).click();
  await expect(page.locator('.conn')).toHaveCount(1);
  await expect(gpt.locator('.badge')).toHaveText('기본');

  // delete the last → welcome again
  page.once('dialog', (d) => d.accept());
  await gpt.getByRole('button', { name: '삭제' }).click();
  await expect(page.getByRole('heading', { name: /어서 와요/ })).toBeVisible();
});

test('잘못된 Base URL은 저장하지 않는다', async ({ page }) => {
  await page.goto('/#/settings');
  await page.fill('#conn-key', 'sk-abc-12345678');
  for (const bad of ['ftp://example.com', 'http://192.168.0.10:11434/v1', 'http://api.openai.com/v1']) {
    await page.fill('#conn-base', bad);
    await page.click('#conn-form button[type=submit]');
    await expect(page.locator('.toast.error', { hasText: 'https://' }).first()).toBeVisible();
    await expect(page.locator('.conn')).toHaveCount(0);
  }
});

test('없어진 플랫폼(옛 버전의 Claude 연결 등)은 지우기만 할 수 있다', async ({ page }) => {
  await page.goto('/#/settings');
  await page.evaluate(() => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      const t = e.target.result.transaction('connections', 'readwrite');
      t.objectStore('connections').put({ id: 'old', provider: 'anthropic', name: '옛 Claude', model: 'claude-x', apiKey: 'k', baseUrl: 'https://api.anthropic.com', createdAt: 1 });
      t.oncomplete = ok;
    };
  }));
  await page.reload();
  const old = page.locator('.conn', { hasText: '옛 Claude' });
  await expect(old).toContainText('이제 지원하지 않는 플랫폼이에요');
  await expect(old.getByRole('button')).toHaveText(['삭제']);
  page.once('dialog', (d) => d.accept());
  await old.getByRole('button', { name: '삭제' }).click();
  await expect(page.getByRole('heading', { name: /어서 와요/ })).toBeVisible();
});

test('API 키 받는 법 모달: 선택한 플랫폼의 링크·절차, 외부 링크는 안전하게 열린다', async ({ page }) => {
  await page.goto('/#/settings');
  const expected = { openai: 'platform.openai.com/api-keys', gemini: 'aistudio.google.com/apikey', xai: 'console.x.ai' };
  for (const [key, host] of Object.entries(expected)) {
    await pickProvider(page, key);
    await page.click('#key-help');
    const dlg = page.locator('dialog.guide');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('.guide-steps li').first()).toBeVisible();
    const first = dlg.locator('.guide-links a').first();
    await expect(first).toHaveAttribute('href', new RegExp(host));
    for (const a of await dlg.locator('.guide-links a').all()) {
      await expect(a).toHaveAttribute('target', '_blank');
      await expect(a).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(a).toHaveAttribute('href', /^https:\/\//);
    }
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
  }
});
