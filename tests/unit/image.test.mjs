import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateImage, imageSize, parseImage, sniffImage } from '../../js/llm.js';

/** 헤더만 있는 PNG (IHDR 폭×높이). 크기 검사는 헤더만 읽는다. */
const png = (w, h) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
const PNG = png(1024, 1024);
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

test('imageSize: PNG·JPEG·WebP(VP8X/VP8L/VP8) 헤더에서 폭×높이를 읽고, 모르거나 잘렸으면 null', () => {
  assert.deepEqual(imageSize(png(640, 480)), { w: 640, h: 480 });
  // JPEG: SOI, APP0(길이 16), SOF0(높이 480=0x01E0, 폭 640=0x0280)
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, 0x01, 0xe0, 0x02, 0x80, 3]);
  assert.deepEqual(imageSize(jpg), { w: 640, h: 480 });
  const riff = (fourcc, body) => Uint8Array.from([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)), [...fourcc].map((c) => c.charCodeAt(0)), [0, 0, 0, 0], body));
  // VP8X: 캔버스 (폭-1, 높이-1)을 3바이트씩, 앞에 플래그 4바이트
  assert.deepEqual(imageSize(riff('VP8X', [0, 0, 0, 0, 0x7f, 0x02, 0, 0xdf, 0x01, 0])), { w: 640, h: 480 });
  // VP8 (손실): 시그니처 3바이트 뒤 폭·높이 14비트 LE (시작 코드 9d 01 2a 뒤)
  assert.deepEqual(imageSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01])), { w: 640, h: 480 });
  // VP8L (무손실): 0x2f 뒤 14+14비트 (폭-1, 높이-1)
  assert.deepEqual(imageSize(riff('VP8L', [0x2f, 0x7f, 0xc2, 0x77, 0x00])), { w: 640, h: 480 });
  assert.equal(imageSize(png(1, 1).subarray(0, 12)), null); // 잘린 헤더
  assert.equal(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 2])), null); // SOF 없음
});

test('generateImage: 해상도 폭탄(헤더가 거대한 PNG)·거대한 본문·깨진/이상한 base64는 디코딩 전에 버린다', async () => {
  const try_ = (body, init) => withFetch(new Response(JSON.stringify(body), init), () => generateImage(cfg('openai'), { prompt: 'x' }).catch((e) => e));
  let { result } = await try_({ data: [{ b64_json: b64(png(30000, 30000)) }] });
  assert.equal(result.code, 'bad_image'); // 변 길이 상한 8192
  ({ result } = await try_({ data: [{ b64_json: b64(png(8000, 8000)) }] }));
  assert.equal(result.code, 'bad_image'); // 총 픽셀 상한 4,000만
  ({ result } = await try_({ data: [{ b64_json: b64(png(4096, 4096)) }] }));
  assert.equal(result.type, 'image/png'); // 정상 크기는 통과
  for (const weird of [{ x: 1 }, 123, ['a'], '%%%not-base64%%%', 'AAA']) {
    ({ result } = await try_({ data: [{ b64_json: weird }] }));
    assert.ok(result instanceof Error && ['bad_image', 'empty'].includes(result.code), `weird=${JSON.stringify(weird)} → ${result.code}`);
  }
  ({ result } = await try_({ data: [{ b64_json: b64(PNG) }] }, { status: 200, headers: { 'content-length': '999999999' } }));
  assert.equal(result.code, 'bad_image'); // 본문이 너무 크다고 알려 오면 읽지 않는다
  // 폴리글롯: 매직 바이트는 PNG, 뒤에 SVG — 재인코딩 단계(toJpeg)에서 래스터화되어 스크립트는 남지 않는다. 여기서는 PNG로만 통과
  const poly = new Uint8Array([...png(1, 1), ...new TextEncoder().encode('<svg onload=alert(1)>')]);
  ({ result } = await try_({ data: [{ b64_json: b64(poly) }] }));
  assert.equal(result.type, 'image/png');
});

test('generateImage: fetch에 no-referrer·credentials omit이 붙는다', async () => {
  const { sent } = await withFetch(ok({ data: [{ b64_json: b64(PNG) }] }), () => generateImage(cfg('openai'), { prompt: 'x' }));
  assert.equal(sent[0].init.referrerPolicy, 'no-referrer');
  assert.equal(sent[0].init.credentials, 'omit');
});
