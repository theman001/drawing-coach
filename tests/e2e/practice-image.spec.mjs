import { addConnection, countRows, createProject, KEY, mockLLM, promptOf, systemOf, uploadRefs, expect, test, openLesson } from './helpers.mjs';

const SHEET = '| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 |';
const PNG_BRIEF = /A pastel storybook-style hand study/;

/** 연결 + 레퍼런스 2장 + 스타일 시트가 있는 프로젝트. */
async function ready(page, conn = {}) {
  await addConnection(page, conn);
  const id = await createProject(page, '연습 그림 프로젝트', '동화풍 캐릭터');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/2`);
  await page.fill('#style-sheet', SHEET);
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();
  return id;
}
const card = (page) => page.locator('.record[data-kind=practiceImage]');
const storedKinds = (page) => page.evaluate(() => new Promise((ok) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    e.target.result.transaction('images').objectStore('images').getAll().onsuccess = (r) => ok(r.target.result.map((i) => ({ kind: i.kind, type: i.blob.type })));
  };
}));

test('3단계 레슨: 연습 그림 만들기 → 호출 2번(지시문 → 이미지) → AI 생성 카드, 다시 만들기, 삭제', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  await page.goto(`/#/project/${id}/3`);
  await expect(page.locator('.step-pill[aria-current=step] .step-title')).toHaveText('연습');
  const before = calls.length;
  await openLesson(page, 'B3');
  await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
  await expect(card(page)).toHaveCount(1);

  // 0) 레슨 소재 정하기(처음 한 번)  1) 지시문(추론 모델, 이미지 지시문용 시스템 프롬프트)  2) 이미지(이미지 모델)  3) 난이도 점검(비전)
  expect(calls.length - before).toBe(4);
  const [fill, brief, draw, check] = calls.slice(before);
  expect(promptOf(fill.body)).toContain('연습할 소재를 정해 줘');
  expect(systemOf(brief.body)).toContain('달걀 한 개'); // 정해진 소재가 지시문 요청에 실린다
  expect(promptOf(check.body)).toContain('난이도 기준 안에 있는지');
  expect(JSON.stringify(check.body)).toContain('data:image/');
  expect(brief.url).toContain('/chat/completions');
  expect(systemOf(brief.body)).toContain('이미지 지시문');
  expect(systemOf(brief.body)).toContain('외곽선은 안쪽 선보다 1.5배');
  expect(systemOf(brief.body)).not.toContain('그림을 생성하거나');
  expect(promptOf(brief.body)).toContain('형태로 쪼개 보기'); // 레슨 제목
  expect(draw.url).toBe('https://api.openai.com/v1/images/generations');
  expect(draw.body.model).toBe('gpt-image-2.5-flare');
  expect(draw.body.prompt).toMatch(PNG_BRIEF);

  await expect(card(page).locator('.badge', { hasText: '레슨 그림' })).toBeVisible();
  await expect(card(page).locator('img')).toHaveCount(1);
  await expect(card(page)).toContainText('AI가 만든 그림이에요');
  await expect(card(page).locator('details')).toContainText('pastel storybook-style'); // 지시문 (md 텍스트)
  expect((await storedKinds(page)).filter((i) => i.kind === 'gen')).toEqual([{ kind: 'gen', type: 'image/jpeg' }]);

  // 단계 완료·1단계 레퍼런스·2단계 분석 선택지에는 섞이지 않는다
  await page.goto(`/#/project/${id}/1`);
  await expect(page.locator('.thumb-wrap')).toHaveCount(2);
  await page.goto(`/#/project/${id}/2`);
  await expect(page.locator('.choice')).toHaveCount(2);
  await page.goto(`/#/project/${id}/3`);
  await expect(page.locator('.step-pill').nth(2)).not.toHaveClass(/done/);

  // 다시 만들기: 소재는 이미 정해졌으니 호출 3번(지시문·이미지·점검), 새 기록
  await page.getByRole('button', { name: /다시 만들기/ }).click();
  await expect(card(page)).toHaveCount(2);
  expect(calls.length - before).toBe(7);

  // 삭제하면 생성 이미지도 함께 지워진다 (레퍼런스 2장은 남는다)
  page.once('dialog', (d) => d.accept());
  await card(page).first().getByRole('button', { name: /삭제/ }).click();
  await expect(card(page)).toHaveCount(1);
  page.once('dialog', (d) => d.accept());
  await card(page).first().getByRole('button', { name: /삭제/ }).click();
  await expect(card(page)).toHaveCount(0);
  expect(await countRows(page, 'images')).toBe(2);
});

test('5단계: 그릴 대상이 비면 호출 없이 안내, 대상이 있으면 소재 그림 + 적용 규칙 반영', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page, { provider: 'openai' });
  await page.goto(`/#/project/${id}/5`);
  const before = calls.length;
  await page.getByRole('button', { name: /소재 그림 만들기/ }).click();
  await expect(page.locator('.toast', { hasText: '그릴 대상' })).toBeVisible();
  expect(calls.length).toBe(before);

  await page.fill('#vary-subject', '자전거 타는 할머니');
  await page.getByRole('button', { name: /소재 그림 만들기/ }).click();
  await expect(card(page)).toHaveCount(1);
  expect(promptOf(calls[before].body)).toContain('자전거 타는 할머니');
  await expect(card(page).locator('.badge', { hasText: '자전거 타는 할머니' })).toBeVisible();
});

for (const [provider, imageModel, url, check] of [
  ['openai', 'gpt-image-2.6-flare', 'https://api.openai.com/v1/images/generations', (c) => {
    expect(c.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(c.body).toMatchObject({ model: 'gpt-image-2.6-flare', n: 1 });
    expect(c.body.response_format).toBeUndefined();
  }],
  ['xai', 'grok-imagine-image', 'https://api.x.ai/v1/images/generations', (c) => {
    expect(c.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(c.body).toMatchObject({ model: 'grok-imagine-image', response_format: 'b64_json' });
  }],
  ['gemini', 'gemini-3.1-flash-image', 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent', (c) => {
    expect(c.headers['x-goog-api-key']).toBe(KEY);
    expect(c.body.generationConfig.responseModalities).toEqual(['TEXT', 'IMAGE']);
  }],
]) {
  test(`플랫폼별 이미지 요청 형식: ${provider}`, async ({ page }) => {
    const calls = await mockLLM(page);
    const id = await ready(page, { provider, imageModel });
    await page.goto(`/#/project/${id}/3`);
    const before = calls.length;
    await openLesson(page, 'B3');
    await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
    await expect(card(page)).toHaveCount(1);
    const draw = calls[before + 2]; // 0 소재, 1 지시문, 2 이미지
    expect(draw.url).toBe(url);
    expect(JSON.stringify(draw)).not.toContain('"prompt":"undefined"');
    check(draw);
    expect(draw.url).not.toContain(KEY);
  });
}

test('이미지 호출이 실패하면 기록도 이미지도 남지 않고, 오류 문구에 키가 없다', async ({ page }) => {
  await mockLLM(page, undefined, () => ({ status: 500, body: { error: { message: `boom ${KEY}` } } }));
  const id = await ready(page, { provider: 'openai' });
  await page.goto(`/#/project/${id}/3`);
  const [imagesBefore, recordsBefore] = [await countRows(page, 'images'), await countRows(page, 'records')];
  await openLesson(page, 'B3');
  await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
  await expect(page.locator('.status.error')).toContainText('AI 서버가 잠깐 아픈가 봐요');
  expect(await page.locator('.status.error').textContent()).not.toContain(KEY);
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.live-card')).toHaveCount(0);
  expect(await countRows(page, 'images')).toBe(imagesBefore);
  expect(await countRows(page, 'records')).toBe(recordsBefore);
});

test('이미지가 아닌 응답(SVG)은 버리고 저장하지 않는다', async ({ page }) => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  await mockLLM(page, undefined, () => svg);
  const id = await ready(page, { provider: 'openai' });
  await page.goto(`/#/project/${id}/3`);
  const imagesBefore = await countRows(page, 'images');
  await openLesson(page, 'B3');
  await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
  await expect(page.locator('.status.error')).toContainText('올바른 이미지');
  await expect(card(page)).toHaveCount(0);
  expect(await countRows(page, 'images')).toBe(imagesBefore);
});

test('이미지 모델이 비어 있는 연결(옛 연결·백업)은 호출 없이 설정으로 안내한다', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page, { provider: 'openai' });
  await page.evaluate(() => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      const t = e.target.result.transaction('connections', 'readwrite');
      const s = t.objectStore('connections');
      s.getAll().onsuccess = (r) => { for (const c of r.target.result) s.put({ ...c, imageModel: '' }); };
      t.oncomplete = ok;
    };
  }));
  await page.goto(`/#/project/${id}/3`);
  const before = calls.length;
  await openLesson(page, 'B3');
  await page.getByRole('button', { name: /연습 그림 만들기/ }).click();
  await expect(page.locator('.status.error')).toContainText('이미지 생성 모델');
  await expect(page.locator('.status.error a')).toHaveAttribute('href', '#/settings');
  expect(calls.length).toBe(before);
});

test('남이 준 백업의 연습 그림 기록(지시문·메타에 HTML/스크립트)도 글자 그대로만 보이고 요소가 생기지 않는다', async ({ page }) => {
  const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>[x](javascript:alert(1))';
  const backup = {
    app: 'drawing-coach', version: 1, connections: [],
    projects: [{ id: 'p1', name: '위조', createdAt: 1, updatedAt: 1 }],
    images: [{ id: 'i1', projectId: 'p1', step: 4, kind: 'gen', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', createdAt: 1 }],
    records: [{ id: 'r1', projectId: 'p1', step: 4, kind: 'practiceImage', text: evil, prompt: 'p', imageIds: ['i1'], meta: { focus: evil, subject: evil }, model: evil, createdAt: 1 }],
  };
  await page.goto('/#/data');
  page.once('dialog', (d) => d.accept());
  await page.setInputFiles('#backup-import', { name: 'evil.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page).toHaveURL(/#\/projects$/);
  await page.goto('/#/project/p1/3');
  const rec = card(page);
  await expect(rec).toHaveCount(1);
  await rec.locator('summary').click();
  await expect(rec.locator('details')).toContainText('<script>window.__pwned=1</script>'); // 글자 그대로
  expect(await rec.locator('script, a:not(.thumb-btn), svg, iframe, [onerror]').count()).toBe(0);
  expect(await rec.locator('img').count()).toBe(1); // 생성 그림 썸네일 하나뿐 (지시문 속 <img>는 요소가 아니다)
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});
