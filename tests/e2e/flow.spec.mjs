import { addConnection, countRows, createProject, makeImages, mockLLM, promptOf, systemOf, expect, test, useRefPractice } from './helpers.mjs';

// 이미지 조각: chat/completions(image_url) · OpenAI Responses(input_image) 어느 쪽이든
const imageParts = (body) => { const c = body.messages?.at(-1).content ?? body.input?.[0]?.content; return Array.isArray(c) ? c.filter((p) => p.type === 'image_url' || p.type === 'input_image') : []; };
const pill = (page, n) => page.locator('.step-pill').nth(n - 1);

test('프로젝트 생성 → 1~5단계 → 기록 표시 → 목록 진행률', async ({ page }) => {
  test.setTimeout(90_000);
  const calls = await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '파스텔 동화풍', '내 캐릭터를 이 그림체로 그리기');

  // ---- 1. 수집 (transparent PNG goes in too)
  await expect(page.locator('.step-pill[aria-current=step] .step-title')).toHaveText('수집');
  await expect(pill(page, 1)).not.toHaveClass(/done/);
  const refs = [...(await makeImages(page, 2)), ...(await makeImages(page, 1, { w: 3000, h: 2000, transparent: true }))];
  await page.setInputFiles('.dropzone input[type=file]', refs);
  await expect(page.locator('.thumb-wrap')).toHaveCount(3);
  await expect(pill(page, 1)).toHaveClass(/done/);
  // stored as JPEG, long side ≤ 1568
  const stored = await page.evaluate(() => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      e.target.result.transaction('images').objectStore('images').getAll().onsuccess = (r) =>
        ok(r.target.result.map((i) => ({ type: i.blob.type, w: i.width, h: i.height })));
    };
  }));
  expect(stored.every((i) => i.type === 'image/jpeg')).toBe(true);
  expect(Math.max(...stored.map((i) => Math.max(i.w, i.h)))).toBe(1568);
  await page.fill('#project-style', '굵은 외곽선, 파스텔 톤');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.locator('.toast', { hasText: '저장했어요' })).toBeVisible();
  // lightbox
  await page.locator('.thumb-btn').first().click();
  await expect(page.locator('#lightbox')).toBeVisible();
  await page.locator('.lightbox-close').click();
  await expect(page.locator('#lightbox')).toBeHidden();

  // ---- 2. 해부
  await page.getByRole('link', { name: '2단계 해부로' }).click();
  await expect(page.locator('.choice input:checked')).toHaveCount(3);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record table')).toBeVisible();
  expect(imageParts(calls.at(-1).body)).toHaveLength(3);
  expect(systemOf(calls.at(-1).body)).toContain('대신 그려 주지 않는다');
  await expect(pill(page, 2)).not.toHaveClass(/done/);
  await page.getByRole('button', { name: /이 결과를 스타일 시트로 사용/ }).click();
  await expect(page.locator('#style-sheet')).toHaveValue(/외곽선은 안쪽 선보다 1\.5배/);
  await expect(pill(page, 2)).toHaveClass(/done/);

  // ---- 3. 연습 (레슨)
  await page.getByRole('link', { name: '3단계 연습으로' }).click();
  await expect(page.locator('.lesson-row')).toHaveCount(6); // 수준을 모르면 기초 6개
  await expect(page.locator('.tools-box')).toContainText('Procreate'.toUpperCase());
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.fill('#lesson-memo', '눈 각도가 어려웠어요');
  await useRefPractice(page);
  await page.getByRole('button', { name: /레슨 피드백 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record')).toContainText('다음에 고칠 것');
  await expect(page.locator('.record .score-big')).toContainText('6'); // 레슨 피드백도 점수(6/10)를 큰 숫자로
  await expect(page.locator('.record .badge', { hasText: '6/10' })).toBeVisible();
  await expect(page.locator('.record .md')).not.toContainText('점수:'); // 점수 줄은 본문에서 뺀다
  await expect(page.locator('.score-summary')).toHaveText('평균 6.0점 · 최근 6점 (채점 1번)');
  expect(promptOf(calls.at(-1).body)).toContain('점수: N/10');
  await expect(page.locator('.record .thumb')).toHaveCount(2); // original + copy
  const sys3 = systemOf(calls.at(-1).body);
  expect(sys3).toContain('기준 시트: 스타일 시트');
  expect(sys3).toContain('외곽선은 안쪽 선보다 1.5배');
  expect(sys3).toContain('내 캐릭터를 이 그림체로 그리기');
  expect(sys3).toContain('굵은 외곽선, 파스텔 톤');
  expect(promptOf(calls.at(-1).body)).toContain('눈 각도가 어려웠어요');
  expect(imageParts(calls.at(-1).body)).toHaveLength(2);
  await expect(page.locator('.check-chips .chip')).toHaveCount(3); // 체크 항목별 ○△× (B1은 3개)
  await expect(page.locator('.check-chips .chip.o')).toHaveCount(1);
  // 약점 미니 과제 (옛 드릴): 가장 최근 레슨 피드백에서 이어진다
  await page.getByRole('button', { name: /약점 미니 과제 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(2);
  expect(promptOf(calls.at(-1).body)).toContain('최근에 받은 피드백 1건');
  expect(promptOf(calls.at(-1).body)).toContain('다음에 고칠 것');
  await page.locator('.mini-task summary').click();
  await page.setInputFiles('.mini-task input[type=file]', await makeImages(page, 2));
  await page.getByRole('button', { name: /결과 확인 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(3);
  expect(imageParts(calls.at(-1).body)).toHaveLength(2);

  await expect(page.locator('.criteria')).toContainText('0 / 6'); // 레슨을 완료로 표시해야 올라간다
  await page.getByRole('button', { name: '이 레슨 완료로 표시' }).click();
  await expect(page.locator('.toast', { hasText: '선 긋기 레슨 완료' })).toBeVisible();
  await expect(page.locator('.criteria')).toContainText('1 / 6');
  await page.check('#step-done');
  await expect(pill(page, 3)).toHaveClass(/done/);


  // ---- 4. 변주
  await page.getByRole('link', { name: '4단계 변주로' }).click();
  await expect(page.locator('.score-summary')).toHaveText('아직 채점 기록이 없어요.');
  await page.fill('#vary-subject', '고양이');
  await page.getByRole('button', { name: /적용 규칙 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await page.fill('#vary-subject', '고양이');
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: /일치도 채점 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(2);
  await expect(page.locator('.record .badge.ok')).toHaveText('8/10');
  await expect(page.locator('.score-summary')).toHaveText('평균 8.0점 · 7점 이상 1장 (채점 1번)');
  expect(promptOf(calls.at(-1).body)).toContain('외곽선 1.5배'); // the rules for this subject travel along

  // ---- 5. 자기화
  await page.getByRole('link', { name: '5단계 자기화로' }).click();
  await page.getByRole('button', { name: /2단계 시트 불러오기/ }).click();
  await expect(page.locator('#my-sheet')).toHaveValue(/외곽선은 안쪽 선보다/);
  await page.fill('#my-sheet', `${await page.inputValue('#my-sheet')}\n| 눈 | 얼굴 폭의 1/4 |`);
  await page.getByRole('button', { name: '내 시트 저장' }).click();
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 2));
  await page.getByRole('button', { name: /일관성 체크 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record h4')).toHaveText(  // ## → h4 (page owns h1/h2)
    ['흔들리는 항목', '잘 지킨 항목', '다음에 의식할 규칙', '그림 실력 팁', 'Procreate 꿀팁']);
  await expect(page.locator('.record .rule-box.blue')).toHaveCount(2); // 팁 둘도 색 상자(제목을 못 알아보면 전체가 평범한 마크다운이 된다)
  const sys6 = systemOf(calls.at(-1).body);
  expect(sys6).toContain('내 스타일 시트 v1');
  expect(sys6).toContain('얼굴 폭의 1/4');

  // ---- list: progress + reopening lands on the first open step
  await page.goto('/#/projects');
  const card = page.locator('.project-card', { hasText: '파스텔 동화풍' });
  await expect(card.locator('.progress-text')).toHaveText('3 / 5 완료');
  await expect(card.locator('.now')).toHaveText('4단계 변주');
  await expect(card.locator('.cover img')).toBeVisible();
  await card.locator('h3 a').click();
  await expect(page).toHaveURL(new RegExp(`#/project/${id}/5$`));
  expect(await countRows(page, 'records')).toBe(7);
});

test('프로젝트 이름 변경, 삭제하면 이미지와 기록도 함께 지운다', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page);
  const id = await createProject(page, '지울 프로젝트');
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 2));
  await expect(page.locator('.thumb-wrap')).toHaveCount(2);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  const keep = await createProject(page, '남길 프로젝트');
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await expect(page.locator('.thumb-wrap')).toHaveCount(1);

  await page.goto('/#/projects');
  const card = page.locator('.project-card', { hasText: '지울 프로젝트' });
  page.once('dialog', (d) => d.accept('새 이름'));
  await card.locator('.menu summary').click(); // rename / delete live in the card's ⋯ menu
  await card.getByRole('button', { name: '이름 변경' }).click();
  const renamed = page.locator('.project-card', { hasText: '새 이름' });
  await expect(renamed).toBeVisible();

  let msg = '';
  page.once('dialog', (d) => { msg = d.message(); d.accept(); });
  await renamed.locator('.menu summary').click();
  await renamed.getByRole('button', { name: '삭제' }).click();
  await expect(page.locator('.project-card')).toHaveCount(1);
  expect(msg).toContain('이미지 2장');
  expect(msg).toContain('AI 기록 1개');
  expect(await countRows(page, 'images')).toBe(1);
  expect(await countRows(page, 'records')).toBe(0);
  await expect(page.locator(`.project-card[data-id="${keep}"]`)).toBeVisible();
});
