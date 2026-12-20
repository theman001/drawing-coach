// Fake LLM server speaking the OpenAI and Gemini wire formats, with real CORS
// (so the browser's preflight for Authorization / x-goog-api-key is exercised for real).
//   POST /v1/chat/completions                → OpenAI-compatible shape (OpenAI, xAI)
//   POST /v1beta/models/{model}:generateContent → Gemini shape
// Streaming requests (OpenAI `stream: true`, Gemini :streamGenerateContent) get SSE, sent in
// small pieces a few ms apart, each event cut in half mid-bytes so the client has to stitch chunks.
//   POST /v1/images/generations              → { data: [{ b64_json }] } (OpenAI, xAI)
//   POST /v1beta/models/{model}:generateContent with generationConfig.responseModalities → inlineData image
//   POST /v1beta/interactions                → Gemini Interactions: keeps chats by id (previous_interaction_id; unknown id → 404),
//                                              SSE step.delta events when stream:true. Its preflight refuses an Api-Revision header like Google's.
//   POST /v1/responses                       → OpenAI Responses: previous_response_id chats (unknown id → 400 previous_response_not_found), SSE response.* events
//   GET  /__forget                           → forget every Interactions chat (simulates expiry)
//   GET  /__last                             → last request (method, path, headers, body) for debugging
// Run alone: node tests/fake-llm.mjs [port]
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

/** A real 1×1 PNG, what the fake image endpoints return (base64). */
export const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** Pick a canned answer from the prompt so every step gets something plausible. */
export function cannedReply(prompt) {
  const echo = prompt.match(/ECHO>>([\s\S]*?)<<ECHO/); // tests pick the reply through the memo
  if (echo) return echo[1];
  if (/"안녕"이라고만/.test(prompt)) return '안녕';
  const fill = prompt.match(/서로 다른 레퍼런스 그림 (\d+)장의/);
  if (fill) return Array.from({ length: Number(fill[1]) }, (_, i) => `${i + 1}. A pastel storybook-style character study number ${i + 1}, thick outer contour, two-tone cel shading.`).join('\n');
  if (/연습할 소재를 정해 줘/.test(prompt)) return '소재: 달걀 한 개\n적용할 그림체 규칙: 외곽선은 안쪽 선보다 1.5배 굵게\n과제: 달걀을 세 가지 각도로 그려 보기\n브러시 성격: 연필';
  if (/난이도 기준 안에 있는지/.test(prompt)) return '판정: 적합'; // 레슨 연습 그림 난이도 점검: 기본은 적합
  if (/졸업 시험 원본|졸업 시험\(변주\)의 소재/.test(prompt))
    return '잘 따라 그렸어요. 계속 이대로!\n\n가장 먼저 고칠 점: 명암 단계를 또렷하게.\n\n- 선/형태: 7/10 — 안정적이에요\n- 비율: 7/10 — 좋아요\n- 명암: 6/10 — 단계가 흐려요\n- 색: 7/10 — 맞아요\n- 질감·브러시: 6/10 — 무난해요\n- 구도: 7/10 — 좋아요\n- 선 안정성: 7/10 — 떨림 없음\n- 형태 관찰: 7/10 — 좋아요\n- 비율 감각: 7/10 — 좋아요\n- 명암·색 이해: 6/10 — 대체로 맞아요';
  if (/수준을 재려고/.test(prompt))
    return '선이 자신 있어요. 계속 그려 봐요!\n\n가장 먼저 고칠 점: 외곽선 굵기 차이를 더 크게.\n\n- 선/형태: 7/10 — 외곽선이 깔끔해요\n- 비율: 6/10 — 머리가 조금 커요\n- 명암: 5/10 — 2단 음영이 흐려요\n- 색: 6/10 — 파스텔 톤은 맞아요\n- 질감·브러시: 4/10 — 질감이 없어요\n- 구도: 5/10 — 중앙에 몰렸어요\n- 선 안정성: 6/10 — 떨림이 조금 있어요\n- 형태 관찰: 5/10 — 단순화는 좋아요\n- 비율 감각: 5/10 — 팔이 짧아요\n- 명암·색 이해: 5/10 — 대체로 맞아요';
  if (/여섯 요소가 각각/.test(prompt)) return [1, 2, 3, 4, 5, 6].map((i) => `${i}. 있음`).join('\n'); // 진단·시험 그림 검수: 기본은 다 보임
  if (/이미지 지시문을 써 줘/.test(prompt)) return 'A pastel storybook-style hand study, thick outer contour, two-tone cel shading, plain background.';
  if (/분해해 줘/.test(prompt))
    return '| 항목 | 규칙 | 관찰 근거 |\n|---|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 | 머리카락 외곽 |\n| 비율 | 머리:몸 = 1:5 | 전신 컷 |\n| 명암 | 2단 셀 음영 | 얼굴 그림자 |\n| 색 | 채도 낮은 파스텔 | 배경 |\n| 질감·브러시 | 연필 질감 브러시 | 외곽선 끝 |\n| 구도·연출 | 인물은 화면 1/3 지점 | 대부분의 컷 |\n\n## 가장 먼저 익힐 규칙 3개\n1. 외곽선 굵기 차이\n2. 2단 셀 음영\n3. 1:5 비율';
  if (/레슨 피드백을 부탁해/.test(prompt))
    return '체크 1: ○ — 선이 한 번에 쭉 그어졌어요\n체크 2: △ — 끝이 조금 흔들려요\n체크 3: × — 굵기가 일정하지 않아요\n체크 4: 확인 못 함 — 그림에서 보이지 않아요\n\n**잘한 점**: 선 정리가 깔끔해요.\n**고칠 점**: 선 끝이 흔들려요. 손목을 고정해 보세요.\n\n**그림 실력 팁**: 선을 10분 그어 보세요.\n**Procreate 꿀팁**: 안정화를 조금 올려 보세요.\n\n점수: 6/10\n다음에 고칠 것: 외곽선만 1.5배 굵게.';
  if (/모작이야/.test(prompt))
    return '선 정리가 깔끔해요.\n\n1. **위치**: 왼쪽 눈\n   **차이**: 눈꼬리 각도가 낮아요\n   **고치는 법**: 눈꼬리를 10도 올려 보세요\n2. **위치**: 머리카락 외곽선\n   **차이**: 외곽선과 안쪽 선 굵기가 같아요\n   **고치는 법**: 외곽선만 브러시 크기 1.5배로\n\n**그림 실력 팁**: 굵기 2종 선을 10분 긋고 차이가 한눈에 보이면 성공이에요.\n**Procreate 꿀팁**: 브러시 스튜디오의 안정화로 선 떨림을 줄여 보세요.\n\n점수: 6/10\n다음에 고칠 것: 외곽선만 1.5배 굵게.';
  if (/연습 과제 3개/.test(prompt))
    return '## 반복되는 약점\n- 외곽선 굵기 차이가 약해요\n\n## 과제\n1. **목표 약점**: 외곽선\n   - **방법**: 0~10분 굵기 2종 선 긋기, 10~20분 얼굴 3개\n   - **성공 기준**: 외곽선이 안쪽 선보다 확실히 굵다';
  if (/과제 결과야/.test(prompt)) return '| 과제 | 판정 | 근거 |\n|---|---|---|\n| 1 | 달성 | 굵기 차이가 보여요 |\n\n다음엔 손 외곽선도 같은 규칙으로!';
  if (/채점해 줘/.test(prompt)) return '외곽선 규칙이 잘 맞았어요.\n\n- 어긋난 규칙: 명암이 3단이에요 → 2단으로 줄여 보세요\n\n- 그림 실력 팁: 구 하나에 2단 음영을 5분 칠해 보세요.\n- Procreate 꿀팁: 알파 잠금으로 칠한 영역 안에서만 음영을 넣어 보세요.\n\n점수: 8/10';
  if (/그리려고 해/.test(prompt)) return '## 핵심 규칙 3개\n1. 외곽선 1.5배\n2. 2단 셀 음영\n3. 파스텔 톤\n\n## 흔한 실수 2개\n- 털을 하나하나 그리기\n- 그림자를 3단으로 나누기';
  if (/일관성/.test(prompt)) return '## 흔들리는 항목\n- 눈 크기\n\n## 잘 지킨 항목\n- 외곽선\n\n## 다음에 의식할 규칙\n- 눈 너비는 얼굴 폭의 1/4\n\n## 그림 실력 팁\n- 눈을 얼굴 폭 1/4로 재는 연습을 10분 해 보세요.\n\n## Procreate 꿀팁\n- 그리기 가이드로 얼굴 폭 눈금을 띄워 보세요.';
  return '좋아요! 다음 단계로 가 볼까요?';
}

/** The SSE events each platform streams for `text` (format: 'openai' | 'gemini'). */
export function sseEvents(format, text, size = 8, id = 'v1_x') {
  const chars = [...text];
  const pieces = [];
  for (let i = 0; i < chars.length; i += size) pieces.push(chars.slice(i, i + size).join(''));
  const ev = (data) => `data: ${JSON.stringify(data)}\n\n`;
  if (format === 'responses') {
    const typed = (type, data) => `event: ${type}\n${ev({ type, ...data })}`;
    return [
      typed('response.created', { response: { id, status: 'in_progress' } }),
      typed('response.reasoning_summary_text.delta', { delta: '(생각 요약: 비밀)' }), // must not show
      ...pieces.map((t) => typed('response.output_text.delta', { delta: t })),
      typed('response.completed', { response: { id, status: 'completed' } }),
    ];
  }
  if (format === 'interactions') {
    return [
      `event: interaction.created\n${ev({ event_type: 'interaction.created', interaction: { id, status: 'in_progress' } })}`,
      ev({ event_type: 'step.start', index: 0, step: { type: 'thought' } }),
      ev({ event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: '(생각 요약: 비밀)' } } }), // must not show
      ev({ event_type: 'step.start', index: 1, step: { type: 'model_output' } }),
      ...pieces.map((t) => ev({ event_type: 'step.delta', index: 1, delta: { type: 'text', text: t } })),
      ev({ event_type: 'step.stop', index: 1 }),
      `event: interaction.completed\n${ev({ event_type: 'interaction.completed', interaction: { id, status: 'completed' } })}`,
      'data: [DONE]\n\n',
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
async function sse(res, format, text, cors, pace = 10, id) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', ...cors });
  for (const ev of sseEvents(format, text, 8, id)) {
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
  const chats = new Set(); // Interactions ids the "server" still remembers
  let seq = 0;
  const server = createServer(async (req, res) => {
    const cors = { 'Access-Control-Allow-Origin': req.headers.origin || '*' };
    if (req.method === 'OPTIONS') {
      // Google's /interactions preflight answers 403 when the page asks to send Api-Revision
      if (/\/interactions$/.test(req.url) && /api-revision/i.test(req.headers['access-control-request-headers'] || ''))
        { res.writeHead(403, cors); return res.end(); }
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
    if (req.method === 'GET' && path === '/__forget') { chats.clear(); return json(res, 200, { ok: true }, cors); }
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
    if (path.endsWith('/responses')) {
      const xai = path.startsWith('/xai/'); // xAI quirks (checked live 2026-12-16): no instructions with previous_response_id, 404 for an unknown id
      if (xai && body.instructions && body.previous_response_id)
        return json(res, 400, { code: '400', error: 'Argument not supported: instructions and previous_response_id together' }, cors);
      if (body.previous_response_id && !chats.has(body.previous_response_id))
        return json(res, xai ? 404 : 400, xai
          ? { code: 'not-found', error: `Response with id=${body.previous_response_id} not found` }
          : { error: { message: `Previous response with id '${body.previous_response_id}' not found.`, type: 'invalid_request_error', param: 'previous_response_id', code: 'previous_response_not_found' } }, cors);
      const input = body.input;
      const parts = (m) => (typeof m.content === 'string' ? [{ type: 'input_text', text: m.role === 'system' ? '' : m.content }] : m.content || []);
      const text = typeof input === 'string' ? input : (input || []).flatMap(parts).filter((p) => p.type === 'input_text').map((p) => p.text).join('');
      const id = `resp_${++seq}`;
      chats.add(id);
      if (body.stream === true) return sse(res, 'responses', cannedReply(text), cors, pace, id);
      return json(res, 200, { id, object: 'response', status: 'completed', output: [{ type: 'reasoning', id: 'rs_1', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: cannedReply(text) }] }] }, cors);
    }
    if (path.endsWith('/interactions')) {
      if (body.previous_interaction_id && !chats.has(body.previous_interaction_id))
        return json(res, 404, { error: { code: 404, message: 'Interaction not found', status: 'NOT_FOUND' } }, cors);
      const input = body.input;
      const text = typeof input === 'string' ? input : (input || []).filter((p) => p.type === 'text').map((p) => p.text).join('');
      const id = `v1_${++seq}`;
      chats.add(id);
      if (body.stream === true) return sse(res, 'interactions', cannedReply(text), cors, pace, id);
      return json(res, 200, { id, status: 'completed', object: 'interaction', steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text: cannedReply(text) }] }] }, cors);
    }
    if (path.endsWith('/images/generations'))
      return json(res, 200, { created: 1, data: [{ b64_json: TINY_PNG_B64 }] }, cors);
    if (path.endsWith(':generateContent') && body.generationConfig?.responseModalities?.includes('IMAGE'))
      return json(res, 200, { candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }] }, finishReason: 'STOP' }] }, cors);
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
