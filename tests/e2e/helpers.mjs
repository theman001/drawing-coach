import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, expect } from '@playwright/test';
import { cannedReply, sseEvents, TINY_PNG_B64 } from '../fake-llm.mjs';

export { expect };

/**
 * Playwright's WebKit contexts are ephemeral — the same data store as Safari Private Browsing,
 * where IndexedDB refuses Blobs. Give WebKit a throwaway persistent profile (= a normal Safari tab).
 * The ephemeral `browser.newContext()` is still there for private-browsing tests.
 */
export const test = base.extend({
  context: async ({ context, browserName, playwright, headless, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, serviceWorkers }, use) => {
    if (browserName !== 'webkit') return use(context);
    const dir = await mkdtemp(join(tmpdir(), 'drawing-coach-webkit-'));
    const ctx = await playwright.webkit.launchPersistentContext(dir, { headless, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, serviceWorkers });
    await use(ctx);
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  },
  // 단계 사이 이동은 해시만 바뀌어 goto가 앱이 새 화면을 그리기 전에 끝난다. 부하가 걸리면 다음 동작이
  // 옛 화면(예: 2단계의 업로드 칸)에 닿으니, 새 화면의 스테퍼가 그 단계를 가리킬 때까지 기다린다.
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, opts) => {
      const res = await goto(url, opts);
      if (/^\/#\/project\/[^/]+\/[1-6]$/.test(url)) await page.locator(`.stepper a[aria-current="step"][href="${url.slice(1)}"]`).waitFor();
      return res;
    };
    await use(page);
  },
});

export const KEY = 'sk-test-SECRET-1234567890';
const LLM_HOSTS = /api\.openai\.com|generativelanguage\.googleapis\.com|api\.x\.ai/;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization', 'Access-Control-Allow-Methods': 'POST' };

/** Text of the user turn, whatever the wire format. */
export function promptOf(body) {
  // Gemini Interactions: input is text or [parts]; OpenAI Responses: text or [{role, content:[parts]}]
  // (xAI also puts a {role:'system'} item first; it is not the user's turn)
  if (body?.input) return typeof body.input === 'string' ? body.input : body.input.filter((p) => p.role !== 'system').flatMap((p) => typeof p.content === 'string' ? [{ text: p.content }] : p.content ?? [p]).map((p) => p.text || '').join('');
  const last = body?.messages?.at(-1)?.content ?? body?.contents?.at(-1)?.parts;
  return typeof last === 'string' ? last : (last || []).map((p) => p.text || '').join('');
}

/** System prompt, whatever the wire format. */
export function systemOf(body) {
  if (typeof body?.system_instruction === 'string') return body.system_instruction; // Gemini Interactions
  if (typeof body?.instructions === 'string') return body.instructions; // OpenAI Responses
  const item = Array.isArray(body?.input) && body.input.find((p) => p.role === 'system'); // xAI Responses
  if (item) return item.content;
  if (body?.system_instruction) return body.system_instruction.parts[0].text;
  return body?.messages?.find((m) => m.role === 'system')?.content || '';
}

/** Image-generation request, whatever the platform (OpenAI/xAI path, or Gemini asking for the IMAGE modality). */
export const isImageReq = (url, body) => /\/images\/generations/.test(url) || !!body?.generationConfig?.responseModalities?.includes('IMAGE');

export const formatOf = (url) => (/\/interactions(\?|$)/.test(url) ? 'interactions' : /\/responses(\?|$)/.test(url) ? 'responses' : /:(stream)?generateContent/i.test(url) ? 'gemini' : 'openai');
export const isStream = (url, body) => body?.stream === true || url.includes(':streamGenerateContent');

function shape(url, text, id) {
  const format = formatOf(url);
  if (format === 'responses') return { id, object: 'response', status: 'completed', output: [{ type: 'reasoning', id: 'rs_1', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] };
  if (format === 'interactions') return { id, status: 'completed', steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text }] }] };
  if (format === 'gemini') return { candidates: [{ content: { role: 'model', parts: [{ text }] } }] };
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

/**
 * Intercept every LLM endpoint in the page. `reply(body)` returns the answer text,
 * or { status, body } to answer with an HTTP error, { sse } for a raw event-stream body,
 * 'abort' to fail the network, or 'hang' to never answer.
 * Streaming requests get the text as SSE (all at once: page.route can't trickle).
 * Image-generation requests go to `imageReply(body, req)` instead: a base64 string (default: a tiny PNG),
 * or { status, body } for an HTTP error, 'abort', 'hang'.
 * Returns the array of captured calls ({ url, headers, body }).
 */
export async function mockLLM(page, reply = (body) => cannedReply(promptOf(body)), imageReply = () => TINY_PNG_B64) {
  const calls = [];
  let seq = 0; // chat ids: v1_1, v1_2, … (Gemini) / resp_1, … (OpenAI)
  await page.route(LLM_HOSTS, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = req.postDataJSON();
    calls.push({ url: req.url(), headers: req.headers(), body });
    const id = `${formatOf(req.url()) === 'responses' ? 'resp' : 'v1'}_${++seq}`;
    const image = isImageReq(req.url(), body);
    let out = await (image ? imageReply : reply)(body, req);
    if (image && typeof out === 'string' && out !== 'abort' && out !== 'hang') {
      out = { status: 200, body: formatOf(req.url()) === 'gemini'
        ? { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: out } }] } }] }
        : { data: [{ b64_json: out }] } };
    }
    if (out === 'abort') return route.abort('failed');
    if (out === 'hang') return; // never answer (timeout test)
    if (out?.sse) return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: out.sse });
    if (out && typeof out === 'object')
      return route.fulfill({ status: out.status, contentType: 'application/json', headers: CORS, body: JSON.stringify(out.body) });
    if (isStream(req.url(), body))
      return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: sseEvents(formatOf(req.url()), out, 8, id).join('') });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(shape(req.url(), out, id)) });
  });
  return calls;
}

/** The platform picker is a segmented radio group: click the segment. */
export const pickProvider = (page, provider) => page.locator(`#conn-provider label:has(input[value="${provider}"])`).click();

export async function addConnection(page, { provider = 'openai', name, model, imageModel, apiKey = KEY, baseUrl } = {}) {
  await page.goto('/#/settings');
  const before = await page.locator('.conn').count();
  await pickProvider(page, provider);
  if (name) await page.fill('#conn-name', name);
  if (model) await page.selectOption('#conn-model', model);
  if (imageModel) await page.selectOption('#conn-image-model', imageModel);
  await page.fill('#conn-key', apiKey);
  if (baseUrl) await page.fill('#conn-base', baseUrl);
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toHaveCount(before + 1);
}

export async function createProject(page, name = '테스트 프로젝트', goal = '') {
  await page.goto('/#/projects');
  await page.getByRole('button', { name: '새 프로젝트' }).first().click(); // 모달이 열린다
  await page.fill('#new-project-name', name);
  if (goal) await page.fill('#new-project-goal', goal);
  await page.click('#new-project-form button[type=submit]');
  await expect(page).toHaveURL(/#\/project\/[\w-]+\/1$/);
  return page.url().match(/#\/project\/([\w-]+)\//)[1];
}

/** PNG file payloads drawn on a canvas in the page (optionally with transparency). */
export async function makeImages(page, count = 1, { w = 640, h = 480, transparent = false } = {}) {
  const urls = await page.evaluate(({ count, w, h, transparent }) => {
    const out = [];
    for (let i = 0; i < count; i++) {
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const x = c.getContext('2d');
      if (!transparent) { x.fillStyle = `hsl(${(i * 67) % 360} 70% 85%)`; x.fillRect(0, 0, w, h); }
      x.fillStyle = `hsl(${(i * 67 + 180) % 360} 60% 45%)`;
      x.beginPath(); x.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, Math.PI * 2); x.fill();
      out.push(c.toDataURL('image/png'));
    }
    return out;
  }, { count, w, h, transparent });
  return urls.map((u, i) => ({ name: `img-${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(u.split(',')[1], 'base64') }));
}

export async function uploadRefs(page, projectId, count = 2) {
  await page.goto(`/#/project/${projectId}/1`);
  await page.setInputFiles('.dropzone input[type=file]', await makeImages(page, count));
  await expect(page.locator('.thumb-wrap')).toHaveCount(count);
}

/** Row count of an IndexedDB store, read straight from the page. */
export const countRows = (page, store) =>
  page.evaluate((store) => new Promise((resolve, reject) => {
    const open = indexedDB.open('drawing-coach');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = open.result.transaction(store).objectStore(store).count();
      req.onsuccess = () => { resolve(req.result); open.result.close(); };
    };
  }), store);

/** 3단계 레슨: 이미지 모델이 있는 연결에서 AI 연습 그림 없이 레퍼런스로 연습하겠다고 펼친다 (옛 모작 흐름). */
export const useRefPractice = (page) => page.locator('summary', { hasText: '레퍼런스 그림으로 연습' }).click();

/** 3단계 레슨 목록에서 레슨을 고른다 (B1·B2는 앱이 그린 연습지만 쓰니, AI 연습 그림 테스트는 B3부터). */
export const openLesson = (page, id) => page.locator('.lesson-row', { hasText: id }).click();

/** 졸업 시험 응시 조건인 종합 레슨(B6·S6·A6)을 마친 걸로 저장한다 */
export const finishLessons = async (page, id, lessonIds = ['B6', 'S6', 'A6']) => {
  await page.evaluate(({ id, lessonIds }) => new Promise((ok, no) => {
  indexedDB.open('drawing-coach').onsuccess = (e) => {
    const t = e.target.result.transaction('projects', 'readwrite');
    const s = t.objectStore('projects');
    s.get(id).onsuccess = (g) => s.put({ ...g.target.result, lessons: { ...g.target.result.lessons, ...Object.fromEntries(lessonIds.map((l) => [l, { status: 'done', at: Date.now() }])) } });
    t.oncomplete = ok;
    t.onerror = no;
  };
}), { id, lessonIds });
  await page.reload(); // 화면이 쥐고 있는 프로젝트 객체가 낡았으면 다음 저장이 덮어쓰니 다시 읽는다
};
