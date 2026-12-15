import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, expect } from '@playwright/test';
import { cannedReply } from '../fake-llm.mjs';

export { expect };

/**
 * Playwright's WebKit contexts are ephemeral — the same data store as Safari Private Browsing,
 * where IndexedDB refuses Blobs. Give WebKit a throwaway persistent profile (= a normal Safari tab).
 * The ephemeral `browser.newContext()` is still there for private-browsing tests.
 */
export const test = base.extend({
  context: async ({ context, browserName, playwright, headless, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL }, use) => {
    if (browserName !== 'webkit') return use(context);
    const dir = await mkdtemp(join(tmpdir(), 'drawing-coach-webkit-'));
    const ctx = await playwright.webkit.launchPersistentContext(dir, { headless, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL });
    await use(ctx);
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  },
});

export const KEY = 'sk-test-SECRET-1234567890';
const LLM_HOSTS = /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.deepseek\.com|localhost:11434/;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization', 'Access-Control-Allow-Methods': 'POST' };

/** Text of the user turn, whatever the wire format. */
export function promptOf(body) {
  const last = body?.messages?.at(-1)?.content ?? body?.contents?.at(-1)?.parts;
  return typeof last === 'string' ? last : (last || []).map((p) => p.text || '').join('');
}

/** System prompt, whatever the wire format. */
export function systemOf(body) {
  if (body?.system_instruction) return body.system_instruction.parts[0].text;
  if (typeof body?.system === 'string') return body.system;
  return body?.messages?.find((m) => m.role === 'system')?.content || '';
}

function shape(url, text) {
  if (url.includes(':generateContent')) return { candidates: [{ content: { role: 'model', parts: [{ text }] } }] };
  if (url.endsWith('/messages')) return { content: [{ type: 'text', text }] };
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

/**
 * Intercept every LLM endpoint in the page. `reply(body)` returns the answer text,
 * or { status, body } to answer with an HTTP error, or 'abort' to fail the network.
 * Returns the array of captured calls ({ url, headers, body }).
 */
export async function mockLLM(page, reply = (body) => cannedReply(promptOf(body))) {
  const calls = [];
  await page.route(LLM_HOSTS, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = req.postDataJSON();
    calls.push({ url: req.url(), headers: req.headers(), body });
    const out = await reply(body, req);
    if (out === 'abort') return route.abort('failed');
    if (out === 'hang') return; // never answer (timeout test)
    if (out && typeof out === 'object')
      return route.fulfill({ status: out.status, contentType: 'application/json', headers: CORS, body: JSON.stringify(out.body) });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(shape(req.url(), out)) });
  });
  return calls;
}

export async function addConnection(page, { provider = 'openai', name, model, apiKey = KEY, baseUrl } = {}) {
  await page.goto('/#/settings');
  const before = await page.locator('.conn').count();
  await page.selectOption('#conn-provider', provider);
  if (name) await page.fill('#conn-name', name);
  if (model) await page.fill('#conn-model', model);
  await page.fill('#conn-key', apiKey);
  if (baseUrl) await page.fill('#conn-base', baseUrl);
  await page.click('#conn-form button[type=submit]');
  await expect(page.locator('.conn')).toHaveCount(before + 1);
}

export async function createProject(page, name = '테스트 프로젝트', goal = '') {
  await page.goto('/#/projects');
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
