import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callLLM, canSession } from '../../js/llm.js';

// Node에는 FileReader가 없다: blobToPart가 쓰는 readAsDataURL만 흉내 낸다.
globalThis.FileReader ??= class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buf).toString('base64')}`;
      this.onload();
    }, (e) => { this.error = e; this.onerror(); });
  }
};

// Gemini Interactions API (server-side state). 형식은 2026-12-16에 공식 문서로 확인했다.
const cfg = (extra = {}) => ({ provider: 'gemini', model: 'gemini-4-hydrogen', apiKey: 'AIza-SECRET-123', ...extra });
const json = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
const turn = (id, text) => ({ id, status: 'completed', steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text }] }] });

/** fetch를 차례로 답하는 가짜로 바꾸고 보낸 요청을 모은다. */
async function withFetch(responses, run) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return responses.shift(); };
  try { return { sent, result: await run() }; } finally { globalThis.fetch = real; }
}
const sess = (extra = {}) => ({ previousId: '', preamble: '[프로크리에이트 안내]', onId: () => {}, ...extra });

test('canSession: Gemini 연결이면 항상, 다른 플랫폼은 아니다', () => {
  assert.equal(canSession(cfg()), true);
  assert.equal(canSession({ provider: 'openai', model: 'm', apiKey: 'k' }), false);
  assert.equal(canSession({ provider: 'xai', model: 'm', apiKey: 'k' }), false);
  assert.equal(canSession(null), false);
});

test('첫 턴: /interactions, 안내문이 입력 앞에 붙고 previous 없음, store:true, Api-Revision 헤더 없음(CORS가 막는다)', async () => {
  const ids = [];
  const { sent, result } = await withFetch([json(turn('v1_A', '안녕'))], () =>
    callLLM(cfg(), { system: 'SYS', text: '질문' }, { session: sess({ onId: (i) => ids.push(i) }) }));
  assert.equal(result, '안녕');
  assert.deepEqual(ids, ['v1_A']);
  assert.equal(sent[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(sent[0].init.headers['x-goog-api-key'], 'AIza-SECRET-123');
  assert.ok(!Object.keys(sent[0].init.headers).some((k) => /revision/i.test(k)));
  assert.deepEqual(sent[0].body, { model: 'gemini-4-hydrogen', system_instruction: 'SYS', input: '[프로크리에이트 안내]\n\n질문', store: true });
});

test('다음 턴: previous_interaction_id만 붙이고 안내문은 다시 보내지 않는다. 이미지는 input 배열로', async () => {
  const blob = new Blob([Uint8Array.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
  const ids = [];
  const { sent } = await withFetch([json(turn('v1_B', '답'))], () =>
    callLLM(cfg(), { system: 'SYS', text: '이어서', images: [blob] }, { session: sess({ previousId: 'v1_A', onId: (i) => ids.push(i) }) }));
  assert.equal(sent[0].body.previous_interaction_id, 'v1_A');
  assert.equal(sent[0].body.system_instruction, 'SYS'); // interaction-scoped라 매번 다시 보낸다
  assert.equal(sent[0].body.input[0].text, '이어서');
  assert.deepEqual(sent[0].body.input[1], { type: 'image', data: '/9j/', mime_type: 'image/jpeg' });
  assert.deepEqual(ids, ['v1_B']);
});

test('세션 옵션을 안 주면(연결 테스트·그림 지시문) generateContent로 저장 없이, Gemini가 아니면 세션 옵션이 있어도 기존 방식', async () => {
  let r = await withFetch([json({ candidates: [{ content: { parts: [{ text: 'a' }] } }] })], () => callLLM(cfg(), { text: 'q' }));
  assert.match(r.sent[0].url, /:generateContent$/);
  assert.ok(!('store' in r.sent[0].body));
  r = await withFetch([json({ choices: [{ message: { content: 'b' } }] })], () =>
    callLLM({ provider: 'openai', model: 'm', apiKey: 'k' }, { text: 'q' }, { session: sess({ onId: () => assert.fail('저장하면 안 돼요') }) }));
  assert.match(r.sent[0].url, /\/chat\/completions$/);
  assert.ok(!('previous_interaction_id' in r.sent[0].body));
});

test('응답 파서: steps의 model_output 글만 (생각 단계 제외), 없으면 output_text', async () => {
  let r = await withFetch([json({ id: 'v1_C', steps: [{ type: 'thought', content: [{ type: 'text', text: '속마음' }] }, { type: 'model_output', content: [{ type: 'text', text: '겉' }, { type: 'text', text: '말' }] }] })], () =>
    callLLM(cfg(), { text: 'q' }, { session: sess() }));
  assert.equal(r.result, '겉말');
  r = await withFetch([json({ id: 'v1_D', output_text: '요약형' })], () => callLLM(cfg(), { text: 'q' }, { session: sess() }));
  assert.equal(r.result, '요약형');
});

// 실제 Google 응답 (2026-12-16, gemini-3.6-flash): 모르는 id는 400 "Request contains an invalid argument.",
// 지워진 id는 404 "Requested entity was not found." — 둘 다 메시지에 interaction/previous라는 말이 없다.
for (const [status, message] of [[404, 'Requested entity was not found.'], [400, 'Request contains an invalid argument.']]) {
  test(`이어 가던 id가 ${status}이면 안내문과 함께 새로 시작하고, 성공한 뒤에 onReset·새 id를 알린다`, async () => {
    const log = [];
    const { sent, result } = await withFetch(
      [json({ error: { message } }, status), json(turn('v1_NEW', '새 대화 답'))],
      () => callLLM(cfg(), { system: 'SYS', text: '질문' }, { session: sess({ previousId: 'v1_OLD', onId: (i) => log.push(`id:${i}`), onReset: () => log.push('reset') }) }));
    assert.equal(result, '새 대화 답');
    assert.equal(sent.length, 2);
    assert.equal(sent[0].body.previous_interaction_id, 'v1_OLD');
    assert.ok(!('previous_interaction_id' in sent[1].body));
    assert.equal(sent[1].body.input, '[프로크리에이트 안내]\n\n질문');
    assert.deepEqual(log, ['reset', 'id:v1_NEW']);
  });
}

test('새로 시작해도 실패하면 그 오류를 그대로 알리고, 알림(onReset)도 id 저장도 없다', async () => {
  const log = [];
  const { sent } = await withFetch(
    [json({ error: { message: 'Requested entity was not found.' } }, 404), json({ error: { message: 'boom' } }, 500)],
    async () => { await assert.rejects(callLLM(cfg(), { text: 'q' }, { session: sess({ previousId: 'v1_OLD', onReset: (ok) => log.push(ok), onId: () => assert.fail('실패했으니 id 없음') }) }), (e) => e.code === 'server'); });
  assert.equal(sent.length, 2);
  assert.deepEqual(log, []);
});

test('이어 가던 id가 없으면(첫 턴) 404·400도 다시 보내지 않는다', async () => {
  for (const status of [404, 400]) {
    const { sent } = await withFetch([json({ error: { message: 'x' } }, status)], async () => {
      await assert.rejects(callLLM(cfg(), { text: 'q' }, { session: sess() }));
    });
    assert.equal(sent.length, 1);
  }
});

test('키 오류(403)는 새로 시작해도 소용없으니 다시 보내지 않고, 키는 오류문에서 가려진다', async () => {
  const { sent } = await withFetch([json({ error: { message: 'bad key AIza-SECRET-123' } }, 403)], async () => {
    await assert.rejects(callLLM(cfg(), { text: 'q' }, { session: sess({ previousId: 'v1_A' }) }), (e) => {
      assert.equal(e.code, 'auth');
      assert.ok(!e.message.includes('AIza-SECRET-123'));
      return true;
    });
  });
  assert.equal(sent.length, 1);
});

test('실패한 호출은 id를 알리지 않는다 (세션이 어긋나지 않게)', async () => {
  const ids = [];
  await withFetch([json({ error: { message: 'boom' } }, 500)], async () => {
    await assert.rejects(callLLM(cfg(), { text: 'q' }, { session: sess({ previousId: 'v1_A', onId: (i) => ids.push(i) }) }));
  });
  assert.deepEqual(ids, []);
});

const sse = (events) => new Response(events.map((e) => `event: ${e.event_type}\ndata: ${JSON.stringify(e)}\n\n`).join('') + 'event: done\ndata: [DONE]\n\n',
  { status: 200, headers: { 'content-type': 'text/event-stream' } });

test('스트리밍: 글 조각(step.delta type=text)만 이어 붙이고, 생각 조각은 버리고, id는 completed에서', async () => {
  const seen = [];
  const ids = [];
  const { sent, result } = await withFetch([sse([
    { event_type: 'interaction.created', interaction: { id: 'v1_S', status: 'in_progress' } },
    { event_type: 'step.start', index: 0, step: { type: 'thought' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: '속마음' } } },
    { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: '안녕' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: '하세요' } },
    { event_type: 'interaction.completed', interaction: { id: 'v1_S', status: 'completed' } },
  ])], () => callLLM(cfg(), { text: 'q' }, { onDelta: (t) => seen.push(t), session: sess({ onId: (i) => ids.push(i) }) }));
  assert.equal(result, '안녕하세요');
  assert.equal(seen.at(-1), '안녕하세요');
  assert.equal(sent[0].body.stream, true);
  assert.deepEqual(ids, ['v1_S']);
});

test('스트림 중간에 error 이벤트가 오면 실패하고 id를 알리지 않는다', async () => {
  const ids = [];
  await withFetch([sse([
    { event_type: 'interaction.created', interaction: { id: 'v1_E' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: '반쯤' } },
    { event_type: 'error', error: { message: 'Deadline expired', code: 'gateway_timeout' } },
  ])], async () => {
    await assert.rejects(callLLM(cfg(), { text: 'q' }, { onDelta: () => {}, session: sess({ onId: (i) => ids.push(i) }) }));
  });
  assert.deepEqual(ids, []);
});

test('이상한 id(객체, 숫자, 공백, 너무 긴 값)는 저장하지 않는다', async () => {
  for (const bad of [{ x: 1 }, 123, 'a b', 'x'.repeat(301), '']) {
    const ids = [];
    await withFetch([json({ id: bad, steps: [{ type: 'model_output', content: [{ type: 'text', text: '답' }] }] })], () =>
      callLLM(cfg(), { text: 'q' }, { session: sess({ onId: (i) => ids.push(i) }) }));
    assert.deepEqual(ids, [], JSON.stringify(bad).slice(0, 20));
  }
});

test('끝까지 오지 않은 답은 성공으로 치지 않는다: completed 없이 끝난 스트림, status가 failed인 응답', async () => {
  const ids = [];
  await withFetch([sse([
    { event_type: 'interaction.created', interaction: { id: 'v1_Z' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: '반쯤' } },
  ])], async () => {
    await assert.rejects(callLLM(cfg(), { text: 'q' }, { onDelta: () => {}, session: sess({ onId: (i) => ids.push(i) }) }), /중간에 끊/);
  });
  await withFetch([json({ id: 'v1_F', status: 'failed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '일부' }] }] })], async () => {
    await assert.rejects(callLLM(cfg(), { text: 'q' }, { session: sess({ onId: (i) => ids.push(i) }) }), /끝까지/);
  });
  assert.deepEqual(ids, []);
});

test('너무 긴 답장은 JSON 경로에서도 멈춘다 (MAX_REPLY)', async () => {
  await withFetch([json(turn('v1_L', 'ㅁ'.repeat(200_001)))], async () => {
    await assert.rejects(callLLM(cfg(), { text: 'q' }, { session: sess() }), (e) => e.code === 'too_long');
  });
});
