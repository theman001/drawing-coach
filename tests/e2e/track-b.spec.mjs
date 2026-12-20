import { addConnection, createProject, expect, makeImages, mockLLM, test, uploadRefs, useRefPractice } from './helpers.mjs';

test('모작 피드백: 점수를 못 읽으면 "점수 못 읽음" 배지, 굵게 쓴 점수는 읽는다', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page, { provider: 'openai' });
  const id = await createProject(page, '점수 형식');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/3`);
  const send = async (reply) => {
    await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
    await page.fill('#lesson-memo', `ECHO>>${reply}<<ECHO`);
    await useRefPractice(page);
    await page.getByRole('button', { name: /레슨 피드백 받기/ }).click();
  };
  await send('좋아요\n다음에 고칠 것: 외곽선');
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record .badge', { hasText: '점수 못 읽음' })).toBeVisible();
  await send('좋아요\n**점수**: 7점/10\n다음에 고칠 것: 외곽선');
  await expect(page.locator('.record')).toHaveCount(2);
  await expect(page.locator('.record .badge', { hasText: '7/10' })).toBeVisible();
});
