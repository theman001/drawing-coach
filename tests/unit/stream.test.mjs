// SSE parser + callLLM streaming path, with fetch stubbed (plain Node, no browser).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { callLLM, parseSSE } from '../../js/llm.js';
import { sseEvents } from '../fake-llm.mjs';

/** Feed `parts` one after another the way readSSE does; collect every event. */
function feed(parts) {
  let rest = '';
  const events = [];
  for (const p of parts) {
    const r = parseSSE(rest + p);
    rest = r.rest;
    events.push(...r.events);
  }
  return { events, rest };
}

test('parseSSE: complete events out, unfinished tail carried over', () => {
  assert.deepEqual(parseSSE('data: a\n\ndata: b'), { events: [{ event: 'message', data: 'a' }], rest: 'data: b' });
  assert.deepEqual(parseSSE(''), { events: [], rest: '' });
});

test('parseSSE: event name, several data lines, comments, field without space or value', () => {
  const { events } = feed([': keep-alive\n\nevent: content_block_delta\ndata: {"x":\ndata: 1}\nid: 7\nretry: 10\n\ndata:tight\n\ndata\n\ndata:  two\n\n']);
  assert.deepEqual(events, [
    { event: 'content_block_delta', data: '{"x":\n1}' },
    { event: 'message', data: 'tight' },
    { event: 'message', data: '' },
    { event: 'message', data: ' two' }, // only one leading space is dropped
  ]);
});

test('parseSSE: CRLF, lone CR, and a CR cut from its LF across chunks', () => {
  assert.deepEqual(feed(['data: a\r\n\r\ndata: b\r\rdata: c\n\n']).events.map((e) => e.data), ['a', 'b', 'c']);
  // "data: a\r" | "\ndata: b…" is ONE event with two lines, not two events
  assert.deepEqual(feed(['data: a\r', '\ndata: b\r\n\r\n']).events, [{ event: 'message', data: 'a\nb' }]);
  assert.deepEqual(feed(['data: a\r\n', '\r\n']).events, [{ event: 'message', data: 'a' }]);
});

test('parseSSE: same events whatever the chunk boundaries', () => {
  const stream = sseEvents('anthropic', '안녕하세요, 코치예요! **굵게**\n| 표 |').join('').replace(/\n/g, '\r\n');
  const whole = feed([stream]).events;
  assert.ok(whole.length > 5);
  for (const size of [1, 2, 3, 7, 50]) {
    const parts = [];
    for (let i = 0; i < stream.length; i += size) parts.push(stream.slice(i, i + size));
    assert.deepEqual(feed(parts).events, whole, `chunk size ${size}`);
  }
});

// ---------- callLLM over a stubbed fetch ----------
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** Stub fetch: answers with `bytes` cut into `size`-byte chunks, `gap` ms apart. Records the request. */
function stubFetch(bytes, { size = 3, gap = 0, type = 'text/event-stream', status = 200, stallAfter = Infinity } = {}) {
  const seen = {};
  globalThis.fetch = async (url, init) => {
    Object.assign(seen, { url, body: JSON.parse(init.body) });
    let i = 0;
    let ctl;
    const body = new ReadableStream({
      start(c) { ctl = c; },
      async pull(c) {
        if (i >= stallAfter) return new Promise(() => {}); // go silent
        if (gap) await new Promise((ok) => setTimeout(ok, gap));
        if (i >= bytes.length) return c.close();
        c.enqueue(bytes.subarray(i, (i += size)));
      },
    }, { highWaterMark: 0 });
    init.signal.addEventListener('abort', () => ctl.error(new DOMException('aborted', 'AbortError'))); // like real fetch
    return new Response(body, { status, headers: { 'content-type': type } });
  };
  return seen;
}

const TEXT = '좋아요! 🎨 외곽선은 **1.5배**로.\n\n| 항목 | 규칙 |\n|---|---|\n| 선 | 굵게 |';
const CFG = {
  openai: { provider: 'openai', model: 'm', apiKey: 'sk-SECRET-123456' },
  anthropic: { provider: 'anthropic', model: 'm', apiKey: 'sk-SECRET-123456' },
  gemini: { provider: 'gemini', model: 'm', apiKey: 'sk-SECRET-123456' },
};

for (const format of ['openai', 'anthropic', 'gemini']) {
  test(`callLLM streams ${format}: 3-byte chunks (split UTF-8), growing deltas, final text`, async () => {
    const seen = stubFetch(Buffer.from(sseEvents(format, TEXT).join('')));
    const deltas = [];
    const out = await callLLM(CFG[format], { text: 'hi' }, { onDelta: (t) => deltas.push(t) });
    assert.equal(out, TEXT.trim());
    assert.ok(deltas.length > 3);
    deltas.forEach((d, i) => i && assert.ok(d.startsWith(deltas[i - 1]) && d.length > deltas[i - 1].length));
    assert.ok(!deltas.some((d) => d.includes('비밀')), 'Gemini thought parts stay hidden');
    if (format === 'gemini') assert.match(seen.url, /:streamGenerateContent\?alt=sse$/);
    else assert.equal(seen.body.stream, true);
  });
}

test('callLLM: server ignored stream:true and sent JSON → parsed the old way', async () => {
  stubFetch(Buffer.from(JSON.stringify({ choices: [{ message: { content: '그냥 JSON' } }] })), { type: 'application/json' });
  assert.equal(await callLLM(CFG.openai, { text: 'hi' }, { onDelta: () => {} }), '그냥 JSON');
});

test('callLLM: no onDelta → no stream flag, plain generateContent URL', async () => {
  const seen = stubFetch(Buffer.from(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })), { type: 'application/json' });
  assert.equal(await callLLM(CFG.gemini, { text: 'hi' }), 'ok');
  assert.match(seen.url, /:generateContent$/);
  assert.equal(seen.body.stream, undefined);
});

test('callLLM: error inside the stream → Korean message, key redacted, partial text dropped', async () => {
  const events = sseEvents('anthropic', TEXT).slice(0, 5);
  events.push(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded for sk-SECRET-123456' } })}\n\n`);
  stubFetch(Buffer.from(events.join('')));
  await assert.rejects(callLLM(CFG.anthropic, { text: 'hi' }, { onDelta: () => {} }), (e) => {
    assert.equal(e.code, 'server');
    assert.match(e.message, /AI 서버가 잠깐 아픈가 봐요/);
    assert.ok(!e.message.includes('SECRET'));
    return true;
  });
  // OpenAI-compatible servers put { error } in a data line
  stubFetch(Buffer.from('data: {"error":{"message":"Rate limit","code":429}}\n\n'));
  await assert.rejects(callLLM(CFG.openai, { text: 'hi' }, { onDelta: () => {} }), { code: 'rate_limit' });
});

test('callLLM: HTTP error while streaming reads the body like before', async () => {
  stubFetch(Buffer.from(JSON.stringify({ error: { message: 'bad key sk-SECRET-123456' } })), { type: 'application/json', status: 401 });
  await assert.rejects(callLLM(CFG.openai, { text: 'hi' }, { onDelta: () => {} }), (e) => e.code === 'auth' && !e.message.includes('SECRET'));
});

test('callLLM: a reply that never ends is cut off at 200k chars', async () => {
  stubFetch(Buffer.from(sseEvents('openai', '반복'.repeat(100_001), 4096).join('')), { size: 1 << 16 });
  await assert.rejects(callLLM(CFG.openai, { text: 'hi' }, { onDelta: () => {} }), { code: 'too_long' });
});

test('callLLM: streaming timeout counts silence, not total time', async () => {
  // 8 chunks 40 ms apart = ~320 ms total, never 100 ms of silence → fine
  stubFetch(Buffer.from(sseEvents('openai', '조금씩 천천히 오는 답장이에요').join('')), { size: 60, gap: 40 });
  assert.equal(await callLLM(CFG.openai, { text: 'hi' }, { onDelta: () => {}, timeoutMs: 100 }), '조금씩 천천히 오는 답장이에요');
  // goes quiet after two chunks → aborted with the timeout message
  stubFetch(Buffer.from(sseEvents('openai', '멈춰 버린 답장').join('')), { size: 60, stallAfter: 120 });
  await assert.rejects(callLLM(CFG.openai, { text: 'hi' }, { onDelta: () => {}, timeoutMs: 100 }), (e) => e.code === 'timeout' && /초 동안 답이 없어서/.test(e.message));
});
