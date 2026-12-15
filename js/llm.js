// One adapter for every platform: callLLM(cfg, { system, text, images }, { onDelta }).
// cfg = { provider, model, imageModel, apiKey, baseUrl }. images = Blob[] (JPEG from images.js).
// onDelta(textSoFar) turns on streaming (SSE). Formats checked against the official docs on 2026-12-15:
//   OpenAI-compatible  body stream:true → data: chat.completion.chunk (choices[0].delta.content) … data: [DONE]
//   Gemini             :streamGenerateContent?alt=sse → each data: is a GenerateContentResponse chunk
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
  // ponytail: xAI through its OpenAI-compatible /chat/completions, which its docs now call legacy
  // ("new integrations should use Responses"); add a /v1/responses format if xAI drops it.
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

const PARSE = {
  openai: (j) => {
    const c = j?.choices?.[0]?.message?.content;
    return Array.isArray(c) ? c.map((p) => p?.text || '').join('') : c;
  },
  gemini: (j) => (j?.candidates?.[0]?.content?.parts || []).filter((p) => !p?.thought).map((p) => p?.text || '').join(''),
};

/** Text piece carried by one parsed SSE `data:` JSON. */
const DELTA = {
  openai: (j) => j?.choices?.[0]?.delta?.content,
  gemini: PARSE.gemini, // every chunk is a whole GenerateContentResponse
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
const streamError = (j, cfg) => httpError(Number(j.error?.code) || STREAM_STATUS[j.error?.type] || 500, j, '', cfg);

/** Read an SSE body, calling onDelta(textSoFar) after each network chunk that added text. */
async function readSSE(res, format, cfg, onDelta, alive) {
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
      out += DELTA[format](j) || '';
    }
    if (out.length > MAX_REPLY)
      throw new LLMError('답장이 끝없이 길어져서 멈췄어요 📜 모델이 같은 말을 반복하는 것 같아요. 다시 시도하거나 다른 모델을 써 보세요.', 'too_long');
    if (out !== before) onDelta(out);
  }
  return out;
}

function httpError(status, json, raw, cfg) {
  let detail = json?.error?.message || (typeof json?.error === 'string' ? json.error : '') || json?.message || raw || '';
  detail = redact(detail, cfg.apiKey).replace(/\s+/g, ' ').trim().slice(0, 200);
  const tail = detail ? `\n(서버 메시지: ${detail})` : '';
  // Gemini answers a bad key with 400 + "API key not valid"
  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(detail)))
    return new LLMError(`API 키가 통과되지 않았어요 🔑 키를 다시 확인하고, 결제/권한이 켜져 있는지 봐 주세요.${tail}`, 'auth');
  if (status === 404)
    return new LLMError(`모델이나 주소를 찾지 못했어요 🔍 모델명 "${cfg.model}"과 Base URL을 확인해 주세요.${tail}`, 'not_found');
  if (status === 429)
    return new LLMError(`요청 한도에 걸렸어요 ⏳ 잠시 쉬었다가 다시 시도하거나, 플랫폼의 사용량 한도·결제를 확인해 주세요.${tail}`, 'rate_limit');
  if (status === 413)
    return new LLMError(`보낸 이미지가 너무 커요 🐘 이미지 수를 줄여서 다시 시도해 주세요.${tail}`, 'too_large');
  if (status >= 500)
    return new LLMError(`AI 서버가 잠깐 아픈가 봐요 🤒 (HTTP ${status}) 조금 뒤에 다시 시도해 주세요.${tail}`, 'server');
  return new LLMError(`요청이 거절됐어요 (HTTP ${status}). 모델이 이미지를 지원하는지, 설정이 맞는지 확인해 주세요.${tail}`, 'bad_request');
}

export async function callLLM(cfg, { system = '', text = '', images = [] } = {}, { timeoutMs = TIMEOUT_MS, onDelta } = {}) {
  const prov = providerOf(cfg?.provider);
  if (!prov) throw new LLMError('알 수 없는 플랫폼이에요. 설정에서 연결을 다시 확인해 주세요.', 'config');
  if (!cfg.model) throw new LLMError('모델명이 비어 있어요. 설정에서 모델을 골라 주세요.', 'config');
  if (!cfg.apiKey) throw new LLMError('API 키가 비어 있어요. 설정에서 키를 넣어 주세요 🔑', 'auth');

  const imgs = await Promise.all(images.map(blobToPart));
  const base = (cfg.baseUrl || prov.base).trim().replace(/\/+$/, '');
  const stream = typeof onDelta === 'function';
  const req = BUILD[prov.format]({ base, cfg, system, text, imgs, stream });
  const ctrl = new AbortController();
  let timer;
  // Plain requests get timeoutMs in total. Streams re-arm on every chunk, so only silence times out.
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
    let out;
    if (stream && res.ok && !/json/i.test(res.headers.get('content-type') || '')) {
      out = await readSSE(res, prov.format, cfg, onDelta, alive);
    } else { // not streaming, an HTTP error, or a server that ignored stream:true
      const raw = await res.text();
      let json;
      try { json = JSON.parse(raw); } catch { /* non-JSON body */ }
      if (!res.ok) throw httpError(res.status, json, raw, cfg);
      out = PARSE[prov.format](json);
    }
    out = String(out || '').trim();
    if (!out) throw new LLMError('AI가 빈 답장을 보냈어요 🤔 안전 필터에 걸렸거나 모델이 이 요청을 못 다루는 것 같아요.', 'empty');
    return out;
  } catch (e) {
    if (e instanceof LLMError) throw e;
    if (e?.name === 'AbortError')
      throw new LLMError(`${Math.round(timeoutMs / 1000)}초 동안 답이 없어서 요청을 멈췄어요 ⌛ 이미지 수를 줄이거나 잠시 뒤 다시 시도해 주세요.`, 'timeout');
    throw new LLMError(
      '서버에 연결하지 못했어요 📡 인터넷 연결과 Base URL을 확인해 주세요.',
      'network',
    );
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // stop a stream we bailed out of; no-op once the body is read
  }
}

/** Short round trip for the "연결 테스트" button. */
export async function testConnection(cfg) {
  const t0 = performance.now();
  const reply = await callLLM(cfg, { system: '너는 연결 테스트 봇이야. 한 단어로만 답해.', text: '"안녕"이라고만 답해 줘.' }, { timeoutMs: 30_000 });
  return { ms: Math.round(performance.now() - t0), reply: reply.slice(0, 40) };
}
