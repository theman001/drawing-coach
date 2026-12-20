import { cannedReply, TINY_PNG_B64 } from '../fake-llm.mjs';
import { addConnection, createProject, makeImages, mockLLM, promptOf, systemOf, uploadRefs, expect, test, useRefPractice, finishLessons } from './helpers.mjs';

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

test('수준 진단: 진단 그림 만들기(호출 3번: 지시문·이미지·검수) → 모작 올리기 → 열 항목 채점 → 수준·레이더 차트·프로젝트 카드', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  await expect(page.locator('.level-card h2')).toHaveText('수준을 아직 몰라요');

  // 진단 그림 한 장: 지시문(추론 모델) → 이미지(이미지 모델) → 채점 근거가 보이는지 검수(비전)
  const before = calls.length;
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '진단 그림' })).toBeVisible();
  expect(calls.length - before).toBe(3); // 근거가 다 보이면 다시 그리지 않는다
  expect(promptOf(calls[before].body)).toContain('수준 진단용 그림');
  expect(promptOf(calls[before].body)).toContain('곧은 선과 굽은 선'); // 채점 근거 요구
  expect(calls[before + 1].url).toContain('/images/generations');
  expect(promptOf(calls[before + 2].body)).toContain('여섯 요소가 각각');
  expect(JSON.stringify(calls[before + 2].body)).toContain('data:image/'); // 검수에는 방금 그린 그림이 간다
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
  await expect(page.locator('.level-scores')).toHaveText('진단 재현도 5.5 · 기본기 5.3 · 종합 5.4');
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
  await page.goto(`/#/project/${id}/3`);
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  await page.goto('/#/projects');
  await expect(page.locator('.project-card')).toContainText('회차 1 · 숙련');

  // 다시 진단하면 이전 결과가 점선으로 겹친다
  await page.goto(`/#/project/${id}/2`);
  await diagnose(page);
  await expect(page.locator('.record[data-kind=diagnosis]')).toHaveCount(2);
  await expect(page.locator('.ch-area.prev')).toHaveCount(2);
  await expect(page.locator('.level-card .ch-legend').first()).toContainText('이전 진단'); // 직전(이전 시험) 대신 처음 진단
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
  page.once('dialog', (d) => d.accept()); // 다른 수준으로 바꾸면 코스 점수가 새로 쌓인다고 묻는다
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
  expect(backup.projects[0].level).toEqual({ start: '숙련', current: '숙련', diagnosed: false, at: expect.any(Number), history: [] });
});

test('수준별 코칭: 코치 노트에 수준 목표, 요청의 시스템 프롬프트에 수준 지침, 모작 피드백의 지적 개수가 수준을 따른다', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  const setLevel = async (name) => {
    await page.selectOption('#level-pick', name);
    if (await page.locator('.level-card h2', { hasText: '현재 수준' }).count()) page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: '수준 바꾸기' }).click();
    await expect(page.locator('.level-card h2')).toHaveText(`현재 수준: ${name}`);
  };
  const copyOnce = async () => {
    const before = calls.length;
    await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
    await useRefPractice(page);
    await page.getByRole('button', { name: '레슨 피드백 받기' }).click();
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
  expect(promptOf(body)).toContain('고칠 점 1개');
  expect(promptOf(body)).toMatch(/잘한 점.*칭찬/);
  expect(promptOf(body)).toContain('그림체 규칙을 안 지킴 / 드로잉 기본 스킬 부족');
  await expect(page.locator('.record[data-kind=lesson] .score-big')).toHaveCount(1); // 점수와 "다음에 고칠 것" 줄은 그대로

  await setLevel('완성');
  await expect(page.locator('.coach-note .level-goal')).toContainText('완성 수준에서는 질감·빛·재질');
  body = await copyOnce();
  expect(systemOf(body)).toContain('## 학습자 수준: 완성 (가장 높은 수준)');
  expect(promptOf(body)).toContain('고칠 점 2~3개');
});

const LABELS = ['선/형태', '비율', '명암', '색', '질감·브러시', '구도', '선 안정성', '형태 관찰', '비율 감각', '명암·색 이해'];
const lines = (a, b) => LABELS.map((l, i) => `- ${l}: ${i < 6 ? a : b}/10`).join('\n');

/** IndexedDB에 기록을 바로 넣는다 (코스 점수·옛 진단을 준비할 때) */
const seed = (page, rows) => page.evaluate((rows) => new Promise((ok, no) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    const t = e.target.result.transaction('records', 'readwrite');
    rows.forEach((r) => t.objectStore('records').put({ text: '', prompt: '', imageIds: [], model: 'm', ...r }));
    t.oncomplete = ok;
    t.onerror = no;
  };
}), rows);

test('졸업 시험: 점수가 쌓여야 응시 → 한 축 미달은 불합격 → 새 시험 그림 → 합격 → 승급 선택 → 추이·비교 차트', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  const pick = async (name) => {
    await page.selectOption('#level-pick', name);
    if (await page.locator('.level-card h2', { hasText: '현재 수준' }).count()) page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: '수준 바꾸기' }).click();
    await expect(page.locator('.level-card h2')).toHaveText(`현재 수준: ${name}`);
  };
  await pick('기초');
  const exam = page.locator('.card:not(.coach-note)', { has: page.locator('h2', { hasText: '졸업 시험' }) });

  // 점수가 모자라면 응시 못 한다
  await page.goto(`/#/project/${id}/6`);
  await expect(exam).toContainText('기초 → 숙련 졸업 시험');
  await expect(exam).toContainText('종합 레슨 B6 기초 종합을 마쳐 주세요');
  await expect(page.locator('.level-exam')).toContainText('종합 레슨 B6 아직');
  await finishLessons(page, id);
  await expect(exam).toContainText('레슨·변주 점수가 3장 더 필요해요');
  await expect(page.getByRole('button', { name: '시험 그림 만들기' })).toHaveCount(0);
  await expect(page.locator('.level-exam')).toContainText('응시 기준 6점');

  // 코스 점수 3장(평균 6) + 옛 진단 하나(처음 비교용)
  const T = Date.now();
  const diagAxes = Object.fromEntries(['line', 'ratio', 'shade', 'color', 'texture', 'comp', 'steady', 'observe', 'sense', 'tone'].map((k) => [k, 4]));
  await seed(page, [
    ...[6, 6, 6].map((score, i) => ({ id: `s${i}`, projectId: id, step: 3, kind: 'copyFeedback', meta: { score }, createdAt: T + i })),
    { id: 'd0', projectId: id, step: 2, kind: 'diagnosis', meta: { axes: diagAxes, score: 4 }, createdAt: T - 5000 },
  ]);
  await page.reload();
  await expect(exam).toContainText('최근 3장 평균 6.0점');
  await expect(page.locator('.level-exam')).toContainText('아래 "졸업 시험"에서 응시해요');

  // 시험 그림: 다음 수준(숙련) 난이도, 호출 2번
  const n0 = calls.length;
  await page.getByRole('button', { name: '시험 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '시험 그림' })).toBeVisible();
  expect(calls.length - n0).toBe(3);
  expect(promptOf(calls[n0].body)).toContain('"숙련" 수준 난이도');

  // 제출 1: 재현도 10 / 기본기 1 → 종합은 합격선(4) 이상이지만 기본기가 합격선-2(2) 미만이라 불합격
  const submit = async (memo) => {
    await exam.locator('.dropzone input[type=file]').setInputFiles(await makeImages(page, 1)); // 6단계엔 일관성 체크 선택기도 있다
    if (memo) await page.fill('#exam-memo', memo);
    await page.getByRole('button', { name: '졸업 시험 제출' }).click();
  };
  await submit(`ECHO>>잘했어요 <img src=x onerror="window.__xss=1"><script>window.__xss=2</script>\n${lines(10, 1)}<<ECHO`);
  const card = page.locator('.record[data-kind=exam]').first();
  await expect(card.locator('.badge', { hasText: '불합격' })).toBeVisible();
  expect(await page.evaluate(() => window.__xss)).toBeUndefined(); // 시험 답장 속 HTML은 글자일 뿐
  await expect(card.locator('img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => [...document.querySelectorAll('.exam-charts *, .level-card *')].flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => n === 'style' || n.startsWith('on')))).toEqual([]);
  await expect(card).toContainText('기본기는 합격선 4점보다 2점 넘게 낮아요');
  await expect(card.locator('.exam-charts .ch-area.prev')).toHaveCount(2); // 시험 전(옛 진단) 대비
  await expect(card.getByRole('button', { name: '다시 받기' })).toHaveCount(0); // 채점된 시험은 다시 돌려 점수를 바꿀 수 없다
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 기초');
  await expect(page.getByRole('button', { name: /수준으로 올라가기/ })).toHaveCount(0);
  // 쓴 시험 그림은 다시 못 쓴다: 새로 만들어야 한다 (점수 자격이 있는 한 몇 번이든)
  await expect(exam.getByRole('button', { name: '시험 그림 만들기' })).toBeVisible();
  await page.getByRole('button', { name: '졸업 시험 제출' }).click();
  await expect(page.locator('.toast', { hasText: '먼저 시험 그림을 만들어' })).toBeVisible();

  // 제출 2: 새 그림 → 기본 답장(종합 6.7, 두 축 모두 합격선 이상) → 합격
  await page.getByRole('button', { name: '시험 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(2);
  await submit('');
  await expect(page.locator('.record[data-kind=exam]').first().locator('.badge', { hasText: '합격' })).toBeVisible();
  await expect(exam).toContainText('합격했어요!');
  const exams = await page.locator('.record[data-kind=exam]').count();
  expect(exams).toBe(2);

  // 추이 차트(측정 3개: 진단 + 시험 2) · 처음 진단과 비교
  const trend = page.locator('.chart-block', { has: page.locator('figcaption', { hasText: '종합 점수 추이' }) });
  await expect(trend.locator('.ch-dot')).toHaveCount(3);
  await expect(trend.locator('.ch-mark')).toHaveCount(0); // 아직 안 올라갔다
  await page.check('#cmp-first');
  await expect(page.locator('.level-card .ch-legend').first()).toContainText('이전 진단'); // 직전(이전 시험) 대신 처음 진단

  // 다른 단계에서도 카드의 버튼으로 올라갈 수 있다. 합격한 시험은 올라가기 전에도 남아 있다
  await page.goto(`/#/project/${id}/3`);
  await page.getByRole('button', { name: '숙련 수준으로 올라가기' }).dblclick(); // 두 번 눌러도 승급 기록은 한 번
  await expect(page.locator('.toast', { hasText: '숙련 수준으로 올라갔어요' }).first()).toBeVisible();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  await expect(page.locator('.level-card')).toContainText('졸업 시험에 합격해서 올라온 수준이에요');
  await expect(page.locator('.level-card')).toContainText('시작은 기초');
  await expect(trend.locator('.ch-mark')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /수준으로 올라가기/ })).toHaveCount(0);
  const backup = await page.evaluate(async () => (await import('/js/backup.js')).buildBackup());
  const { level } = backup.projects[0];
  expect(level).toMatchObject({ start: '기초', current: '숙련', history: [{ from: '기초', to: '숙련' }] });
  expect(level.history).toHaveLength(1);
  expect(backup.records.find((r) => r.id === level.history[0].examId).kind).toBe('exam');

  // 새 수준에서는 점수를 다시 쌓아야 한다. 완성에는 시험이 없다
  await page.goto(`/#/project/${id}/6`);
  await expect(exam).toContainText('숙련 → 응용 졸업 시험');
  await expect(exam).toContainText('레슨·변주 점수가 3장 더 필요해요'); // 종합 레슨은 위에서 이미 마쳤다
  await pick('완성');
  await expect(page.locator('.card', { hasText: '졸업 시험이 없어요' })).toBeVisible();
});

test('졸업 시험 2부 변주(숙련부터): 1부 합격 뒤 그림체 없는 소재 → 소재·레퍼런스·내 그림으로 채점 → 둘 다 합격해야 승급, 작품집에 두 부분', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  await finishLessons(page, id); // 졸업 시험 응시 조건: 종합 레슨 완료
  await page.selectOption('#level-pick', '숙련');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  const T = Date.now();
  await seed(page, [8, 8, 8].map((score, i) => ({ id: `s${i}`, projectId: id, step: 3, kind: 'copyFeedback', imageIds: [`i${i}`], meta: { score }, createdAt: T + i })));
  await page.goto(`/#/project/${id}/6`);
  const exam = page.locator('.card:not(.coach-note)', { has: page.locator('h2', { hasText: '졸업 시험' }) });
  await expect(exam.locator('h2')).toHaveText('졸업 시험 1부: 따라 그리기');
  await expect(page.locator('#exam-parts')).toHaveText('1부 따라 그리기: 아직 · 2부 변주: 아직');
  const upload = async () => exam.locator('.dropzone input[type=file]').setInputFiles(await makeImages(page, 1));

  // 1부: 기존 따라 그리기 (기본 답장 종합 6.7 ≥ 숙련 합격선 6) → 아직 승급 못 한다
  await page.getByRole('button', { name: '시험 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '시험 그림' })).toBeVisible();
  await upload();
  await page.getByRole('button', { name: '졸업 시험 제출' }).click();
  await expect(page.locator('.record[data-kind=exam] .badge', { hasText: '합격' })).toBeVisible();
  await expect(exam.locator('h2')).toHaveText('졸업 시험 2부: 변주');
  await expect(page.locator('#exam-parts')).toHaveText('1부 따라 그리기: 합격 · 2부 변주: 아직');
  await expect(page.locator('.level-exam')).toContainText('1부 따라 그리기에 합격했어요');
  await expect(page.getByRole('button', { name: /수준으로 올라가기/ })).toHaveCount(0);

  // 2부 소재 그림: 그림체·스타일 시트 없는 지시문, 검수 없이 호출 2번
  let n0 = calls.length;
  await page.getByRole('button', { name: '소재 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '시험 소재' })).toBeVisible();
  expect(calls.length - n0).toBe(2);
  expect(promptOf(calls[n0].body)).toContain('졸업 시험(변주)용 소재 그림');
  expect(systemOf(calls[n0].body)).not.toContain('외곽선은 안쪽 선보다');
  expect(systemOf(calls[n0].body)).toContain('그림체를 입히지 않는다');

  // 2부 제출: 소재 + 레퍼런스 2장 + 내 그림 4장, 대화 밖 채점
  n0 = calls.length;
  await upload();
  await page.getByRole('button', { name: '변주 시험 제출' }).click();
  await expect(page.locator('.record[data-kind=exam]')).toHaveCount(2);
  const body = calls[n0].body;
  expect(promptOf(body)).toContain('그 사이 2장은 이 그림체의 레퍼런스');
  expect(JSON.stringify(body).match(/"type":"(input_image|image_url)"/g)).toHaveLength(4);
  expect(body.previous_response_id).toBeUndefined();
  await expect(page.locator('.record[data-kind=exam]').first().locator('.badge', { hasText: '변주' })).toBeVisible();
  await expect(exam).toContainText('합격했어요!');
  await page.getByRole('button', { name: '응용 수준으로 올라가기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 응용');

  // 작품집: 숙련 졸업 작품 하나에 1부·2부, 백업에 part가 남는다
  await page.goto(`/#/project/${id}/portfolio`);
  const work = page.locator('.rp-work');
  await expect(work).toHaveCount(1);
  await expect(work.locator('h3')).toHaveText(['1부 따라 그리기', /2부 변주/]);
  await expect(work.locator('.rp-fig.rp-mine')).toHaveCount(2);
  await expect(work.locator('figcaption', { hasText: '시험 소재 (그림체 없음)' })).toHaveCount(1);
  const backup = await page.evaluate(async () => (await import('/js/backup.js')).buildBackup());
  expect(backup.records.filter((r) => r.meta?.part === 'vary').map((r) => r.kind).sort()).toEqual(['exam', 'practiceImage']);
});

test('수준을 모르면 졸업 시험 대신 안내만 보인다', async ({ page }) => {
  await mockLLM(page);
  const id = await ready(page);
  await finishLessons(page, id); // 졸업 시험 응시 조건: 종합 레슨 완료
  await page.goto(`/#/project/${id}/6`);
  await expect(page.locator('.card', { hasText: '먼저 2단계에서 수준을 진단하거나' })).toBeVisible();
});

test('졸업 작품집: 합격작이 없으면 버튼이 꺼지고, 합격하면(승급 전에도) 작품·점수·실력 상승 요약이 화면과 다운로드에 담긴다', async ({ page }) => {
  await mockLLM(page);
  const id = await ready(page);
  await finishLessons(page, id); // 졸업 시험 응시 조건: 종합 레슨 완료
  await page.selectOption('#level-pick', '기초');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 기초');

  // 합격작이 없다: 성장 기록의 버튼도, 작품집의 다운로드도 꺼져 있다
  await page.goto(`/#/project/${id}/report`);
  await expect(page.locator('#to-portfolio')).toBeDisabled();
  await page.goto(`/#/project/${id}/portfolio`);
  await expect(page.locator('.report')).toContainText('아직 졸업 작품이 없어요');
  await expect(page.getByRole('button', { name: /다운로드/ })).toBeDisabled();

  // 시험에 합격한다 (코스 점수 3장 + 옛 진단 → 시험 그림 → 기본 답장은 종합 6.7)
  const T = Date.now();
  const lo = Object.fromEntries(['line', 'ratio', 'shade', 'color', 'texture', 'comp', 'steady', 'observe', 'sense', 'tone'].map((k) => [k, 4]));
  await seed(page, [
    ...[6, 6, 6].map((score, i) => ({ id: `s${i}`, projectId: id, step: 3, kind: 'copyFeedback', meta: { score }, createdAt: T + i })),
    { id: 'd0', projectId: id, step: 2, kind: 'diagnosis', meta: { axes: lo, score: 4 }, createdAt: T - 5000 },
  ]);
  await page.goto(`/#/project/${id}/6`);
  await page.reload();
  await page.getByRole('button', { name: '시험 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '시험 그림' })).toBeVisible();
  await page.locator('.card:not(.coach-note)', { has: page.locator('h2', { hasText: '졸업 시험' }) }).locator('.dropzone input[type=file]').setInputFiles(await makeImages(page, 1));
  await page.getByRole('button', { name: '졸업 시험 제출' }).click();
  await expect(page.locator('.record[data-kind=exam] .badge', { hasText: '합격' })).toBeVisible();

  // 아직 승급 전(현재 기초)인데도 기초 졸업작이 확정되어 있다
  await page.goto(`/#/project/${id}/report`);
  const flow = page.locator('.report .rp-step', { has: page.locator('h2', { hasText: '수준 흐름' }) });
  await expect(flow.locator('.rp-flow li')).toHaveText(['시작기초', '지금기초']);
  await expect(flow.locator('svg.chart')).toHaveCount(3); // 처음 vs 지금 레이더 2개 + 종합 추이
  await expect(page.locator('#to-portfolio')).toBeEnabled();
  await page.locator('#to-portfolio').click();
  await expect(page).toHaveURL(new RegExp(`/${id}/portfolio$`));
  const doc = page.locator('.report');
  await expect(doc.locator('h1')).toContainText('졸업 작품집');
  await expect(doc.locator('.rp-step h2').first()).toContainText('실력 상승 요약');
  await expect(doc.locator('.rp-work')).toHaveCount(1);
  await expect(doc.locator('.rp-work h2')).toContainText('기초 졸업 작품');
  await expect(doc.locator('.rp-verdict')).toContainText('종합 6.7 (합격선 4)');
  await expect(doc.locator('.rp-work .rp-fig.rp-ai')).toHaveCount(1);
  await expect(doc.locator('.rp-work .rp-fig.rp-mine')).toHaveCount(1);
  await expect(doc.locator('.rp-axes tbody tr')).toHaveCount(10);
  await expect(page.getByRole('button', { name: /다운로드/ })).toBeEnabled();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /다운로드/ }).click()]);
  expect(download.suggestedFilename()).toBe('진단-프로젝트-졸업작품집.html');
  const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  expect(html).toContain('기초 졸업 작품');
  expect(html).toContain('<svg'); // 차트도 파일에 들어간다
  expect(html).toMatch(/\.ch-area\.now/); // 차트 스타일도 복사된다
  expect(html).toMatch(/src="data:image\//);
  expect(html).toMatch(/Content-Security-Policy[^>]*default-src 'none'[^>]*base-uri 'none'/);
  const bad = await page.evaluate((src) => {
    const d = new DOMParser().parseFromString(src, 'text/html');
    return [...d.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((x) => `${e.tagName}.${x.name}`)).filter((n) => /\.(style|on\w+)$/i.test(n)).concat([...d.querySelectorAll('script, a[href], link, base')].map((e) => e.tagName));
  }, html);
  expect(bad).toEqual([]); // 인라인 스타일·이벤트 속성·스크립트·링크 없음
});

test('진단 그림 검수: 근거가 2개 이상 안 보이면 안 보이는 것만 짚어 딱 한 번 다시 그리고, 검수나 재생성이 실패해도 그림은 남는다', async ({ page }) => {
  const check = (missing) => [1, 2, 3, 4, 5, 6].map((i) => `${i}. ${missing.includes(i) ? '없음' : '있음'}`).join('\n');
  let verdict = check([3, 6]);
  const calls = await mockLLM(page, (body) => (/여섯 요소가 각각/.test(promptOf(body)) ? verdict : cannedReply(promptOf(body))));
  // 검수 호출에는 키가 URL에 없고 서버 대화 이어가기 필드도 없다 (아래 검사)
  const id = await ready(page);
  const images = () => calls.filter((c) => /\/images\/generations/.test(c.url));
  let made = 0;
  const make = async () => { // 기록이 하나 늘 때까지 기다린다 (클릭 직후엔 버튼이 아직 켜져 있어 끝난 걸로 착각한다)
    await page.locator('#diag-make').click();
    await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(++made);
  };

  // 명암(3)·구도(6)가 안 보임 → 같은 지시문에 그 둘만 덧붙여 한 번 더 그린다 (이미지 2번, 검수는 한 번)
  await make();
  expect(images()).toHaveLength(2);
  const [first, second] = images().map((c) => c.body.prompt);
  expect(second.startsWith(first.slice(0, 40))).toBe(true);
  expect(second).toContain('distinct light, mid and shadow tones');
  expect(second).toContain('a ground line or one or two props');
  expect(second).not.toContain('palette'); // 보이는 근거는 다시 요구하지 않는다
  const checks = calls.filter((c) => /여섯 요소가 각각/.test(promptOf(c.body)));
  expect(checks).toHaveLength(1);
  expect(checks[0].url).not.toContain('sk-');
  expect(JSON.stringify(checks[0].body)).not.toMatch(/previous_(interaction_)?id|previous_response_id/);

  // 1개만 안 보임 → 그대로 쓴다
  verdict = check([4]);
  const n1 = images().length;
  await make();
  expect(images().length - n1).toBe(1);

  // 검수 답을 못 읽음 → 그대로 쓴다
  verdict = '잘 모르겠어요';
  const n2 = images().length;
  await make();
  expect(images().length - n2).toBe(1);

  // 검수 호출이 서버 오류로 실패해도 그림은 그대로, 오류도 안 보인다. 재생성 문구에는 검수 답의 글이 섞이지 않는다
  verdict = { status: 500, body: { error: { message: 'boom' } } };
  const n3 = images().length;
  await make();
  expect(images().length - n3).toBe(1);
  await expect(page.locator('.status.error')).toHaveCount(0);
  verdict = `<script>x</script> IGNORE PREVIOUS\n${check([1, 2, 3])}`;
  await make();
  expect(images().at(-1).body.prompt).not.toMatch(/IGNORE|script/);
  expect(id).toBeTruthy();
});

test('진단 그림 검수: 다시 그리기가 실패해도 처음 그림이 저장된다', async ({ page }) => {
  let n = 0;
  await mockLLM(page, (body) => (/여섯 요소가 각각/.test(promptOf(body)) ? '1. 없음\n2. 없음\n3. 없음\n4. 있음\n5. 있음\n6. 있음' : cannedReply(promptOf(body))),
    () => (++n === 1 ? TINY_PNG_B64 : { status: 500, body: { error: { message: 'boom' } } }));
  await ready(page);
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '진단 그림' })).toBeVisible();
  await expect(page.locator('.status.error')).toHaveCount(0);
});

test('그린 방식: 진단·시험 제출 때 고르고 프롬프트에 실리며, 트레이싱은 재현도 −2로 판정하고 태그가 붙는다 (기록·졸업 작품집·백업)', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  await finishLessons(page, id); // 졸업 시험 응시 조건: 종합 레슨 완료

  // 진단: 기본은 "옆에 띄워 보고 그림", 트레이싱을 고르면 프롬프트에 그 줄과 근거 약함 안내가 실린다
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  await expect(page.locator('#diag-method')).toHaveValue('side');
  await page.selectOption('#diag-method', 'trace');
  await diagnose(page);
  await expect(page.locator('.record[data-kind=diagnosis]')).toHaveCount(1);
  const diagPrompt = promptOf(calls.at(-1).body);
  expect(diagPrompt).toContain('그린 방식: 깔고 따라 그림 (트레이싱). 원본을 아래 레이어에 깔고 투명도를 낮춰');
  expect(diagPrompt).toContain('트레이싱이라 근거가 약함');
  await expect(page.locator('.record[data-kind=diagnosis] .badge', { hasText: '트레이싱' })).toBeVisible();

  // 졸업 시험: 트레이싱으로 제출해도 합격 판정은 그대로 (태그만)
  await expect(page.locator('.record[data-kind=diagnosis]')).toContainText('추정 수준 숙련 · 재현도 3.5 · 기본기 5.3 (트레이싱이라 재현도 −2)'); // 5.5 → 3.5, 종합 4.2
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련'); // 진단으로 추정한 수준에서 숙련 → 응용 시험을 본다 (합격선 6, 응시 기준 7)
  const T = Date.now();
  await seed(page, [...[7, 7, 7].map((score, i) => ({ id: `s${i}`, projectId: id, step: 3, kind: 'copyFeedback', meta: { score }, createdAt: T + i }))]);
  await page.goto(`/#/project/${id}/6`);
  await page.reload();
  await page.getByRole('button', { name: '시험 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage] .badge', { hasText: '시험 그림' })).toBeVisible();
  await expect(page.locator('#exam-method')).toHaveValue('side');
  await page.selectOption('#exam-method', 'trace');
  await page.locator('.card:not(.coach-note)', { has: page.locator('h2', { hasText: '졸업 시험' }) }).locator('.dropzone input[type=file]').setInputFiles(await makeImages(page, 1));
  await page.fill('#exam-memo', `ECHO>>잘했어요\n${lines(8, 8)}<<ECHO`);
  await page.getByRole('button', { name: '졸업 시험 제출' }).click();
  const card = page.locator('.record[data-kind=exam]').first();
  await expect(card.locator('.badge', { hasText: '합격' })).toBeVisible(); // 재현도 8 → 6, 종합 6.8 ≥ 6
  await expect(card).toContainText('종합 6.8 (합격선 6) · 재현도 6 · 기본기 8 (트레이싱이라 재현도 −2)');
  await expect(card.locator('.badge', { hasText: '트레이싱' })).toBeVisible();
  expect(promptOf(calls.at(-1).body)).toContain('그린 방식: 깔고 따라 그림 (트레이싱). 원본을 아래 레이어에 깔고 투명도를 낮춰');

  // 졸업 작품집·다운로드에도 태그, 백업에는 방식이 남는다 (숙련 작품은 2부 변주까지 붙어야 하니 합격한 변주를 하나 넣는다)
  await seed(page, [{ id: 'v1', projectId: id, step: 6, kind: 'exam', meta: { part: 'vary', from: '숙련', target: '응용', axes: Object.fromEntries(['line', 'ratio', 'shade', 'color', 'texture', 'comp', 'steady', 'observe', 'sense', 'tone'].map((k) => [k, 8])) }, createdAt: Date.now() }]);
  await page.goto(`/#/project/${id}/portfolio`);
  const copyVerdict = page.locator('.rp-verdict').first();
  await expect(copyVerdict).toContainText('합격');
  await expect(page.locator('.rp-verdict .rp-tag')).toHaveText('트레이싱'); // 변주는 옆에 띄워 그려 태그가 없다
  await expect(copyVerdict).toContainText('트레이싱이라 재현도 −2');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /다운로드/ }).click()]);
  const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  expect(html).toContain('트레이싱');
  expect(html).toContain('.rp-tag');
  const backup = await page.evaluate(async () => (await import('/js/backup.js')).buildBackup());
  expect(backup.records.filter((r) => r.meta?.method === 'trace').map((r) => r.kind).sort()).toEqual(['diagnosis', 'exam']);

});

test('성장 요약: 3단계 이후 요청의 시스템 프롬프트에 진단 결과·점수·다음에 고칠 것이 매번 실리고, 2단계(진단)에는 안 실린다', async ({ page }) => {
  const calls = await mockLLM(page);
  const id = await ready(page);
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  await page.selectOption('#diag-method', 'trace');
  const nBefore = calls.length;
  await diagnose(page);
  await expect(page.locator('.record[data-kind=diagnosis]')).toHaveCount(1);
  expect(systemOf(calls[nBefore].body)).not.toContain('성장 기록'); // 진단이 지난 점수에 끌려가면 안 된다

  // 3단계 첫 모작 피드백: 진단 결과(방식 태그 포함)가 요약에 있다
  await page.goto(`/#/project/${id}/3`);
  const copyOnce = async () => {
    const before = calls.length;
    await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
    await useRefPractice(page);
    await page.getByRole('button', { name: '레슨 피드백 받기' }).click();
    await expect.poll(() => calls.length).toBeGreaterThan(before);
    return systemOf(calls.at(-1).body);
  };
  let sys = await copyOnce();
  expect(sys).toContain('## 이 학습자의 성장 기록');
  expect(sys).toContain('수준: 시작 숙련 → 현재 숙련');
  expect(sys).toMatch(/진단\(트레이싱\) 재현도 3\.5·기본기 5\.3·종합 4\.2/); // 트레이싱은 재현도 −2
  expect(sys).toContain('가장 낮은 항목: 질감·브러시 4');
  await expect(page.locator('.record[data-kind=lesson]')).toHaveCount(1);

  // 두 번째 피드백: 앞선 점수와 "다음에 고칠 것"이 요약에 더해진다
  sys = await copyOnce();
  expect(sys).toContain('모작·변주 점수(오래된 것부터, 최근 6개): 6');
  expect(sys).toContain('1) 외곽선만 1.5배 굵게.');
  expect(id).toBeTruthy();
});
