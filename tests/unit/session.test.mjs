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

test('canSession: Gemini·OpenAI·xAI 연결이면 항상, 다른 건 아니다', () => {
  assert.equal(canSession(cfg()), true);
  assert.equal(canSession({ provider: 'openai', model: 'm', apiKey: 'k' }), true);
  assert.equal(canSession({ provider: 'xai', model: 'm', apiKey: 'k' }), true);
  assert.equal(canSession({ provider: 'nope', model: 'm', apiKey: 'k' }), false);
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

test('세션 옵션을 안 주면(연결 테스트·그림 지시문) generateContent로 저장 없이, xAI·OpenAI도 세션 옵션이 없으면 chat/completions로 따로', async () => {
  let r = await withFetch([json({ candidates: [{ content: { parts: [{ text: 'a' }] } }] })], () => callLLM(cfg(), { text: 'q' }));
  assert.match(r.sent[0].url, /:generateContent$/);
  assert.ok(!('store' in r.sent[0].body));
  r = await withFetch([json({ choices: [{ message: { content: 'b' } }] })], () =>
    callLLM({ provider: 'xai', model: 'm', apiKey: 'k' }, { text: 'q' }));
  assert.match(r.sent[0].url, /\/chat\/completions$/);
  assert.ok(!('store' in r.sent[0].body));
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

// ---------- OpenAI Responses API (previous_response_id) ----------
// 확인 상태 (2026-12-16): 요청 필드(instructions, previous_response_id, store, input_image.image_url)와 오류 문구는 실제 키로 확인했다
// (크레딧이 없어 성공 응답은 못 받음). 성공 응답과 SSE 이벤트는 공식 문서 기준이다.
const oai = (extra = {}) => ({ provider: 'openai', model: 'gpt-6-luna', apiKey: 'sk-SECRET-123456789', ...extra });
const msg = (id, text) => ({ id, object: 'response', status: 'completed', output: [{ type: 'reasoning', id: 'rs_1', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] });
const oEvents = (list) => new Response(list.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });

test('OpenAI canSession', () => {
  assert.equal(canSession(oai()), true);
});

test('OpenAI 첫 턴: /responses, Bearer, instructions, 안내문이 입력 앞에, previous 없음, store:true', async () => {
  const ids = [];
  const { sent, result } = await withFetch([json(msg('resp_A', '안녕'))], () =>
    callLLM(oai(), { system: 'SYS', text: '질문' }, { session: sess({ onId: (i) => ids.push(i) }) }));
  assert.equal(result, '안녕'); // reasoning 항목은 버린다
  assert.deepEqual(ids, ['resp_A']);
  assert.equal(sent[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer sk-SECRET-123456789');
  assert.deepEqual(sent[0].body, { model: 'gpt-6-luna', instructions: 'SYS', input: '[프로크리에이트 안내]\n\n질문', store: true });
});

test('OpenAI 다음 턴: previous_response_id, 안내문 없음, 이미지는 input_image(data URL)', async () => {
  const blob = new Blob([Uint8Array.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
  const { sent } = await withFetch([json(msg('resp_B', '답'))], () =>
    callLLM(oai(), { system: 'SYS', text: '이어서', images: [blob] }, { session: sess({ previousId: 'resp_A' }) }));
  assert.equal(sent[0].body.previous_response_id, 'resp_A');
  assert.equal(sent[0].body.instructions, 'SYS'); // instructions는 그 요청에만 적용되니 매번 보낸다
  assert.deepEqual(sent[0].body.input, [{ role: 'user', content: [{ type: 'input_text', text: '이어서' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,/9j/' }] }]);
});

test('OpenAI 스트리밍: response.output_text.delta만 이어 붙이고 id는 response.completed에서', async () => {
  const seen = [];
  const ids = [];
  const { sent, result } = await withFetch([oEvents([
    { type: 'response.created', response: { id: 'resp_S', status: 'in_progress' } },
    { type: 'response.reasoning_summary_text.delta', delta: '속마음' },
    { type: 'response.output_text.delta', delta: '안녕' },
    { type: 'response.output_text.delta', delta: '하세요' },
    { type: 'response.completed', response: { id: 'resp_S', status: 'completed' } },
  ])], () => callLLM(oai(), { text: 'q' }, { onDelta: (t) => seen.push(t), session: sess({ onId: (i) => ids.push(i) }) }));
  assert.equal(result, '안녕하세요');
  assert.equal(seen.at(-1), '안녕하세요');
  assert.equal(sent[0].body.stream, true);
  assert.deepEqual(ids, ['resp_S']);
});

test('OpenAI 스트림 오류(error / response.failed)와 completed 없이 끝난 스트림은 실패, id 저장 없음', async () => {
  const ids = [];
  const run = (events, re) => withFetch([oEvents(events)], async () => {
    await assert.rejects(callLLM(oai(), { text: 'q' }, { onDelta: () => {}, session: sess({ onId: (i) => ids.push(i) }) }), re);
  });
  await run([{ type: 'response.created', response: { id: 'resp_1' } }, { type: 'response.output_text.delta', delta: '반쯤' }, { type: 'error', code: 'server_error', message: 'boom sk-SECRET-123456789' }], (e) => !e.message.includes('sk-SECRET-123456789'));
  await run([{ type: 'response.created', response: { id: 'resp_2' } }, { type: 'response.failed', response: { id: 'resp_2', status: 'failed', error: { message: 'failed' } } }], /./);
  await run([{ type: 'response.created', response: { id: 'resp_3' } }, { type: 'response.output_text.delta', delta: '반쯤' }, { type: 'response.incomplete', response: { id: 'resp_3', status: 'incomplete' } }], /중간에 끊/);
  assert.deepEqual(ids, []);
});

test('OpenAI 비스트리밍: status가 completed가 아니면 실패', async () => {
  await withFetch([json({ ...msg('resp_I', '일부'), status: 'incomplete' })], async () => {
    await assert.rejects(callLLM(oai(), { text: 'q' }, { session: sess({ onId: () => assert.fail('id 없음') }) }), /끝까지/);
  });
});

// 실제 OpenAI 오류 문구 (2026-12-16, 실제 키)
test('OpenAI: 모르는 이전 응답 id(400 previous_response_not_found)는 새 대화로 한 번 다시 보낸다', async () => {
  const log = [];
  const { sent, result } = await withFetch([
    json({ error: { message: "Previous response with id 'resp_OLD' not found.", type: 'invalid_request_error', param: 'previous_response_id', code: 'previous_response_not_found' } }, 400),
    json(msg('resp_NEW', '새 대화 답')),
  ], () => callLLM(oai(), { system: 'SYS', text: '질문' }, { session: sess({ previousId: 'resp_OLD', onId: (i) => log.push(i), onReset: () => log.push('reset') }) }));
  assert.equal(result, '새 대화 답');
  assert.equal(sent[0].body.previous_response_id, 'resp_OLD');
  assert.ok(!('previous_response_id' in sent[1].body));
  assert.equal(sent[1].body.input, '[프로크리에이트 안내]\n\n질문');
  assert.deepEqual(log, ['reset', 'resp_NEW']);
});

test('OpenAI: 크레딧 소진(429)은 다시 보내지 않고 안내하며 키는 가려진다', async () => {
  const { sent } = await withFetch([json({ error: { message: 'You have no credits remaining. key sk-SECRET-123456789', type: 'insufficient_quota', code: 'credit_balance_exhausted' } }, 429)], async () => {
    await assert.rejects(callLLM(oai(), { text: 'q' }, { session: sess({ previousId: 'resp_A' }) }), (e) => e.code === 'rate_limit' && !e.message.includes('sk-SECRET-123456789'));
  });
  assert.equal(sent.length, 1);
});

test('OpenAI: 세션 옵션이 없으면(그림 지시문·연결 테스트) 기존 chat/completions', async () => {
  const { sent } = await withFetch([json({ choices: [{ message: { content: 'a' } }] })], () => callLLM(oai(), { text: 'q' }));
  assert.match(sent[0].url, /\/chat\/completions$/);
});

// ---------- 보안 점검 반영 (OpenAI) ----------
test('OpenAI: 이어 갈 수 없는 id(previous_response_not_found·previous_response_not_persisted)만 새 대화로 다시 보낸다. context_length_exceeded·이미지 오류(400)는 다시 보내지 않는다', async () => {
  for (const [code, message] of [['context_length_exceeded', 'Input too long'], ['invalid_value', "Invalid 'input[0].content[0].image_url'."], [undefined, 'bad']]) {
    const { sent } = await withFetch([json({ error: { message, type: 'invalid_request_error', code } }, 400)], async () => {
      await assert.rejects(callLLM(oai(), { text: 'q' }, { session: sess({ previousId: 'resp_A', onReset: () => assert.fail('알리면 안 돼요') }) }));
    });
    assert.equal(sent.length, 1, String(code));
  }
});

test('OpenAI 스트림 오류의 문자열 code도 분류한다 (한도·키·길이는 서버 장애가 아니다)', async () => {
  for (const [code, want] of [['rate_limit_exceeded', 'rate_limit'], ['insufficient_quota', 'rate_limit'], ['invalid_api_key', 'auth'], ['context_length_exceeded', 'bad_request'], ['server_error', 'server']]) {
    await withFetch([oEvents([{ type: 'response.created', response: { id: 'resp_x' } }, { type: 'error', code, message: 'm' }])], async () => {
      await assert.rejects(callLLM(oai(), { text: 'q' }, { onDelta: () => {}, session: sess() }), (e) => e.code === want, code);
    });
  }
});

test('OpenAI response.failed의 메시지에서도 키는 가려진다', async () => {
  await withFetch([oEvents([{ type: 'response.failed', response: { id: 'resp_f', status: 'failed', error: { message: 'bad key sk-SECRET-123456789', code: 'server_error' } } }])], async () => {
    await assert.rejects(callLLM(oai(), { text: 'q' }, { onDelta: () => {}, session: sess() }), (e) => !e.message.includes('sk-SECRET-123456789') && e.message.includes('***'));
  });
});

test('OpenAI: 생각 요약·거절(refusal)만 오는 스트림은 화면에 새지 않고 "빈 답장"으로 끝난다', async () => {
  const seen = [];
  await withFetch([oEvents([
    { type: 'response.created', response: { id: 'resp_r' } },
    { type: 'response.reasoning_summary_text.delta', delta: '속마음' },
    { type: 'response.refusal.delta', delta: '거절 문구' },
    { type: 'response.completed', response: { id: 'resp_r', status: 'completed' } },
  ])], async () => {
    await assert.rejects(callLLM(oai(), { text: 'q' }, { onDelta: (t) => seen.push(t), session: sess() }), (e) => e.code === 'empty');
  });
  assert.deepEqual(seen, []);
});

// 실제 OpenAI (2026-12-16): 지워진 id → previous_response_not_found, 모양만 그럴듯한 모르는 id → previous_response_not_persisted
test('OpenAI: previous_response_not_persisted(400)도 새 대화로 한 번 다시 보낸다', async () => {
  const { sent, result } = await withFetch([
    json({ error: { message: "Previous response with id 'resp_OLD' was not persisted and cannot be continued with store=true.", type: 'invalid_request_error', param: 'previous_response_id', code: 'previous_response_not_persisted' } }, 400),
    json(msg('resp_NEW', '새 대화 답')),
  ], () => callLLM(oai(), { text: '질문' }, { session: sess({ previousId: 'resp_OLD' }) }));
  assert.equal(result, '새 대화 답');
  assert.equal(sent.length, 2);
});

// xAI Responses (2026-12-16 실제 키로 확인): 응답 모양은 OpenAI와 같고 id는 UUID, 다만 instructions는 previous_response_id와 같이 못 보낸다(400).
// 그래서 시스템 프롬프트는 input의 system 항목으로 매 턴 보낸다. 모르는 id는 404 {code:'not-found', error:'…'}.
const xai = (extra = {}) => ({ provider: 'xai', model: 'grok-4.3', apiKey: 'xai-SECRET-123456789', ...extra });
const UUID = 'b0b4afd7-969c-934f-b14e-1cc5c164cc67';

test('xAI 첫 턴: /responses, 시스템 프롬프트는 instructions가 아니라 input의 system 항목, 안내문은 사용자 글 앞에', async () => {
  const ids = [];
  const { sent, result } = await withFetch([json(msg(UUID, '안녕'))], () =>
    callLLM(xai(), { system: 'SYS', text: '질문' }, { session: sess({ onId: (i) => ids.push(i) }) }));
  assert.equal(result, '안녕');
  assert.deepEqual(ids, [UUID]);
  assert.equal(sent[0].url, 'https://api.x.ai/v1/responses');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer xai-SECRET-123456789');
  assert.deepEqual(sent[0].body, { model: 'grok-4.3', input: [{ role: 'system', content: 'SYS' }, { role: 'user', content: '[프로크리에이트 안내]\n\n질문' }], store: true });
});

test('xAI 다음 턴: previous_response_id + system 항목(instructions 없음), 이미지는 사용자 항목의 input_image', async () => {
  const blob = new Blob([Uint8Array.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
  const { sent } = await withFetch([json(msg('r2', '답'))], () =>
    callLLM(xai(), { system: 'SYS', text: '이어서', images: [blob] }, { session: sess({ previousId: UUID }) }));
  const b = sent[0].body;
  assert.equal(b.previous_response_id, UUID);
  assert.ok(!('instructions' in b));
  assert.deepEqual(b.input[0], { role: 'system', content: 'SYS' });
  assert.deepEqual(b.input[1], { role: 'user', content: [{ type: 'input_text', text: '이어서' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,/9j/' }] });
});

test('xAI: 모르는 id(404 not-found)면 안내문과 함께 새 대화로 한 번 다시 보내고 onReset, 키 오류(400 Incorrect API key)는 재시도 안 함', async () => {
  const notFound = () => json({ code: 'not-found', error: 'Response with id=old not found' }, 404);
  let reset = 0;
  const ids = [];
  const { sent, result } = await withFetch([notFound(), json(msg('fresh', '새로'))], () =>
    callLLM(xai(), { system: 'SYS', text: '질문' }, { session: sess({ previousId: 'old', onId: (i) => ids.push(i), onReset: () => reset++ }) }));
  assert.equal(result, '새로');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body.previous_response_id, 'old');
  assert.ok(!('previous_response_id' in sent[1].body));
  assert.equal(sent[1].body.input[1].content, '[프로크리에이트 안내]\n\n질문');
  assert.deepEqual(ids, ['fresh']);
  assert.equal(reset, 1);
  const bad = await withFetch([json({ code: 'invalid-argument', error: 'Incorrect API key provided. You can obtain an API key from https://console.x.ai.' }, 400)], () =>
    callLLM(xai(), { text: 'q' }, { session: sess({ previousId: 'old', onReset: () => assert.fail('재시도하면 안 돼요') }) }).catch((e) => e));
  assert.equal(bad.result.code, 'auth');
  assert.equal(bad.sent.length, 1);
});

test('xAI: 문자열 오류 본문 속 키는 가려지고, 429·403·5xx는 다시 보내지 않고, 404가 두 번이면 onReset 없이 오류를 보여 준다', async () => {
  const fail = (status, body) => withFetch([json(body, status)], () =>
    callLLM(xai(), { text: 'q' }, { session: sess({ previousId: 'old', onReset: () => assert.fail('재시도하면 안 돼요') }) }).catch((e) => e));
  let r = await fail(400, { code: 'invalid-argument', error: 'bad key xai-SECRET-123456789 here' });
  assert.equal(r.sent.length, 1);
  assert.ok(!r.result.message.includes('xai-SECRET-123456789'));
  for (const status of [429, 403, 500, 503]) {
    r = await fail(status, { code: 'x', error: 'nope' });
    assert.equal(r.sent.length, 1, `HTTP ${status}`);
  }
  let reset = 0;
  const nf = () => json({ code: 'not-found', error: 'The model grok-x does not exist' }, 404);
  const two = await withFetch([nf(), nf()], () =>
    callLLM(xai(), { text: 'q' }, { session: sess({ previousId: 'old', onReset: () => reset++ }) }).catch((e) => e));
  assert.equal(two.sent.length, 2);
  assert.equal(two.result.code, 'not_found');
  assert.equal(reset, 0);
});
