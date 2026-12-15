import { defineConfig, devices } from '@playwright/test';

// Override to run several checkouts in parallel without sharing servers.
const APP_PORT = Number(process.env.APP_PORT) || 4173;
const LLM_PORT = Number(process.env.FAKE_LLM_PORT) || 4174;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    // sw.js would control the page after the first load, and in WebKit page.route then never sees the
    // page's requests (even ones the SW passes through), so every LLM mock breaks. Specs mock with
    // page.route, so SWs are off by default; tests/e2e/pwa.spec.mjs turns them back on.
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // Main target is iPad Safari: WebKit engine, iPad viewport, touch, meta viewport honored.
    { name: 'webkit-ipad', use: { ...devices['iPad Pro 11'] } },
  ],
  webServer: [
    { command: `node scripts/serve.mjs ${APP_PORT}`, url: `http://127.0.0.1:${APP_PORT}/index.html`, reuseExistingServer: !process.env.CI },
    { command: `node tests/fake-llm.mjs ${LLM_PORT}`, url: `http://127.0.0.1:${LLM_PORT}/__last`, reuseExistingServer: !process.env.CI },
  ],
});
