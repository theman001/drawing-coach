import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateImage, parseImage, sniffImage } from '../../js/llm.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const b64 = (u8) => Buffer.from(u8).toString('base64');

test('parseImage: OpenAI/xAI는 data[0].b64_json, Gemini는 inlineData·inline_data 둘 다 읽고, 없으면 빈 문자열', () => {
  assert.equal(parseImage('openai', { data: [{ b64_json: 'AAA' }] }), 'AAA');
  assert.equal(parseImage('openai', { data: [{ url: 'https://x/y.png' }] }), '');
  const parts = (p) => ({ candidates: [{ content: { parts: p } }] });
  assert.equal(parseImage('gemini', parts([{ text: '설명' }, { inlineData: { mimeType: 'image/png', data: 'BBB' } }])), 'BBB');
  assert.equal(parseImage('gemini', parts([{ inline_data: { mime_type: 'image/png', data: 'CCC' } }])), 'CCC');
  assert.equal(parseImage('gemini', parts([{ text: '안전 필터' }])), '');
  assert.equal(parseImage('openai', null), '');
});

test('sniffImage: 매직 바이트로 PNG·JPEG·WebP만 통과, SVG·텍스트·빈 입력은 거부', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0])), 'image/jpeg');
  assert.equal(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(sniffImage(new TextEncoder().encode('GIF89a')), null);
  assert.equal(sniffImage(new Uint8Array()), null);
});

/** fetch를 가짜로 바꿔 한 번 부르고, 보낸 요청과 결과를 돌려준다. */
async function withFetch(response, run) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return response; };
  try { return { sent, result: await run() }; } finally { globalThis.fetch = real; }
}
const ok = (json) => new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
const cfg = (provider, extra = {}) => ({ provider, model: 'chat-m', imageModel: 'img-m', apiKey: 'sk-SECRET-123', ...extra });

test('generateImage: 플랫폼별 요청 형식 (URL, 인증 헤더, 본문의 모델 = 이미지 모델)', async () => {
  const good = { data: [{ b64_json: b64(PNG) }] };
  let r = await withFetch(ok(good), () => generateImage(cfg('openai'), { prompt: 'a cat' }));
  assert.equal(r.sent[0].url, 'https://api.openai.com/v1/images/generations');
  assert.equal(r.sent[0].init.headers.Authorization, 'Bearer sk-SECRET-123');
  assert.deepEqual(r.sent[0].body, { model: 'img-m', prompt: 'a cat', n: 1, size: '1024x1024' }); // response_format 없음
  assert.equal(r.result.type, 'image/png');

  r = await withFetch(ok(good), () => generateImage(cfg('xai'), { prompt: 'a cat' }));
  assert.equal(r.sent[0].url, 'https://api.x.ai/v1/images/generations');
  assert.equal(r.sent[0].body.response_format, 'b64_json');
  assert.equal(r.sent[0].body.model, 'img-m');

  r = await withFetch(ok({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: b64(PNG) } }] } }] }),
    () => generateImage(cfg('gemini'), { prompt: 'a cat' }));
  assert.equal(r.sent[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/img-m:generateContent');
  assert.equal(r.sent[0].init.headers['x-goog-api-key'], 'sk-SECRET-123');
  assert.deepEqual(r.sent[0].body.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
  assert.equal(r.sent[0].body.contents[0].parts[0].text, 'a cat');
  assert.ok(!r.sent[0].url.includes('sk-SECRET'));
});

test('generateImage: 이미지 모델이 비면 요청 없이 config 오류, 이미지 아닌 응답(SVG·텍스트·빈 값)은 거부', async () => {
  const none = await withFetch(ok({}), () => generateImage(cfg('openai', { imageModel: '' }), { prompt: 'x' }).catch((e) => e));
  assert.equal(none.result.code, 'config');
  assert.equal(none.sent.length, 0);

  const svg = b64(new TextEncoder().encode('<svg onload="alert(1)"/>'));
  for (const body of [{ data: [{ b64_json: svg }] }, { data: [{ b64_json: '' }] }, { data: [] }]) {
    const { result } = await withFetch(ok(body), () => generateImage(cfg('openai'), { prompt: 'x' }).catch((e) => e));
    assert.ok(['empty', 'bad_image'].includes(result.code), `code=${result.code}`);
  }
});

test('generateImage: HTTP 오류 문구에 키가 남지 않고, 404는 이미지 모델명을 가리킨다', async () => {
  const body = { error: { message: 'bad key sk-SECRET-123' } };
  let { result } = await withFetch(new Response(JSON.stringify(body), { status: 401 }), () => generateImage(cfg('openai'), { prompt: 'x' }).catch((e) => e));
  assert.equal(result.code, 'auth');
  assert.ok(!result.message.includes('sk-SECRET-123'));
  ({ result } = await withFetch(new Response('{}', { status: 404 }), () => generateImage(cfg('openai'), { prompt: 'x' }).catch((e) => e)));
  assert.match(result.message, /img-m/);
});
