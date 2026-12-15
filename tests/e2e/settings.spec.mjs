import { expect, test } from '@playwright/test';

test('첫 접속 → 설정 화면 → 연결 등록·수정·기본 지정·삭제', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole('heading', { name: /어서 와요/ })).toBeVisible();
  await expect(page.locator('.notice')).toContainText('평문');

  // provider defaults + datalist suggestions
  await expect(page.locator('#conn-model')).toHaveValue('gpt-6.3-astra');
  await expect(page.locator('#conn-base')).toHaveValue('https://api.openai.com/v1');
  await expect(page.locator('#model-options option')).toHaveCount(5);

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
  await page.fill('#conn-model', 'gpt-6-luna');
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toHaveCount(1);
  await expect(gpt.locator('.conn-name')).toHaveText('내 GPT (수정)');
  await expect(gpt).toContainText('gpt-6-luna');

  // second connection, switching provider refills model/base
  await page.selectOption('#conn-provider', 'anthropic');
  await expect(page.locator('#conn-model')).toHaveValue('claude-opus-5-5');
  await expect(page.locator('#conn-base')).toHaveValue('https://api.anthropic.com');
  await page.fill('#conn-key', 'sk-ant-xyz-987654321');
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toHaveCount(2);
  const claude = page.locator('.conn', { hasText: 'Anthropic (Claude)' });

  // set default
  await claude.getByRole('button', { name: '기본으로 지정' }).click();
  await expect(claude.locator('.badge')).toHaveText('기본');
  await expect(gpt.locator('.badge')).toHaveCount(0);

  // survives reload (IndexedDB)
  await page.reload();
  await expect(page.locator('.conn')).toHaveCount(2);
  await expect(claude.locator('.badge')).toHaveText('기본');

  // delete the default → the other one becomes default
  page.once('dialog', (d) => d.accept());
  await claude.getByRole('button', { name: '삭제' }).click();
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
  await page.fill('#conn-base', 'ftp://example.com');
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.toast.error')).toContainText('http://');
  await expect(page.locator('.conn')).toHaveCount(0);
});
