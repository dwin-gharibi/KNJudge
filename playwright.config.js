const fs = require('node:fs');
const path = require('node:path');
const { defineConfig, devices } = require('@playwright/test');

function resolveChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;

  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !fs.existsSync(root)) return undefined;

  const candidates = fs.readdirSync(root)
    .filter((entry) => entry.startsWith('chromium-'))
    .map((entry) => path.join(root, entry, 'chrome-linux', 'chrome'))
    .filter((candidate) => fs.existsSync(candidate));

  return candidates[0];
}

module.exports = defineConfig({
  testDir: './server/tests/e2e',
  testMatch: '**/*.spec.js',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: Math.max(1, fs.readdirSync(path.join(__dirname, 'server', 'tests', 'e2e'))
    .filter((entry) => entry.endsWith('.spec.js')).length),
  retries: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],

  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:4000',
  },

  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          executablePath: resolveChromium(),
          args: ['--no-sandbox', '--disable-dev-shm-usage'],
        },
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
