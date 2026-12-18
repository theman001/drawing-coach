// 프로젝트 화면 오른쪽 위젯: 스크롤을 따라오고, 맨 위의 "AI 상태"가 지금 AI가 하는 일을 보여 주며 누르면 그 영역으로 데려간다
import { TINY_PNG_B64 } from '../fake-llm.mjs';
import { addConnection, createProject, mockLLM, uploadRefs, expect, test } from './helpers.mjs';

const SHEET = '| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 |';
const widget = (page) => page.locator('#ai-widget');
// 이미지·답장을 열어 줄 때까지 붙잡아 두는 문
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

/** 연결(이미지 모델 포함) + 레퍼런스 2장 → 2단계 화면. styleSheet가 true면 스타일 시트도 저장한다. */
async function ready(page, { styleSheet = false } = {}) {
  await addConnection(page, { provider: 'openai', imageModel: 'gpt-image-2.5-flare' });
  const id = await createProject(page, '위젯 프로젝트');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/2`);
  if (styleSheet) {
    await page.fill('#style-sheet', SHEET);
    await page.getByRole('button', { name: '스타일 시트 저장' }).click();
    await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();
  }
  return id;
}
/** 본문을 길게 늘려서 스크롤할 수 있게 (CSSOM이라 CSP에 안 걸린다) */
const tall = (page) => page.evaluate(() => { document.querySelector('.step-main').style.paddingBottom = '2500px'; });

test('넓은 화면: 위젯이 스크롤을 따라오고, 진단 그림을 만드는 동안 "진단용 그림 생성중"이 뜨며 누르면 수준 진단으로 간다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const g = gate();
  await mockLLM(page, undefined, async () => { await g.wait; return TINY_PNG_B64; });
  await ready(page, { styleSheet: true });
  await expect(widget(page)).toBeDisabled();
  await expect(widget(page)).toContainText('대기 중');

  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(widget(page)).toHaveAttribute('data-state', 'busy');
  await expect(widget(page)).toContainText('진단용 그림 생성중');

  // 위로 올라가 있는 수준 진단 카드를 화면 밖으로 밀어낸 뒤에도 위젯은 화면 위쪽에 붙어 있다
  await tall(page);
  await page.evaluate(() => window.scrollTo(0, 2600));
  const box = await page.locator('.step-aside').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(40);
  const card = page.locator('.card', { has: page.getByRole('heading', { name: '수준 진단' }) });
  await expect(card).not.toBeInViewport();

  await widget(page).click();
  await expect(card).toBeInViewport();
  await expect(card).toBeFocused();

  g.open();
  await expect(widget(page)).toContainText('대기 중');
  await expect(widget(page)).toBeDisabled();
});

test('그림체 해부 중에는 "스타일 시트 작성중", 실패하면 "작성 실패"가 남고 누르면 오류가 있는 영역으로 간다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const g = gate();
  let fail = false;
  await mockLLM(page, async () => { await g.wait; return fail ? { status: 500, body: { error: { message: 'boom' } } } : '## 해부'; });
  await ready(page);
  await page.getByRole('button', { name: '그림체 해부하기' }).click();
  await expect(widget(page)).toContainText('스타일 시트 작성중');
  // 일하는 중에 누르면 답장이 써지는 "이 단계의 AI 기록"으로 간다
  await tall(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await widget(page).click();
  const records = page.locator('.card', { has: page.getByRole('heading', { name: '이 단계의 AI 기록' }) });
  await expect(records).toBeInViewport();
  await expect(records).toBeFocused();
  fail = true;
  g.open();
  await expect(widget(page)).toHaveAttribute('data-state', 'error');
  await expect(widget(page)).toContainText('스타일 시트 작성 실패');
  await expect(widget(page)).toBeEnabled();
  await tall(page);
  await page.evaluate(() => window.scrollTo(0, 2600));
  await widget(page).click();
  await expect(page.locator('.status.error')).toBeInViewport();
});

test('좁은 화면: 쉬는 중엔 안 보이고, 일하는 중엔 화면 맨 위에 붙어서 따라온다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const g = gate();
  await mockLLM(page, undefined, async () => { await g.wait; return TINY_PNG_B64; });
  await ready(page, { styleSheet: true });
  await expect(widget(page)).toBeHidden();

  await page.getByRole('button', { name: '진단 그림 만들기' }).click();
  await expect(widget(page)).toBeVisible();
  await expect(widget(page)).toContainText('진단용 그림 생성중');
  await tall(page);
  await page.evaluate(() => window.scrollTo(0, 2600));
  const box = await widget(page).boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(30);
  g.open();
  await expect(widget(page)).toBeHidden();
});
