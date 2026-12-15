// Streaming replies (live card) + deleting / re-asking AI records.
import { cannedReply, sseEvents } from '../fake-llm.mjs';
import { addConnection, countRows, createProject, expect, KEY, makeImages, mockLLM, promptOf, systemOf, test, uploadRefs } from './helpers.mjs';

const FAKE = `http://127.0.0.1:${Number(process.env.FAKE_LLM_PORT) || 4174}`;
const DISSECT = cannedReply('분해해 줘');
const imageUrls = (body) => body.messages.at(-1).content.filter((p) => p.type === 'image_url').map((p) => p.image_url.url);
const imageKinds = (page) => page.evaluate(() => new Promise((ok) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    e.target.result.transaction('images').objectStore('images').getAll().onsuccess = (r) => ok(r.target.result.map((i) => i.kind).sort());
  };
}));

test('플랫폼별 스트리밍 요청 형식: URL·stream 플래그, 조각 이어 붙이기, Gemini 생각 파트 제외', async ({ page }) => {
  const calls = await mockLLM(page);
  await page.goto('/#/settings');
  const providers = ['openai', 'anthropic', 'gemini', 'deepseek', 'local'];
  const out = await page.evaluate(async ({ key, providers }) => {
    const { callLLM } = await import('/js/llm.js');
    const res = [];
    for (const provider of providers) {
      const deltas = [];
      res.push({ text: await callLLM({ provider, model: 'test-model', apiKey: key }, { system: 'SYS', text: '분해해 줘' }, { onDelta: (t) => deltas.push(t) }), deltas });
    }
    return res;
  }, { key: KEY, providers });

  expect(calls.map((c) => c.url)).toEqual([
    'https://api.openai.com/v1/chat/completions',
    'https://api.anthropic.com/v1/messages',
    'https://generativelanguage.googleapis.com/v1beta/models/test-model:streamGenerateContent?alt=sse',
    'https://api.deepseek.com/chat/completions',
    'http://localhost:11434/v1/chat/completions',
  ]);
  calls.forEach((c, i) => {
    expect(c.body.stream).toBe(providers[i] === 'gemini' ? undefined : true);
    expect(c.url).not.toContain(KEY);
    expect(systemOf(c.body)).toBe('SYS');
  });
  for (const { text, deltas } of out) {
    expect(text).toBe(DISSECT);
    expect(deltas.at(-1)).toBe(DISSECT);
    expect(deltas.join('')).not.toContain('비밀'); // Gemini thought part
  }
});

test('가짜 서버 실제 스트리밍 왕복 (CORS + 시간차 조각): OpenAI·Anthropic·Gemini·로컬', async ({ page }) => {
  await page.goto('/#/settings');
  const out = await page.evaluate(async (fake) => {
    const { callLLM } = await import('/js/llm.js');
    const res = {};
    for (const [provider, baseUrl] of [['openai', `${fake}/v1`], ['anthropic', fake], ['gemini', `${fake}/v1beta`], ['local', `${fake}/v1`]]) {
      let n = 0;
      const text = await callLLM({ provider, model: 'm', apiKey: provider === 'local' ? '' : 'fake-key-12345', baseUrl }, { text: '분해해 줘' }, { onDelta: () => n++ });
      res[provider] = { text, n };
    }
    return res;
  }, FAKE);
  for (const [provider, { text, n }] of Object.entries(out)) {
    expect(text, provider).toBe(DISSECT);
    expect(n, provider).toBeGreaterThan(5); // arrived in many pieces
  }
});

test('로컬 LLM(가짜 서버): 답장이 끝나기 전에 부분 텍스트가 임시 카드에 보이고, 끝나면 기록으로 바뀐다', async ({ page }) => {
  // /slow/: ~4s of streaming, so even a loaded WebKit worker gets to look at the page mid-reply
  await addConnection(page, { provider: 'local', baseUrl: `${FAKE}/slow/v1`, apiKey: '' });
  const id = await createProject(page, '스트리밍');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();

  // one atomic look at the page while the reply is still coming in
  await expect.poll(() => page.evaluate(() => {
    const live = document.querySelector('.records > .live-card:first-child');
    const text = live?.querySelector('.md')?.textContent || '';
    return {
      partial: text.length > 0 && !text.includes('1:5 비율') && !document.querySelector('.record'),
      badge: live?.querySelector('.badge')?.textContent,
      status: !!document.querySelector('.status.busy')?.textContent.includes('답장을 쓰는 중'),
    };
  }), { intervals: [30] }).toEqual({ partial: true, badge: '✍️ 코치가 쓰는 중…', status: true });

  await expect(page.locator('.record')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator('.live-card')).toHaveCount(0);
  await expect(page.locator('.record table')).toBeVisible();
  await expect(page.locator('.record .md')).toContainText('1:5 비율');
});

const EVIL = [
  '# 해부 결과',
  '<img src=x onerror="window.__xss=1">',
  '<script>window.__xss=2</script>',
  '[링크](javascript:window.__xss=3) <a href="javascript:window.__xss=4">a</a>',
  '<svg onload="window.__xss=5"></svg> <iframe src="javascript:window.__xss=6"></iframe>',
  '| <img src=y onerror=window.__xss=7> | `<b>코드</b>` |',
].join('\n');

test('스트리밍 중 부분 응답 속 HTML·스크립트도 실행되지 않는다 (가짜 서버)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // /slow/: a fast fake stream can finish before the live card's first animation frame (WebKit), and
  // then there is no mid-reply state to inspect
  await addConnection(page, { provider: 'local', baseUrl: `${FAKE}/slow/v1`, apiKey: '' });
  const id = await createProject(page, '스트리밍 XSS');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/3`);
  await page.evaluate(() => {
    window.__seen = { liveText: false, evilNode: false };
    new MutationObserver(() => {
      if (document.querySelector('.live-card .md')?.textContent.includes('<img src=x')) window.__seen.liveText = true;
      if (document.querySelector(':is(.md, .live-card) :is(img, script, a, svg, iframe, style)')) window.__seen.evilNode = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.fill('#copy-memo', `ECHO>>${EVIL}<<ECHO`); // the fake server answers with whatever sits between the markers
  await page.getByRole('button', { name: /모작 피드백 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await expect(page.locator('.record .md')).toContainText('<script>window.__xss=2</script>');
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__seen)).toEqual({ liveText: true, evilNode: false });
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  expect(errors).toEqual([]);
});

test('스트리밍 도중 오류 이벤트: 임시 카드 제거, 업로드 롤백, 부분 응답 저장 안 함, 키 가림', async ({ page }) => {
  const calls = await mockLLM(page, () => ({
    sse: [
      ...sseEvents('anthropic', '중간까지 쓰다가 멈춘 답장이에요. 이건 저장되면 안 돼요').slice(0, 5),
      `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: `Overloaded (${KEY})` } })}\n\n`,
    ].join(''),
  }));
  await addConnection(page, { provider: 'anthropic' });
  const id = await createProject(page, '스트리밍 오류');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/3`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: /모작 피드백 받기/ }).click();
  const status = page.locator('.status.error');
  await expect(status).toContainText('AI 서버가 잠깐 아픈가 봐요');
  await expect(status).toContainText('방금 올린 이미지는 저장하지 않았어요');
  await expect(status).not.toContainText(KEY);
  await expect(page.locator('.live-card')).toHaveCount(0);
  await expect(page.locator('.record')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /모작 피드백 받기/ })).toBeEnabled();
  expect(calls[0].body.stream).toBe(true);
  expect(await countRows(page, 'records')).toBe(0);
  expect(await imageKinds(page)).toEqual(['ref']);
});

test('다시 받기는 같은 프롬프트·같은 이미지 + 최신 스타일 시트로 새 기록을 만들고, 삭제는 안 쓰는 내 그림만 정리한다', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page);
  const id = await createProject(page, '기록 관리');
  await uploadRefs(page, id, 2);
  await page.goto(`/#/project/${id}/3`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.fill('#copy-memo', '눈이 어려웠어요');
  await page.getByRole('button', { name: /모작 피드백 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  expect(await imageKinds(page)).toEqual(['copy', 'ref', 'ref']);

  // a newer style sheet → the retry's system prompt uses it
  await page.goto(`/#/project/${id}/2`);
  await page.fill('#style-sheet', '| 눈 | 새-규칙-NEW |');
  await page.getByRole('button', { name: '스타일 시트 저장' }).click();
  await expect(page.locator('.toast', { hasText: '스타일 시트를 저장했어요' })).toBeVisible();
  await page.goto(`/#/project/${id}/3`);
  await page.locator('.record').getByRole('button', { name: /다시 받기/ }).click();
  await expect(page.locator('.record')).toHaveCount(2);
  expect(calls).toHaveLength(2);
  expect(promptOf(calls[1].body)).toBe(promptOf(calls[0].body));
  expect(promptOf(calls[1].body)).toContain('눈이 어려웠어요');
  expect(imageUrls(calls[1].body)).toHaveLength(2);
  expect(imageUrls(calls[1].body)).toEqual(imageUrls(calls[0].body));
  expect(systemOf(calls[0].body)).not.toContain('새-규칙-NEW');
  expect(systemOf(calls[1].body)).toContain('새-규칙-NEW');
  expect(await imageKinds(page)).toEqual(['copy', 'ref', 'ref']); // nothing new stored

  // newest first: its copy is still used by the older record → kept
  let msg = '';
  page.once('dialog', (d) => { msg = d.message(); d.accept(); });
  await page.locator('.record').first().getByRole('button', { name: /삭제/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  expect(msg).toContain('레퍼런스는 남아요');
  expect(await imageKinds(page)).toEqual(['copy', 'ref', 'ref']);

  // cancel keeps everything
  page.once('dialog', (d) => d.dismiss());
  await page.locator('.record').getByRole('button', { name: /삭제/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);

  // last user of the copy → the copy goes, references stay
  page.once('dialog', (d) => d.accept());
  await page.locator('.record').getByRole('button', { name: /삭제/ }).click();
  await expect(page.locator('.record')).toHaveCount(0);
  await expect(page.locator('.records')).toContainText('아직 기록이 없어요');
  expect(await countRows(page, 'records')).toBe(0);
  expect(await imageKinds(page)).toEqual(['ref', 'ref']);
});

test('5단계: 채점 기록을 지우면 점수 요약이 갱신되고 채점한 그림도 정리된다', async ({ page }) => {
  await mockLLM(page);
  await addConnection(page);
  const id = await createProject(page, '채점 삭제');
  await page.goto(`/#/project/${id}/5`);
  await page.fill('#vary-subject', '고양이');
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, 1));
  await page.getByRole('button', { name: /일치도 채점 받기/ }).click();
  await expect(page.locator('.score-summary')).toHaveText('평균 8.0점 · 7점 이상 1장 (채점 1번)');
  expect(await imageKinds(page)).toEqual(['variation']);
  page.once('dialog', (d) => d.accept());
  await page.locator('.record').getByRole('button', { name: /삭제/ }).click();
  await expect(page.locator('.score-summary')).toHaveText('아직 채점 기록이 없어요.');
  await expect(page.locator('.toast', { hasText: '내 그림 1장 포함' })).toBeVisible();
  expect(await imageKinds(page)).toEqual([]);
});

test('다시 받기: 옛 기록(prompt 없음)엔 버튼이 없고, 이미지가 지워졌으면 보내지 않고 안내만', async ({ page }) => {
  const calls = await mockLLM(page);
  await addConnection(page);
  const id = await createProject(page, '옛 기록');
  await uploadRefs(page, id, 1);
  await page.goto(`/#/project/${id}/2`);
  await page.getByRole('button', { name: /그림체 해부하기/ }).click();
  await expect(page.locator('.record')).toHaveCount(1);
  await page.evaluate((projectId) => new Promise((ok) => {
    indexedDB.open('drawing-coach').onsuccess = (e) => {
      const t = e.target.result.transaction('records', 'readwrite');
      t.objectStore('records').put({ id: 'old-1', projectId, step: 2, kind: 'dissect', text: '옛 기록이에요', imageIds: [], meta: {}, createdAt: 1 });
      t.oncomplete = ok;
    };
  }), id);
  await page.reload();
  const old = page.locator('.record', { hasText: '옛 기록이에요' });
  await expect(old.getByRole('button', { name: /삭제/ })).toBeVisible();
  await expect(old.getByRole('button', { name: /다시 받기/ })).toHaveCount(0);

  await page.goto(`/#/project/${id}/1`);
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '레퍼런스 1 삭제' }).click();
  await expect(page.locator('.thumb-wrap')).toHaveCount(0);
  await page.goto(`/#/project/${id}/2`);
  await page.locator('.record', { hasText: '1:5 비율' }).getByRole('button', { name: /다시 받기/ }).click();
  await expect(page.locator('.toast', { hasText: '이미지가 지워져서' })).toBeVisible();
  expect(calls).toHaveLength(1);
});
