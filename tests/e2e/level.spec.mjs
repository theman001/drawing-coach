import { addConnection, createProject, makeImages, mockLLM, promptOf, systemOf, uploadRefs, expect, test } from './helpers.mjs';

const SHEET = '| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 |';

/** 연결(이미지 모델 포함) + 레퍼런스 2장 + 스타일 시트가 있는 프로젝트 → 2단계 화면 */
async function ready(page) {
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, '진단 프로젝트');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/2`);
  await page.fill('#style-sheet', SHEET);
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();
  return id;
}

const diagnose = async (page, memo = '') => {
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  if (memo) await page.fill('#diag-memo', memo);
  await page.getByRole('button', { name: '수준 진단 받기' }).click();
};

test('수준 진단: 진단 그림 만들기(호출 2번) → 모작 올리기 → 열 항목 채점 → 수준·레이더 차트·프로젝트 카드', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  await expect(page.locator('.level-card h2')).toHaveText('수준을 아직 몰라요');

  // 진단 그림 한 장: 지시문(추론 모델) → 이미지(이미지 모델)
  const before = calls.length;
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '진단 그림' })).toBeVisible();
  expect(calls.length - before).toBe(2);
  expect(promptOf(calls[before].body)).toContain('수준 진단용 그림');
  expect(calls[before + 1].url).toContain('/images/generations');
  await expect(page.getByRole('button', { name: '다시 만들기' }).first()).toBeVisible();

  // 진단: 원본 + 내 모작 이미지 2장, 스타일 시트와 열 항목이 프롬프트에 들어간다
  const n = calls.length;
  await page.getByRole('button', { name: '수준 진단 받기' }).click();
  await expect(page.locator('.toast', { hasText: '먼저' })).toHaveCount(0);
  await expect(page.locator('.toast', { hasText: '따라 그린 그림을 올려' })).toBeVisible(); // 모작 없이는 안 보낸다
  expect(calls.length).toBe(n);
  await diagnose(page);
  await expect(page.locator('.record[data-kind=diagnosis]')).toHaveCount(1);
  const req = calls.at(-1);
  expect(promptOf(req.body)).toContain('외곽선은 안쪽 선보다 1.5배');
  for (const label of ['선/형태', '질감·브러시', '선 안정성', '명암·색 이해']) expect(promptOf(req.body)).toContain(label);
  expect(JSON.stringify(req.body).match(/data:image\/jpeg/g)).toHaveLength(2);

  // 수준과 점수: 재현도 5.5, 기본기 5.3 → 종합 5.4 = 숙련
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  await expect(page.locator('.level-card')).toContainText('진단으로 추정한 수준');
  await expect(page.locator('.level-scores')).toHaveText('재현도 5.5 · 기본기 5.3 · 종합 5.4');
  await expect(page.locator('.level-def')).toContainText('일관된 비율과 선, 명암 단계');
  await expect(page.locator('.record[data-kind=diagnosis]')).toContainText('추정 수준 숙련');
  await expect(page.locator('.record[data-kind=diagnosis] .score-big strong')).toHaveText('5.4');

  // 레이더 차트 2개(재현도 6축, 기본기 4축), 점 10개, 표, 접근성 이름
  await expect(page.locator('svg.chart')).toHaveCount(2);
  await expect(page.locator('svg.chart').first().locator('.ch-spoke')).toHaveCount(6);
  await expect(page.locator('svg.chart').last().locator('.ch-spoke')).toHaveCount(4);
  await expect(page.locator('.ch-dot')).toHaveCount(10);
  await expect(page.locator('svg.chart').first()).toHaveAttribute('aria-label', /그림체 재현도 레이더 차트.*선\/형태 7/);
  await page.locator('.ch-details summary').first().click();
  await expect(page.locator('.ch-table').first()).toContainText('질감·브러시');
  await expect(page.locator('.level-card')).toContainText('첫 측정이에요');

  // 인라인 스타일 속성 없음 (CSP)
  expect(await page.locator('.level-card [style]').count()).toBe(0);

  // 다른 단계에서도 카드가 보이고, 작업대 카드에 수준이 붙는다
  await page.goto(`/#/project/${id}/4`);
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  await page.goto('/#/projects');
  await expect(page.locator('.project-card')).toContainText('수준 숙련');

  // 다시 진단하면 이전 결과가 점선으로 겹친다
  await page.goto(`/#/project/${id}/2`);
  await diagnose(page);
  await expect(page.locator('.record[data-kind=diagnosis]')).toHaveCount(2);
  await expect(page.locator('.ch-area.prev')).toHaveCount(2);
  await expect(page.locator('.ch-legend').first()).toContainText('이전 진단');
  await expect(page.locator('.level-card')).not.toContainText('첫 측정이에요');
});

test('열 항목을 못 읽은 진단은 기록만 남고 수준은 그대로, 직접 고르면 반영되고 시작 수준은 유지', async ({ page }) => {
  await mockLLM(page);
  const id = await ready(page);
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  await diagnose(page, 'ECHO>>점수 없이 칭찬만 해요<<ECHO');
  const card = page.locator('.record[data-kind=diagnosis]');
  await expect(card).toContainText('열 항목 점수를 읽지 못했어요');
  await expect(card.locator('.score-big')).toHaveCount(0);
  await expect(page.locator('.level-card h2')).toHaveText('수준을 아직 몰라요');
  await expect(page.locator('svg.chart')).toHaveCount(0);

  // 직접 고르기: 진단 없이 응용으로
  await page.selectOption('#level-pick', '응용');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.toast', { hasText: '수준을 응용으로 바꿨어요' })).toBeVisible();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 응용');
  await expect(page.locator('.level-card')).toContainText('직접 고른 수준이에요');

  // 진단이 성공하면 진단 수준으로 다시 정한다, 그 뒤 직접 바꿔도 시작 수준(진단)은 남는다
  await diagnose(page);
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  await page.selectOption('#level-pick', '완성');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 완성');
  await expect(page.locator('.level-card')).toContainText('시작은 숙련');
});

test('진단 답장 속 HTML·스크립트는 실행되지 않고, 차트에는 인라인 스타일·이벤트 속성이 없다', async ({ page }) => {
  await mockLLM(page);
  const id = await ready(page);
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  const lines = ['선/형태', '비율', '명암', '색', '질감·브러시', '구도', '선 안정성', '형태 관찰', '비율 감각', '명암·색 이해'].map((l) => `- ${l}: 6/10`).join('\n');
  await diagnose(page, `ECHO>><img src=x onerror="window.__xss=1"><script>window.__xss=1</script>\n${lines}<<ECHO`);
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 응용'); // 전부 6점이면 종합 6 = 응용
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(page.locator('.record[data-kind=diagnosis] img[src="x"]')).toHaveCount(0);
  await expect(page.locator('.record[data-kind=diagnosis]')).toContainText('<script>window.__xss=1</script>'); // 글자 그대로 보인다
  const bad = await page.evaluate(() => [...document.querySelectorAll('.level-card *')].flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => n === 'style' || n.startsWith('on')));
  expect(bad).toEqual([]);
  expect(id).toBeTruthy();
});

test('스타일 시트 없이는 진단 그림을 만들 수 없고, 수준 정보가 백업으로 왕복한다', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, '시트 없는 프로젝트');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await expect(page.getByRole('button', { name: '진단 그림 만들기' })).toHaveCount(0);
  await expect(page.locator('.card', { hasText: '수준 진단' })).toContainText('스타일 시트를 저장하면');
  await page.goto(`/#/project/${id}/3`); // 2단계에선 진단 상자가 같은 안내를 하니 카드는 다른 단계에서 보여 준다
  await expect(page.locator('.level-card')).toContainText('스타일 시트를 저장하면 진단을 받을 수 있어요');
  await page.goto(`/#/project/${id}/2`);

  await page.selectOption('#level-pick', '숙련');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  const backup = await page.evaluate(async () => (await import('/js/backup.js')).buildBackup());
  expect(backup.projects[0].level).toEqual({ start: '숙련', current: '숙련', diagnosed: false });
});

test('수준별 코칭: 코치 노트에 수준 목표, 요청의 시스템 프롬프트에 수준 지침, 모작 피드백의 지적 개수가 수준을 따른다', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  const setLevel = async (name) => {
    await page.selectOption('#level-pick', name);
    await page.getByRole('button', { name: '수준 바꾸기' }).click();
    await expect(page.locator('.level-card h2')).toHaveText(`현재 수준: ${name}`);
  };
  const copyOnce = async () => {
    const before = calls.length;
    await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
    await page.getByRole('button', { name: '모작 피드백 받기' }).click();
    await expect.poll(() => calls.length).toBeGreaterThan(before);
    return calls.at(-1).body;
  };

  await setLevel('기초');
  // 2단계(해부·진단)는 지금 수준에 끌려가면 안 된다
  const n0 = calls.length;
  await page.getByRole('button', { name: '그림체 해부하기' }).click();
  await expect(page.locator('.record[data-kind=dissect]')).toHaveCount(1);
  expect(systemOf(calls[n0].body)).not.toContain('## 학습자 수준');

  await page.goto(`/#/project/${id}/3`);
  await expect(page.locator('.coach-note .level-goal')).toContainText('기초 수준에서는 핵심 규칙 3개만 챙겨요');
  let body = await copyOnce();
  expect(systemOf(body)).toContain('## 학습자 수준: 기초 (다음 목표: 숙련)');
  expect(systemOf(body)).toContain('이 수준에서 이번 단계의 초점: 핵심 규칙 3개만 챙겨요');
  expect(promptOf(body)).toContain('다른 점 1개');
  expect(promptOf(body)).toMatch(/잘한 점.*칭찬/);
  expect(promptOf(body)).toContain('그림체 규칙을 안 지킨 것 / 드로잉 기본 스킬이 모자란 것');
  await expect(page.locator('.record[data-kind=copyFeedback] .score-big')).toHaveCount(1); // 점수와 "다음에 고칠 것" 줄은 그대로

  await setLevel('완성');
  await expect(page.locator('.coach-note .level-goal')).toContainText('완성 수준에서는 질감·빛·재질');
  body = await copyOnce();
  expect(systemOf(body)).toContain('## 학습자 수준: 완성 (가장 높은 수준)');
  expect(promptOf(body)).toContain('다른 점 2~3개');
});
