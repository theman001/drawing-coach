// 수준·점수 무결성: 진단으로 수준을 다시 굴리지 못하고, 같은 수준 고르기는 아무 일도 없고, 같은 그림 다시 받기는 한 장으로 센다.
import { addConnection, createProject, makeImages, mockLLM, uploadRefs, expect, test, useRefPractice } from './helpers.mjs';

const LABELS = ['선/형태', '비율', '명암', '색', '질감·브러시', '구도', '선 안정성', '형태 관찰', '비율 감각', '명암·색 이해'];
const lines = (a, b) => LABELS.map((l, i) => `- ${l}: ${i < 6 ? a : b}/10`).join('\n');

test('첫 진단만 수준을 정하고, 수준 바꾸기는 같은 수준이면 그대로·다르면 확인, 같은 그림은 코스 점수에 한 번', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, '수준 프로젝트');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/2`);
  await page.fill('#style-sheet', '| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선 굵게 |');
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(page.locator('.record[data-kind=practiceImage]')).toHaveCount(1);
  const diagnose = async (memo = '') => {
    await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
    if (memo) await page.fill('#diag-memo', memo);
    await page.getByRole('button', { name: '수준 진단 받기' }).click();
  };

  await diagnose();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  const diag = page.locator('.record[data-kind=diagnosis]');
  await expect(diag.getByRole('button', { name: '다시 받기' })).toHaveCount(0); // 채점된 진단은 다시 돌려 수준을 굴리지 못한다
  await expect(page.locator('.hint', { hasText: '이미 수준이 있어요' })).toBeVisible();

  await diagnose(`ECHO>>잘했어요\n${lines(9, 9)}<<ECHO`); // 두 번째 진단은 측정만
  await expect(diag).toHaveCount(2);
  await expect(diag.first()).toContainText('추정 수준 완성');
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');

  // 같은 수준: 아무 일도 없다 (대화상자 없음)
  let asked = 0;
  page.on('dialog', (d) => { asked++; d.dismiss(); });
  await page.selectOption('#level-pick', '숙련');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.toast', { hasText: '이미 숙련 수준이에요' })).toBeVisible();
  expect(asked).toBe(0);
  // 다른 수준: 묻고, 취소하면 그대로
  await page.selectOption('#level-pick', '응용');
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect.poll(() => asked).toBe(1);
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 숙련');
  page.removeAllListeners('dialog');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '수준 바꾸기' }).click();
  await expect(page.locator('.level-card h2')).toHaveText('현재 수준: 응용');

  // 3단계: 같은 그림을 다시 받아도 코스 점수는 한 장
  await page.goto(`/#/project/${id}/3`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await useRefPractice(page);
  await page.getByRole('button', { name: '레슨 피드백 받기' }).click();
  await expect(page.locator('.record[data-kind=lesson]')).toHaveCount(1);
  await expect(page.locator('.level-exam')).toContainText('코스 점수 최근 1장 평균 6.0점');
  await page.locator('.record[data-kind=lesson]').first().getByRole('button', { name: '다시 받기' }).click();
  await expect(page.locator('.record[data-kind=lesson]')).toHaveCount(2);
  await expect(page.locator('.level-exam')).toContainText('코스 점수 최근 1장 평균 6.0점');
  await expect(page.locator('.level-exam')).toContainText('응시 기준 8점 · 합격선 8점');
});
