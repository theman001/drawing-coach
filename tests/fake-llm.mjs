// Fake LLM server speaking OpenAI, Anthropic and Gemini wire formats, with real CORS
// (so the browser's preflight for x-api-key / Authorization is exercised for real).
//   POST /v1/chat/completions                → OpenAI / DeepSeek / Ollama shape
//   POST /v1/messages                        → Anthropic shape
//   POST /v1beta/models/{model}:generateContent → Gemini shape
// Streaming requests (OpenAI/Anthropic `stream: true`, Gemini :streamGenerateContent) get SSE, sent in
// small pieces a few ms apart, each event cut in half mid-bytes so the client has to stitch chunks.
//   GET  /__last                             → last request (method, path, headers, body) for debugging
// Run alone: node tests/fake-llm.mjs [port]
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

/** Pick a canned answer from the prompt so every step gets something plausible. */
export function cannedReply(prompt) {
  const echo = prompt.match(/ECHO>>([\s\S]*?)<<ECHO/); // tests pick the reply through the memo
  if (echo) return echo[1];
  if (/"안녕"이라고만/.test(prompt)) return '안녕';
  if (/분해해 줘/.test(prompt))
    return '| 항목 | 규칙 | 관찰 근거 |\n|---|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 | 머리카락 외곽 |\n| 비율 | 머리:몸 = 1:5 | 전신 컷 |\n| 명암 | 2단 셀 음영 | 얼굴 그림자 |\n| 색 | 채도 낮은 파스텔 | 배경 |\n| 질감·브러시 | 연필 질감 브러시 | 외곽선 끝 |\n| 구도·연출 | 인물은 화면 1/3 지점 | 대부분의 컷 |\n\n## 가장 먼저 익힐 규칙 3개\n1. 외곽선 굵기 차이\n2. 2단 셀 음영\n3. 1:5 비율';
  if (/모작이야/.test(prompt))
    return '선 정리가 깔끔해요.\n\n1. **위치**: 왼쪽 눈\n   **차이**: 눈꼬리 각도가 낮아요\n   **고치는 법**: 눈꼬리를 10도 올려 보세요\n2. **위치**: 머리카락 외곽선\n   **차이**: 외곽선과 안쪽 선 굵기가 같아요\n   **고치는 법**: 외곽선만 브러시 크기 1.5배로\n\n다음에 고칠 것: 외곽선만 1.5배 굵게.';
  if (/연습 과제 3개/.test(prompt))
    return '## 반복되는 약점\n- 외곽선 굵기 차이가 약해요\n\n## 과제\n1. **목표 약점**: 외곽선\n   - **방법**: 0~10분 굵기 2종 선 긋기, 10~20분 얼굴 3개\n   - **성공 기준**: 외곽선이 안쪽 선보다 확실히 굵다';
  if (/과제 결과야/.test(prompt)) return '| 과제 | 판정 | 근거 |\n|---|---|---|\n| 1 | 달성 | 굵기 차이가 보여요 |\n\n다음엔 손 외곽선도 같은 규칙으로!';
  if (/채점해 줘/.test(prompt)) return '외곽선 규칙이 잘 맞았어요.\n\n- 어긋난 규칙: 명암이 3단이에요 → 2단으로 줄여 보세요\n\n점수: 8/10';
  if (/그리려고 해/.test(prompt)) return '## 핵심 규칙 3개\n1. 외곽선 1.5배\n2. 2단 셀 음영\n3. 파스텔 톤\n\n## 흔한 실수 2개\n- 털을 하나하나 그리기\n- 그림자를 3단으로 나누기';
  if (/일관성/.test(prompt)) return '## 흔들리는 항목\n- 눈 크기\n\n## 잘 지킨 항목\n- 외곽선\n\n## 다음에 의식할 규칙\n- 눈 너비는 얼굴 폭의 1/4';
  return '좋아요! 다음 단계로 가 볼까요?';
}

/** The SSE events each platform streams for `text` (format: 'openai' | 'anthropic' | 'gemini'). */
export function sseEvents(format, text, size = 8) {
  const chars = [...text];
  const pieces = [];
  for (let i = 0; i < chars.length; i += size) pieces.push(chars.slice(i, i + size).join(''));
  const ev = (data, event) => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
  if (format === 'anthropic') {
    return [
      ev({ type: 'message_start', message: { id: 'fake', type: 'message', role: 'assistant', content: [] } }, 'message_start'),
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, 'content_block_start'),
      ev({ type: 'ping' }, 'ping'),
      ...pieces.map((t) => ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }, 'content_block_delta')),
      ev({ type: 'content_block_stop', index: 0 }, 'content_block_stop'),
      ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, 'message_delta'),
      ev({ type: 'message_stop' }, 'message_stop'),
    ];
  }
  if (format === 'gemini') {
    return [
      ev({ candidates: [{ content: { role: 'model', parts: [{ text: '(생각 요약: 비밀)', thought: true }] } }] }), // must not show
      ...pieces.map((t) => ev({ candidates: [{ content: { role: 'model', parts: [{ text: t }] } }] })),
    ];
  }
  return [
    ev({ object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] }),
    ': keep-alive\n\n',
    ...pieces.map((t) => ev({ object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: t } }] })),
    ev({ object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
    'data: [DONE]\n\n',
  ];
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** pace: ms between the two halves of each event (paths under /slow/ use a longer pace for timing-sensitive tests) */
async function sse(res, format, text, cors, pace = 10) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', ...cors });
  for (const ev of sseEvents(format, text)) {
    const bytes = Buffer.from(ev);
    const cut = Math.ceil(bytes.length / 2); // may split a UTF-8 character too
    res.write(bytes.subarray(0, cut));
    await sleep(pace);
    res.write(bytes.subarray(cut));
    await sleep(pace);
  }
  res.end();
}

const json = (res, status, body, cors) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...cors });
  res.end(JSON.stringify(body));
};

export function startFakeLLM(port = 4174, host = '127.0.0.1') {
  let last = null;
  const server = createServer(async (req, res) => {
    const cors = { 'Access-Control-Allow-Origin': req.headers.origin || '*' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors,
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        // "*" does not cover Authorization, so echo exactly what the browser asked for
        'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || '*',
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }
    const path = new URL(req.url, 'http://x').pathname;
    const pace = path.startsWith('/slow/') ? 50 : 10;
    if (req.method === 'GET' && path === '/__last') return json(res, 200, last, cors);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { return json(res, 400, { error: { message: 'bad json' } }, cors); }
    last = { method: req.method, path, headers: req.headers, body };

    if (path.endsWith('/chat/completions')) {
      const user = body.messages?.at(-1)?.content;
      const text = typeof user === 'string' ? user : (user || []).map((p) => p.text || '').join('');
      if (body.stream === true) return sse(res, 'openai', cannedReply(text), cors, pace);
      return json(res, 200, { id: 'fake', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: cannedReply(text) }, finish_reason: 'stop' }] }, cors);
    }
    if (path.endsWith('/messages')) {
      const user = body.messages?.at(-1)?.content;
      const text = typeof user === 'string' ? user : (user || []).map((p) => p.text || '').join('');
      if (body.stream === true) return sse(res, 'anthropic', cannedReply(text), cors, pace);
      return json(res, 200, { id: 'fake', type: 'message', role: 'assistant', content: [{ type: 'text', text: cannedReply(text) }], stop_reason: 'end_turn' }, cors);
    }
    if (path.endsWith(':streamGenerateContent')) {
      const text = (body.contents?.at(-1)?.parts || []).map((p) => p.text || '').join('');
      return sse(res, 'gemini', cannedReply(text), cors, pace);
    }
    if (path.endsWith(':generateContent')) {
      const text = (body.contents?.at(-1)?.parts || []).map((p) => p.text || '').join('');
      return json(res, 200, { candidates: [{ content: { role: 'model', parts: [{ text: cannedReply(text) }] }, finishReason: 'STOP' }] }, cors);
    }
    json(res, 404, { error: { message: `no route ${path}` } }, cors);
  });
  return new Promise((ok) => server.listen(port, host, () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || 4174;
  await startFakeLLM(port);
  console.log(`fake LLM: http://127.0.0.1:${port}`);
}
