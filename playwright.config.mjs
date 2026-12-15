import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'node scripts/serve.mjs 4173', url: 'http://127.0.0.1:4173/index.html', reuseExistingServer: !process.env.CI },
    { command: 'node tests/fake-llm.mjs 4174', url: 'http://127.0.0.1:4174/__last', reuseExistingServer: !process.env.CI },
  ],
});
