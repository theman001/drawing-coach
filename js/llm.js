// One adapter for every platform: callLLM(cfg, { system, text, images }, { onDelta }).
// cfg = { provider, model, imageModel, apiKey, baseUrl }. images = Blob[] (JPEG from images.js).
// onDelta(textSoFar) turns on streaming (SSE). Formats checked against the official docs on 2026-12-15:
//   OpenAI-compatible  body stream:true → data: chat.completion.chunk (choices[0].delta.content) … data: [DONE]
//   Gemini             :streamGenerateContent?alt=sse → each data: is a GenerateContentResponse chunk
//   Gemini "interactions" POST {base}/interactions, checked live 2026-12-16: server keeps the chat, previous_interaction_id
//                      continues it, SSE events step.delta {delta:{type:'text',text}} + interaction.completed
//   OpenAI "responses"  POST {base}/responses, docs 2026-12-16 (request fields and error texts checked with a real key, the
//                      success body and SSE not: no credits): previous_response_id, SSE response.output_text.delta + response.completed
// Model IDs checked against each platform's official model docs on 2026-12-15.
// models = reasoning models the coach talks to (all take image input), imageModels = image generation
// models. The first of each list is the default.

export const PROVIDERS = {
  openai: {
    label: 'OpenAI (GPT)', format: 'openai', base: 'https://api.openai.com/v1',
    models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.6-luna'],
    imageModels: ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare'],
  },
  gemini: {
    label: 'Google (Gemini)', format: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash'],
    imageModels: ['gemini-nano-banana-3', 'gemini-3-pro-image', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image'],
  },
  // ponytail: xAI one-shot calls (connection test, image briefs) use its OpenAI-compatible /chat/completions, which its docs now call legacy;
  // the coach chat uses /responses (session). Move the one-shots there too if xAI drops chat/completions.
  xai: {
    label: 'xAI (Grok)', format: 'openai', base: 'https://api.x.ai/v1',
    models: ['grok-4.7', 'grok-4.6', 'grok-4.5', 'grok-4.3', 'grok-4.20-0309-reasoning'],
    imageModels: ['grok-imagine-image-2.0', 'grok-imagine-image'],
  },
};

/** The platform named `name`, or null. Own keys only, so stored names like "toString" are not platforms. */
export const providerOf = (name) => (typeof name === 'string' && Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name] : null);

/** Base URLs the CSP lets through: any https, or plain http only on this device (loopback). */
export const okBaseUrl = (url) => /^(https:\/\/[^\s/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)(\/\S*)?$/i.test(url);

export const TIMEOUT_MS = 180_000;
const MAX_REPLY = 200_000; // chars; same cap as a record's text in backups. Stops a model stuck in a loop.

export class LLMError extends Error {
  constructor(message, code) { super(message); this.name = 'LLMError'; this.code = code; }
}

const BUILD = {
  openai: ({ base, cfg, system, text, imgs, stream }) => ({
    url: `${base}/chat/completions`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: {
      model: cfg.model,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        {
          role: 'user',
          // text-only requests send a plain string so text-only models accept them
          content: imgs.length
            ? [{ type: 'text', text }, ...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))]
            : text,
        },
      ],
      ...(stream ? { stream: true } : {}),
    },
  }),
  gemini: ({ base, cfg, system, text, imgs, stream }) => ({
    url: `${base}/models/${encodeURIComponent(cfg.model.replace(/^models\//, ''))}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
    body: {
      ...(system ? { system_instruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text }, ...imgs.map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } }))] }],
    },
  }),
};

// Server-side state: the platform keeps the conversation (55 days paid, 1 day free), we only send the new turn.
// system_instruction is interaction-scoped, so it goes out every turn. No Api-Revision header: CORS rejects it (403 preflight).
BUILD.interactions = ({ base, cfg, system, text, imgs, stream, previousId }) => ({
  url: `${base}/interactions`,
  headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
  body: {
    model: cfg.model.replace(/^models\//, ''),
    ...(system ? { system_instruction: system } : {}),
    input: imgs.length ? [{ type: 'text', text }, ...imgs.map((i) => ({ type: 'image', data: i.data, mime_type: i.mime }))] : text,
    ...(previousId ? { previous_interaction_id: previousId } : {}),
    store: true,
    ...(stream ? { stream: true } : {}),
  },
});

BUILD.responses = ({ base, cfg, system, text, imgs, stream, previousId }) => {
  const user = imgs.length
    ? [{ type: 'input_text', text }, ...imgs.map((i) => ({ type: 'input_image', image_url: `data:${i.mime};base64,${i.data}` }))]
    : text;
  // xAI rejects `instructions` together with previous_response_id (400, checked live 2026-12-16) but takes a system item in `input`.
  const xai = cfg.provider === 'xai' && system;
  return {
    url: `${base}/responses`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: {
      model: cfg.model,
      ...(system && !xai ? { instructions: system } : {}), // applies to this request only, so it goes out every turn
      input: xai ? [{ role: 'system', content: system }, { role: 'user', content: user }]
        : imgs.length ? [{ role: 'user', content: user }] : text,
      ...(previousId ? { previous_response_id: previousId } : {}),
      store: true,
      ...(stream ? { stream: true } : {}),
    },
  };
};

const PARSE = {
  openai: (j) => {
    const c = j?.choices?.[0]?.message?.content;
    return Array.isArray(c) ? c.map((p) => p?.text || '').join('') : c;
  },
  gemini: (j) => (j?.candidates?.[0]?.content?.parts || []).filter((p) => !p?.thought).map((p) => p?.text || '').join(''),
};

// The default API revision's response shape is unverified without a key, so accept `steps`, `output_text` and legacy `outputs`.
PARSE.interactions = (j) => {
  const fromSteps = (j?.steps || []).filter((x) => x?.type === 'model_output').flatMap((x) => x.content || []);
  const parts = fromSteps.length ? fromSteps : (j?.outputs || []);
  return parts.filter((c) => c?.type === 'text').map((c) => c.text || '').join('') || (typeof j?.output_text === 'string' ? j.output_text : '');
};

PARSE.responses = (j) => (j?.output || []).filter((o) => o?.type === 'message').flatMap((o) => o.content || [])
  .filter((c) => c?.type === 'output_text').map((c) => c.text || '').join(''); // reasoning items and refusals are not answer text

/** Text piece carried by one parsed SSE `data:` JSON. */
const DELTA = {
  openai: (j) => j?.choices?.[0]?.delta?.content,
  gemini: PARSE.gemini, // every chunk is a whole GenerateContentResponse
  responses: (j) => (j?.type === 'response.output_text.delta' && typeof j.delta === 'string' ? j.delta : ''),
  interactions: (j) => (j?.event_type === 'step.delta' && j.delta?.type === 'text' ? j.delta.text : ''), // thought deltas are not text
};

/**
 * Pure, incremental SSE parser. Give it everything not consumed yet (rest + new text);
 * it returns the complete events and the unfinished tail to carry over.
 * Handles LF / CRLF / CR, comment lines (":"), multi-line data, and a CR split from its LF.
 */
export function parseSSE(buf) {
  const tail = buf.endsWith('\r') ? '\r' : ''; // might be the first half of \r\n
  const blocks = buf.slice(0, buf.length - tail.length).replace(/\r\n?/g, '\n').split('\n\n');
  const rest = blocks.pop() + tail;
  const events = [];
  for (const block of blocks) {
    let event = 'message';
    const data = [];
    for (const line of block.split('\n')) {
      if (!line || line[0] === ':') continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? '' : line.slice(line[i + 1] === ' ' ? i + 2 : i + 1);
      if (field === 'data') data.push(value);
      else if (field === 'event') event = value;
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

const blobToPart = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const [head, data] = String(r.result).split(',');
      resolve({ mime: head.slice(5, head.indexOf(';')) || 'image/jpeg', data });
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Never let a key leak through a server-echoed error message. */
const redact = (s, key) => (key && key.length > 3 ? String(s).split(key).join('***') : String(s));

// Errors sent inside a 200 stream: { error: { code?, type?, message } }. Some servers name the kind in
// `type` instead of a numeric `code`.
const STREAM_STATUS = { invalid_request_error: 400, authentication_error: 401, permission_error: 403, not_found_error: 404, request_too_large: 413, rate_limit_error: 429, overloaded_error: 529 };
// OpenAI stream events carry a string code instead of an HTTP status
const STREAM_CODE = { rate_limit_exceeded: 429, insufficient_quota: 429, invalid_api_key: 401, context_length_exceeded: 400, model_not_found: 404 };
const streamError = (j, cfg) => httpError(Number(j.error?.code) || STREAM_CODE[j.error?.code] || STREAM_STATUS[j.error?.type] || 500, j, '', cfg);

/** Read an SSE body, calling onDelta(textSoFar) after each network chunk that added text. */
async function readSSE(res, format, cfg, onDelta, alive, peek) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let out = '';
  for (let done = false; !done;) {
    const r = await reader.read();
    done = r.done;
    alive();
    const parsed = parseSSE(buf + (done ? `${dec.decode()}\n\n` : dec.decode(r.value, { stream: true })));
    buf = parsed.rest;
    const before = out;
    for (const { data } of parsed.events) {
      let j;
      try { j = JSON.parse(data); } catch { continue; } // "[DONE]" and other non-JSON lines
      if (j?.error) throw streamError(j, cfg);
      // OpenAI Responses: a top-level `error` event, or `response.failed` carrying response.error
      if (j?.type === 'error' || j?.type === 'response.failed')
        throw streamError({ error: { message: j.message || j.response?.error?.message, code: j.code || j.response?.error?.code } }, cfg);
      peek?.(j);
      out += DELTA[format](j) || '';
    }
    if (out.length > MAX_REPLY)
      throw new LLMError('답장이 끝없이 길어져서 멈췄어요. 모델이 같은 말을 반복하는 것 같아요. 다시 시도하거나 다른 모델을 써 보세요.', 'too_long');
    if (out !== before) onDelta(out);
  }
  return out;
}

function httpError(status, json, raw, cfg) {
  const err = httpErrorBase(status, json, raw, cfg);
  err.apiCode = typeof json?.error?.code === 'string' ? json.error.code : ''; // the server's own error code, e.g. previous_response_not_found
  return err;
}

function httpErrorBase(status, json, raw, cfg) {
  let detail = json?.error?.message || (typeof json?.error === 'string' ? json.error : '') || json?.message || raw || '';
  detail = redact(detail, cfg.apiKey).replace(/\s+/g, ' ').trim().slice(0, 200);
  const tail = detail ? `\n(서버 메시지: ${detail})` : '';
  // Gemini answers a bad key with 400 + "API key not valid"
  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(detail)))
    return new LLMError(`API 키가 통과되지 않았어요. 키를 다시 확인하고, 결제/권한이 켜져 있는지 봐 주세요.${tail}`, 'auth');
  if (json?.error?.code === 'context_length_exceeded') // OpenAI names it (HTTP 400 or a stream event); other platforms' wording is unverified
    return new LLMError(`보낸 내용이 모델이 한 번에 읽을 수 있는 양을 넘었어요. 이미지 수를 줄이거나 '새 대화로 시작'을 눌러 주세요.${tail}`, 'context');
  if (status === 404)
    return new LLMError(`모델이나 주소를 찾지 못했어요. 모델명 "${cfg.model}"과 Base URL을 확인해 주세요.${tail}`, 'not_found');
  if (status === 429)
    return new LLMError(`요청 한도에 걸렸어요. 잠시 쉬었다가 다시 시도하거나, 플랫폼의 사용량 한도·결제를 확인해 주세요.${tail}`, 'rate_limit');
  if (status === 413)
    return new LLMError(`보낸 이미지가 너무 커요. 이미지 수를 줄여서 다시 시도해 주세요.${tail}`, 'too_large');
  if (status >= 500)
    return new LLMError(`AI 서버가 잠깐 아픈가 봐요. (HTTP ${status}) 조금 뒤에 다시 시도해 주세요.${tail}`, 'server');
  return new LLMError(`요청이 거절됐어요 (HTTP ${status}). 모델이 이미지를 지원하는지, 설정이 맞는지 확인해 주세요.${tail}`, 'bad_request');
}

/**
 * POST `req` with a timeout, run `read(res, alive)` on the response and map every failure to an LLMError.
 * `alive()` re-arms the timeout (streams call it on every chunk, so only silence times out).
 * errCfg is what error messages talk about (key to redact, model name to blame).
 */
async function send(errCfg, req, timeoutMs, read) {
  const ctrl = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), timeoutMs); };
  alive();
  try {
    const res = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: ctrl.signal,
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      cache: 'no-store',
    });
    return await read(res, alive);
  } catch (e) {
    if (e instanceof LLMError) throw e;
    if (e?.name === 'AbortError')
      throw new LLMError(`${Math.round(timeoutMs / 1000)}초 동안 답이 없어서 요청을 멈췄어요. 이미지 수를 줄이거나 잠시 뒤 다시 시도해 주세요.`, 'timeout');
    throw new LLMError(
      '서버에 연결하지 못했어요. 인터넷 연결과 Base URL을 확인해 주세요.',
      'network',
    );
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // stop a stream we bailed out of; no-op once the body is read
  }
}

/** Whole body as JSON; an HTTP error becomes the friendly LLMError. */
async function readJson(res, errCfg) {
  const raw = await res.text();
  let json;
  try { json = JSON.parse(raw); } catch { /* non-JSON body */ }
  if (!res.ok) throw httpError(res.status, json, raw, errCfg);
  return json;
}

/** Platform known, model chosen, key present (in that order). `modelMsg` is the complaint for an empty model. */
function checkConn(cfg, prov, model, modelMsg) {
  if (!prov) throw new LLMError('알 수 없는 플랫폼이에요. 설정에서 연결을 다시 확인해 주세요.', 'config');
  if (!model) throw new LLMError(modelMsg, 'config');
  if (!cfg.apiKey) throw new LLMError('API 키가 비어 있어요. 설정에서 키를 넣어 주세요.', 'auth');
}

const baseOf = (cfg, prov) => (cfg.baseUrl || prov.base).trim().replace(/\/+$/, '');

/** Where each platform keeps a project's chat and for how long: [name, how long, where the user can delete it]. */
export const SESSION_KEEP = {
  gemini: ['Google', '유료 키는 55일, 무료 키는 1일', 'Google AI Studio의 로그 화면에서 지워요'],
  openai: ['OpenAI', '30일', 'OpenAI 대시보드의 로그에서 지워요'],
  xai: ['xAI', '30일', 'xAI는 API로만 지울 수 있어요'],
};

/** Days a platform keeps the chat, when it is the same for every key (Gemini differs: paid 55 days, free 1 day, unknown here). */
export const SESSION_DAYS = { openai: 30, xai: 30 };

/** ponytail: draft number. A continued chat re-bills every earlier turn (images too), so after this many turns the app starts a fresh one with the local history. */
export const SESSION_TURNS = 15;

/** The server-side-chat API a connection uses, or null (others send every turn on their own). */
const sessionFormat = (cfg) => (cfg?.provider === 'openai' || cfg?.provider === 'xai' ? 'responses' : providerOf(cfg?.provider)?.format === 'gemini' ? 'interactions' : null);

/** True when this connection keeps the coach chat on the platform's server (Gemini Interactions, OpenAI and xAI Responses). Always on for those. */
export const canSession = (cfg) => !!sessionFormat(cfg);

/**
 * session (optional, only used when canSession): { previousId, preamble, onId(id), onReset() }
 *   history (optional): text of earlier local records, sent with the first turn of a chat that replaces a lost one.
 *   previousId '' = first turn: `preamble` (the Procreate guide) goes in front of the text, once, and then lives in the
 *   server's history. A continuing chat the server no longer knows (expired, deleted) restarts once with the preamble.
 *   onId(id) hears the new interaction id only after a fully completed call. onReset(err) after the restart worked
 *   (so the old chat was the problem); err is why the old chat failed (code 'context' = it grew too long).
 */
export async function callLLM(cfg, { system = '', text = '', images = [] } = {}, { timeoutMs = TIMEOUT_MS, onDelta, session } = {}) {
  const prov = providerOf(cfg?.provider);
  checkConn(cfg, prov, cfg?.model, '모델명이 비어 있어요. 설정에서 모델을 골라 주세요.');

  const imgs = await Promise.all(images.map(blobToPart));
  const stream = typeof onDelta === 'function';
  const format = (session && sessionFormat(cfg)) || prov.format;
  const chat = format === 'interactions' || format === 'responses'; // server-side state

  const run = async (previousId) => {
    let newId = '';
    let completed = false; // a stream that ends without interaction.completed was cut off
    const gotId = (id) => { if (typeof id === 'string' && /^\S{1,300}$/.test(id)) newId = id; };
    const body = previousId || !chat ? text : [session.preamble, session.history, text].filter(Boolean).join('\n\n'); // a fresh chat opens with the guide (+ the local history)
    const req = BUILD[format]({ base: baseOf(cfg, prov), cfg, system, text: body, imgs, stream, previousId });
    const out = await send(cfg, req, timeoutMs, async (res, alive) => {
      if (stream && res.ok && !/json/i.test(res.headers.get('content-type') || ''))
        return readSSE(res, format, cfg, onDelta, alive, (j) => {
          gotId(j?.interaction?.id || j?.response?.id);
          if (j?.event_type === 'interaction.completed' || j?.type === 'response.completed') completed = true;
        });
      // not streaming, an HTTP error, or a server that ignored stream:true
      const j = await readJson(res, cfg);
      gotId(j?.id);
      completed = !j?.status || j.status === 'completed';
      if (chat && !completed)
        throw new LLMError('AI가 답장을 끝까지 쓰지 못했어요. 다시 시도해 주세요.', 'incomplete');
      return PARSE[format](j);
    });
    if (chat && stream && !completed && String(out || '').trim())
      throw new LLMError('답장이 중간에 끊겼어요. 다시 시도해 주세요.', 'incomplete');
    const reply = String(out || '').trim();
    if (reply.length > MAX_REPLY)
      throw new LLMError('답장이 끝없이 길어져서 멈췄어요. 모델이 같은 말을 반복하는 것 같아요. 다시 시도하거나 다른 모델을 써 보세요.', 'too_long');
    if (!reply) throw new LLMError('AI가 빈 답장을 보냈어요. 안전 필터에 걸렸거나 모델이 이 요청을 못 다루는 것 같아요.', 'empty');
    return { reply, newId };
  };

  let r;
  const previousId = chat ? session.previousId || '' : '';
  try {
    r = await run(previousId);
  } catch (e) {
    // OpenAI answers an unknown id with 400 previous_response_not_found. Google answers an unknown id with 400 "Request contains an invalid argument." and a deleted/expired one with
    // 404 "Requested entity was not found." (checked live 2026-12-16): neither names the interaction, so any 404/400
    // on a continued chat gets one fresh start. If that fails too, its error is what the user sees (the cause was
    // not the old id) and the saved chat stays. Key problems (401/403), limits and outages are never retried.
    // OpenAI names the cause (checked live: a deleted id gives previous_response_not_found, an id it never stored gives
    // previous_response_not_persisted); context_length_exceeded means the chat grew too long, so it restarts with the short local
    // history too (if this turn alone is too long, the restart fails the same way and its message shows). A bad image must not drop the chat.
    // xAI answers an unknown or deleted id with 404 {code:'not-found'} (checked live); a wrong model name is a 404 too, so that restart fails the same way and its error shows.
    const lost = format === 'responses' ? e.code === 'context' || (cfg.provider === 'xai' ? e.code === 'not_found' : ['previous_response_not_found', 'previous_response_not_persisted'].includes(e.apiCode))
      : ['not_found', 'bad_request', 'context'].includes(e.code);
    if (!previousId || !lost) throw e;
    r = await run('');
    session.onReset?.(e);
  }
  if (chat && r.newId) session.onId?.(r.newId);
  return r.reply;
}

// ---------- image generation ----------
// Checked against each platform's docs on 2026-12-15 (re-check parameters when adding a platform):
//   OpenAI  POST {base}/images/generations {model,prompt,n,size} → data[0].b64_json (GPT image models take no response_format)
//   xAI     same path and shape + response_format:"b64_json" (a URL would mean a second request to another host)
//   Gemini  POST {base}/models/{model}:generateContent with generationConfig.responseModalities → parts[].inlineData.data
const IMAGE_BUILD = {
  openai: ({ base, cfg, prompt }) => ({
    url: `${base}/images/generations`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    // ponytail: fixed 1024x1024, one image. Add size/quality options if practice sheets need other shapes.
    body: { model: cfg.imageModel, prompt, n: 1, size: '1024x1024', ...(cfg.provider === 'xai' ? { response_format: 'b64_json' } : {}) },
  }),
  gemini: ({ base, cfg, prompt }) => ({
    url: `${base}/models/${encodeURIComponent(cfg.imageModel.replace(/^models\//, ''))}:generateContent`,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
    body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } },
  }),
};

/** base64 of the generated image in a response, or ''. */
export function parseImage(format, json) {
  if (format === 'gemini') {
    for (const p of json?.candidates?.[0]?.content?.parts || []) {
      const d = (p?.inlineData || p?.inline_data)?.data;
      if (d) return d;
    }
    return '';
  }
  return json?.data?.[0]?.b64_json || '';
}

/** MIME type from the first bytes (never from what the server says). Only PNG, JPEG and WebP; no SVG, no GIF. */
export function sniffImage(b) {
  const at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  return null;
}

const MAX_IMAGE_B64 = 30_000_000; // chars (~22 MB of image)
const MAX_SIDE_PX = 8192, MAX_PIXELS = 40_000_000; // a tiny file can still claim a giant canvas and kill the tab while decoding

/** { w, h } from the header of a PNG, JPEG or WebP (VP8X / VP8 / VP8L); null when unknown or truncated. */
export function imageSize(b) {
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le = (i, n) => { let v = 0; for (let k = n - 1; k >= 0; k--) v = v * 256 + b[i + k]; return v; };
  let size = null;
  if (b[0] === 0x89 && b.length >= 24) size = { w: u32(16), h: u32(20) };
  else if (b[0] === 0xff) {
    // walk the JPEG segments to the first SOF (0xC0..0xCF except DHT C4, JPG C8, DAC CC)
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { size = { w: (b[i + 7] << 8) | b[i + 8], h: (b[i + 5] << 8) | b[i + 6] }; break; }
      i += m === 0xff ? 1 : 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
  } else if (b.length >= 21) { // out-of-range reads give NaN, which the final check rejects
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === 'VP8X') size = { w: 1 + le(24, 3), h: 1 + le(27, 3) };
    else if (kind === 'VP8 ') size = { w: le(26, 2) & 0x3fff, h: le(28, 2) & 0x3fff };
    else if (kind === 'VP8L') { const v = le(21, 4); size = { w: 1 + (v & 0x3fff), h: 1 + ((v >>> 14) & 0x3fff) }; }
  }
  return size && size.w > 0 && size.h > 0 ? size : null;
}

/** One picture from the connection's image model. Resolves with a Blob that is verified to be PNG/JPEG/WebP. */
export async function generateImage(cfg, { prompt = '' } = {}, { timeoutMs = TIMEOUT_MS } = {}) {
  const prov = providerOf(cfg?.provider);
  checkConn(cfg, prov, cfg?.imageModel, '이미지 생성 모델이 비어 있어요. 설정에서 이미지 생성 모델을 골라 주세요.');

  const req = IMAGE_BUILD[prov.format]({ base: baseOf(cfg, prov), cfg, prompt });
  const errCfg = { ...cfg, model: cfg.imageModel }; // 404 etc. should blame the image model
  const b64 = await send(errCfg, req, timeoutMs, async (res) => {
    // a server that announces a giant body is not read at all (readJson buffers the whole text)
    if (res.ok && Number(res.headers.get('content-length')) > MAX_IMAGE_B64 * 1.5)
      throw new LLMError('받은 이미지가 너무 커서 버렸어요. 다시 시도해 주세요.', 'bad_image');
    return parseImage(prov.format, await readJson(res, errCfg));
  });
  if (!b64) throw new LLMError('이미지를 받지 못했어요. 안전 필터에 걸렸거나 이 모델이 그림을 못 만든 것 같아요. 설명을 바꿔 다시 시도해 주세요.', 'empty');
  const bytes = b64.length > MAX_IMAGE_B64 ? null : (() => { try { return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { return null; } })();
  const type = bytes && sniffImage(bytes);
  const dim = type && imageSize(bytes);
  if (!dim || dim.w > MAX_SIDE_PX || dim.h > MAX_SIDE_PX || dim.w * dim.h > MAX_PIXELS)
    throw new LLMError('받은 파일이 올바른 이미지(PNG/JPEG/WebP)가 아니거나 너무 커서 버렸어요. 다시 시도해 주세요.', 'bad_image');
  return new Blob([bytes], { type });
}

/** Short round trip for the "연결 테스트" button. */
export async function testConnection(cfg) {
  const t0 = performance.now();
  const reply = await callLLM(cfg, { system: '너는 연결 테스트 봇이야. 한 단어로만 답해.', text: '"안녕"이라고만 답해 줘.' }, { timeoutMs: 30_000 });
  return { ms: Math.round(performance.now() - t0), reply: reply.slice(0, 40) };
}
