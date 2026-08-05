'use strict';

const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const BRAND = path.join(ROOT, 'docs', 'media', 'brand');

function resolveChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !fs.existsSync(root)) return undefined;
  return fs.readdirSync(root)
    .filter((entry) => entry.startsWith('chromium-'))
    .map((entry) => path.join(root, entry, 'chrome-linux', 'chrome'))
    .find((file) => fs.existsSync(file));
}

async function main() {
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({
    executablePath: resolveChromium(),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'],
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.goto(`file://${path.join(BRAND, 'social-preview.svg')}`);
  await page.waitForTimeout(300);

  const file = path.join(BRAND, 'social-preview.png');
  await page.screenshot({ path: file });
  const { size } = fs.statSync(file);
  process.stdout.write(`  ✓ social-preview.png (${Math.round(size / 1024)} kB, 1280x640)\n`);

  await browser.close();
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});
