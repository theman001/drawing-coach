import { addConnection, countRows, createProject, KEY, makeImages, mockLLM, uploadRefs, expect, test, useRefPractice } from './helpers.mjs';

const CASES = [
  { name: '401 키 오류', reply: { status: 401, body: { error: { message: `Incorrect API key provided: ${KEY}` } } }, expect: 'API 키가 통과되지 않았어요' },
  { name: '404 모델명', reply: { status: 404, body: { error: { message: 'The model does not exist' } } }, expect: '모델이나 주소를 찾지 못했어요' },
  { name: '429 한도', reply: { status: 429, body: { error: { message: 'Rate limit reached' } } }, expect: '요청 한도에 걸렸어요' },
  { name: '네트워크/CORS 실패', reply: 'abort', expect: '서버에 연결하지 못했어요' },
];

async function setup(page, reply) {
  const calls = await mockLLM(page, () => reply);
  await addConnection(page);
  const id = await createProject(page, '오류 테스트');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/3`);
  return calls;
}

for (const c of CASES) {
  test(`${c.name}: 안내 문구 + 업로드 롤백`, async ({ page }) => {
    const calls = await setup(page, c.reply);
    expect(await countRows(page, 'images')).toBe(1);
    await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
    await useRefPractice(page);
    await page.getByRole('button', { name: /레슨 피드백 받기/ }).click();
    const status = page.locator('.status.error');
    await expect(status).toContainText(c.expect);
    await expect(status).toContainText('방금 올린 이미지는 저장하지 않았어요');
    await expect(status).not.toContainText(KEY); // key echoed by the server is redacted
    await expect(page.getByRole('button', { name: /레슨 피드백 받기/ })).toBeEnabled();
    expect(calls).toHaveLength(1);
    expect(await countRows(page, 'images')).toBe(1); // the copy was rolled back
    expect(await countRows(page, 'records')).toBe(0);
  });
}

test('Gemini의 400 "API key not valid"도 키 오류로 안내', async ({ page }) => {
  await mockLLM(page, () => ({ status: 400, body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } } }));
  await addConnection(page, { provider: 'gemini' });
  await page.getByRole('button', { name: '연결 테스트' }).click();
  await expect(page.locator('.conn .status.error')).toContainText('API 키가 통과되지 않았어요');
});

test('3분 타임아웃: 요청을 멈추고 안내, 업로드 롤백', async ({ page }) => {
  await page.clock.install();
  const calls = await setup(page, 'hang');
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await useRefPractice(page);
  await page.getByRole('button', { name: /레슨 피드백 받기/ }).click();
  await expect(page.locator('.status.busy')).toContainText('최대 3분');
  await expect.poll(() => calls.length).toBe(1); // timer is armed once the request is in flight
  await page.clock.runFor(181_000);
  await expect(page.locator('.status.error')).toContainText('180초 동안 답이 없어서');
  expect(await countRows(page, 'images')).toBe(1);
});

test('연결이 없으면 AI 대신 설정으로 안내', async ({ page }) => {
  const id = await createProject(page, '연결 없음');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await expect(page.locator('.status.error')).toContainText('먼저 AI 코치를 연결해 주세요');
  await expect(page.locator('.status.error a')).toHaveAttribute('href', '#/settings');
});

test('Safari 비공개 탭(이미지 저장 불가): 멈추지 않고 일반 탭을 안내', async ({ browser, browserName }) => {
  test.skip(browserName !== 'webkit', 'IndexedDB가 Blob을 거절하는 건 WebKit 비영속(비공개 브라우징) 세션뿐');
  const ctx = await browser.newContext(); // ephemeral = Safari Private Browsing
  const page = await ctx.newPage();
  await createProject(page, '비공개 탭');
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await expect(page.locator('.status.error')).toContainText('일반 탭에서 열어 주세요');
  expect(await countRows(page, 'images')).toBe(0);
  await ctx.close();
});
