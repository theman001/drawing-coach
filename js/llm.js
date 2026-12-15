// One adapter for every platform: callLLM(cfg, { system, text, images }).
// cfg = { provider, model, apiKey, baseUrl }. images = Blob[] (JPEG from images.js).
// Model IDs checked against each platform's official model docs on 2026-12-15.

export const PROVIDERS = {
  openai: {
    label: 'OpenAI (GPT)', format: 'openai', base: 'https://api.openai.com/v1', needsKey: true, vision: true,
    models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.6-luna'],
  },
  anthropic: {
    label: 'Anthropic (Claude)', format: 'anthropic', base: 'https://api.anthropic.com', needsKey: true, vision: true,
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
  },
  gemini: {
    label: 'Google (Gemini)', format: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', needsKey: true, vision: true,
    models: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash'],
  },
  deepseek: {
    // vision: only the listed models take images; others get a warning before an image request
    label: 'DeepSeek', format: 'openai', base: 'https://api.deepseek.com', needsKey: true, vision: ['deepseek-flash'],
    models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  local: {
    label: '로컬 LLM (Ollama 등)', format: 'openai', base: 'http://localhost:11434/v1', needsKey: false, vision: true,
    models: ['gemma3', 'qwen2.5vl', 'llama3.2-vision'],
  },
};

export const TIMEOUT_MS = 180_000;

export class LLMError extends Error {
  constructor(message, code) { super(message); this.name = 'LLMError'; this.code = code; }
}

export function supportsVision(cfg) {
  const v = PROVIDERS[cfg.provider]?.vision;
  return Array.isArray(v) ? v.includes(cfg.model) : v !== false;
}

const BUILD = {
  openai: ({ base, cfg, system, text, imgs }) => ({
    url: `${base}/chat/completions`,
    headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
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
    },
  }),
  anthropic: ({ base, cfg, system, text, imgs }) => ({
    url: `${base}/v1/messages`,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: {
      model: cfg.model,
      max_tokens: 4096,
      ...(system ? { system } : {}),
      messages: [{
        role: 'user',
        content: imgs.length
          ? [...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } })), { type: 'text', text }]
          : text,
      }],
    },
  }),
  gemini: ({ base, cfg, system, text, imgs }) => ({
    url: `${base}/models/${encodeURIComponent(cfg.model.replace(/^models\//, ''))}:generateContent`,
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
  anthropic: (j) => (j?.content || []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n'),
  gemini: (j) => (j?.candidates?.[0]?.content?.parts || []).filter((p) => !p?.thought).map((p) => p?.text || '').join(''),
};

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

export async function callLLM(cfg, { system = '', text = '', images = [] } = {}, { timeoutMs = TIMEOUT_MS } = {}) {
  const prov = PROVIDERS[cfg?.provider];
  if (!prov) throw new LLMError('알 수 없는 플랫폼이에요. 설정에서 연결을 다시 확인해 주세요.', 'config');
  if (!cfg.model) throw new LLMError('모델명이 비어 있어요. 설정에서 모델을 골라 주세요.', 'config');
  if (prov.needsKey && !cfg.apiKey) throw new LLMError('API 키가 비어 있어요. 설정에서 키를 넣어 주세요 🔑', 'auth');

  const imgs = await Promise.all(images.map(blobToPart));
  const base = (cfg.baseUrl || prov.base).trim().replace(/\/+$/, '');
  const req = BUILD[prov.format]({ base, cfg, system, text, imgs });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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
    const raw = await res.text();
    let json;
    try { json = JSON.parse(raw); } catch { /* non-JSON body */ }
    if (!res.ok) throw httpError(res.status, json, raw, cfg);
    const out = String(PARSE[prov.format](json) || '').trim();
    if (!out) throw new LLMError('AI가 빈 답장을 보냈어요 🤔 안전 필터에 걸렸거나 모델이 이 요청을 못 다루는 것 같아요.', 'empty');
    return out;
  } catch (e) {
    if (e instanceof LLMError) throw e;
    if (e?.name === 'AbortError')
      throw new LLMError(`${Math.round(timeoutMs / 1000)}초 동안 답이 없어서 요청을 멈췄어요 ⌛ 이미지 수를 줄이거나 잠시 뒤 다시 시도해 주세요.`, 'timeout');
    throw new LLMError(
      '서버에 연결하지 못했어요 📡 인터넷 연결과 Base URL을 확인해 주세요. 로컬 LLM이라면 서버가 켜져 있는지, CORS 허용(예: OLLAMA_ORIGINS)이 돼 있는지도 봐 주세요.',
      'network',
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Short round trip for the "연결 테스트" button. */
export async function testConnection(cfg) {
  const t0 = performance.now();
  const reply = await callLLM(cfg, { system: '너는 연결 테스트 봇이야. 한 단어로만 답해.', text: '"안녕"이라고만 답해 줘.' }, { timeoutMs: 30_000 });
  return { ms: Math.round(performance.now() - t0), reply: reply.slice(0, 40) };
}
