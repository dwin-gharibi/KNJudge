'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const OUTPUT = path.join(ROOT, 'docs', 'media');
const VIDEO_DIR = path.join(ROOT, '.cache', 'demo-video');

const WITH_GIF = !process.argv.includes('--no-gif');
const GIF_ONLY = process.argv.includes('--gif-only');
const VIEWPORT = { width: 1440, height: 900 };

function resolveChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !fs.existsSync(root)) return undefined;
  const candidate = fs.readdirSync(root)
    .filter((entry) => entry.startsWith('chromium-'))
    .map((entry) => path.join(root, entry, 'chrome-linux', 'chrome'))
    .find((file) => fs.existsSync(file));
  return candidate;
}

function resolveFfmpeg() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (root && fs.existsSync(root)) {
    const bundled = fs.readdirSync(root)
      .filter((entry) => entry.startsWith('ffmpeg'))
      .map((entry) => path.join(root, entry, 'ffmpeg-linux'))
      .find((file) => fs.existsSync(file));
    if (bundled) return bundled;
  }
  const which = spawnSync('which', ['ffmpeg'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}

async function boot() {
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.RATE_LIMIT_ENABLED = 'false';
  process.env.BCRYPT_ROUNDS = '4';
  process.env.AUTH_COOKIE_SECURE = 'false';
  process.env.JWT_ACCESS_SECRET = 'demo-access-secret-long-enough-for-the-config-check';
  process.env.JWT_REFRESH_SECRET = 'demo-refresh-secret-long-enough-for-the-config-chk';
  process.env.JUDGE_WORKER_TOKEN = 'demo-worker-token-0123456789abcdef0123456789';

  let memoryServer = null;
  let uri = process.env.MONGODB_URI_TEST || '';

  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create({
      binary: { version: process.env.MONGOMS_VERSION || '7.0.14' },
      instance: { dbName: 'knjudge-demo' },
    });
    uri = memoryServer.getUri();
  }

  process.env.MONGODB_URI = uri;

  process.stdout.write('  provisioning…\n');
  await runProvision(uri);

  const db = require(path.join(ROOT, 'server', 'src', 'config', 'db'));
  await db.connect(uri);

  const User = require(path.join(ROOT, 'server', 'src', 'models', 'User'));
  for (const account of Object.values(ACCOUNTS)) {
    const user = await User.findOne({ email: account.email });
    if (!user) throw new Error(`provisioning did not create ${account.email}`);
    await user.setPassword(account.password);
    await user.save();
  }

  const createApp = require(path.join(ROOT, 'server', 'src', 'app'));
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const worker = spawn(process.execPath, [path.join(ROOT, 'server', 'worker', 'index.js')], {
    env: {
      ...process.env,
      JUDGE_API_URL: baseUrl,
      JUDGE_WORKER_ID: 'demo-worker-1',
      JUDGE_WORKER_JUDGES: 'jest,cypress,command',
      JUDGE_WORKER_CONCURRENCY: '2',
      JUDGE_POLL_INTERVAL_MS: '2000',
      LOG_LEVEL: 'silent',
      MONGODB_URI: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  worker.stdout.resume();
  worker.stderr.resume();

  return {
    baseUrl,
    async stop() {
      worker.kill('SIGTERM');
      await new Promise((resolve) => server.close(resolve));
      await db.disconnect().catch(() => {});
      if (memoryServer) await memoryServer.stop();
    },
  };
}

function runProvision(uri) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(ROOT, 'server', 'scripts', 'provision.js'), '--reset', '--scale=demo', '--quiet',
    ], {
      env: { ...process.env, MONGODB_URI: uri, LOG_LEVEL: 'silent' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(`provisioning exited with ${code}:\n${output.slice(-2000)}`));
    });
  });
}

const CAPTURE_PASSWORD = `Capture-${crypto.randomBytes(9).toString('base64url')}1`;

const ACCOUNTS = {
  student: { email: 'dwin.gharibi@student.knjudge.local', password: CAPTURE_PASSWORD },
  instructor: { email: 'instructor@knjudge.local', password: CAPTURE_PASSWORD },
  admin: { email: 'admin@knjudge.local', password: CAPTURE_PASSWORD },
};

const SOLUTION = {
  html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Counter</title>
</head>
<body>
  <span id="count">0</span>
  <button id="increment">Increment</button>
</body>
</html>`,
  css: `#count {
  font-size: 3rem;
  font-weight: 700;
  color: #5b6cff;
}
#increment {
  padding: 10px 22px;
  border-radius: 10px;
  border: 0;
  background: #5b6cff;
  color: #fff;
  font-size: 1rem;
  cursor: pointer;
}`,
  javascript: `const output = document.querySelector('#count');
const button = document.querySelector('#increment');
let value = 0;

button.addEventListener('click', () => {
  value += 1;
  output.textContent = String(value);
});`,
};

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  fs.rmSync(VIDEO_DIR, { recursive: true, force: true });

  process.stdout.write('KNJudge demo capture\n');
  const app = await boot();
  process.stdout.write(`  server ready at ${app.baseUrl}\n`);

  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({
    executablePath: resolveChromium(),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'],
  });

  const shots = [];

  async function openContext({ theme = 'dark', locale = 'en', video = false, motion = 'reduce', scale } = {}) {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: scale ?? (video ? 1 : 2),
      locale: locale === 'fa' ? 'fa-IR' : 'en-GB',
      colorScheme: theme,
      reducedMotion: motion,
      ...(video ? { recordVideo: { dir: VIDEO_DIR, size: VIEWPORT } } : {}),
    });
    await context.addInitScript(([themeValue, localeValue]) => {
      localStorage.setItem('knjudge.theme', themeValue);
      localStorage.setItem('knjudge.locale', localeValue);
      localStorage.setItem('knjudge.locale.explicit', '1');
    }, [theme, locale]);
    return context;
  }

  async function openFile(page, filename) {
    const inTree = page.locator(`.file-tree__row[data-path="${filename}"] .file-tree__open`);
    if (await inTree.count()) {
      await inTree.first().click();
    } else {
      await page.locator(`.editor-tab:has-text("${filename}")`).first().click();
    }
    await page.waitForTimeout(220);
  }

  async function signIn(page, account) {
    await page.goto(`${app.baseUrl}/#/login`);
    await page.waitForSelector('#email', { timeout: 20_000 });
    await page.fill('#email', account.email);
    await page.fill('#password', account.password);
    await page.click('button[type="submit"]');
    await page.waitForSelector('.sidebar', { state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(600);
  }

  async function clickInPreview(page, selector, times = 1) {
    try {
      const stage = page.frameLocator('iframe.preview__frame').frameLocator('#stage');
      await stage.locator(selector).waitFor({ state: 'visible', timeout: 5_000 });
      for (let index = 0; index < times; index += 1) {
        await stage.locator(selector).click();
        await page.waitForTimeout(120);
      }
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(200);
    } catch {
    }
  }

  async function captureHeroShot() {
    const context = await openContext({ theme: 'dark', locale: 'en', scale: 1 });
    const page = await context.newPage();
    try {
      await signIn(page, ACCOUNTS.student);
      await page.goto(`${app.baseUrl}/#/solve/click-counter`);
      await page.waitForSelector('.editor__input', { timeout: 20_000 });
      await page.locator('.editor__input').fill(SOLUTION.html);
      await openFile(page, 'styles.css');
      await page.locator('.editor__input').fill(SOLUTION.css);
      await openFile(page, 'app.js');
      await page.waitForTimeout(400);
      await page.locator('.editor__input').fill(SOLUTION.javascript);
      await page.click('button:has-text("Run tests")');
      await page.waitForSelector('.results__summary', { timeout: 40_000 });
      await page.waitForFunction(
        () => document.querySelectorAll('.result--pending').length === 0,
        null,
        { timeout: 40_000 },
      );
      await page.waitForTimeout(1000);
      await clickInPreview(page, '#increment', 2);
      await page.evaluate(() => {
        document.activeElement?.blur();
        for (const toast of document.querySelectorAll('.toast')) toast.remove();
      });
      const file = path.join(ROOT, 'client', 'assets', 'img', 'preview-workspace.png');
      await page.screenshot({ path: file });
      const { size } = fs.statSync(file);
      process.stdout.write(`  ✓ preview-workspace.png (${Math.round(size / 1024)} kB, 1x)\n`);
    } finally {
      await context.close();
    }
  }

  async function shot(page, name, { full = false } = {}) {
    const file = path.join(OUTPUT, `${name}.png`);

    await page.evaluate(() => {
      const active = document.activeElement;
      if (active && active.matches('h1[tabindex="-1"], [data-autofocus]')) active.blur();

      for (const node of document.querySelectorAll('.toast')) node.remove();
    });

    await page.waitForTimeout(500);
    await page.screenshot({ path: file, fullPage: full });
    const size = (fs.statSync(file).size / 1024).toFixed(0);
    shots.push(name);
    process.stdout.write(`  ✓ ${name}.png (${size} kB)\n`);
  }

  for (const theme of GIF_ONLY ? [] : ['dark', 'light']) {
    const context = await openContext({ theme });
    const page = await context.newPage();
    await page.goto(`${app.baseUrl}/#/login`);
    await page.waitForSelector('.auth__form', { timeout: 20_000 });
    await shot(page, `01-sign-in-${theme}`);
    await context.close();
  }

  if (!GIF_ONLY) {
    const context = await openContext({ theme: 'dark' });
    const page = await context.newPage();
    await signIn(page, ACCOUNTS.student);

    await shot(page, '02-dashboard');

    await page.goto(`${app.baseUrl}/#/exercises`);
    await page.waitForSelector('.exercise-card', { timeout: 20_000 });
    await shot(page, '03-exercises');

    await page.goto(`${app.baseUrl}/#/exercises/click-counter`);
    await page.waitForSelector('.prose', { timeout: 20_000 });
    await shot(page, '04-exercise-detail');

    await page.goto(`${app.baseUrl}/#/solve/click-counter`);
    await page.waitForSelector('.editor__input', { timeout: 20_000 });
    await page.locator('.editor__input').fill(SOLUTION.html);
    await openFile(page, 'styles.css');
    await page.locator('.editor__input').fill(SOLUTION.css);
    await openFile(page, 'app.js');
    await page.waitForTimeout(400);
    await page.locator('.editor__input').fill(SOLUTION.javascript);
    await page.waitForTimeout(1200);

    await page.click('button:has-text("Run tests")');
    await page.waitForSelector('.results__summary', { timeout: 40_000 });
    await page.waitForFunction(
      () => document.querySelectorAll('.result--pending').length === 0,
      null,
      { timeout: 40_000 },
    );
    await page.waitForTimeout(1200);

    await clickInPreview(page, '#increment', 2);
    await shot(page, '05-workspace');

    await openFile(page, 'app.js');
    await page.locator('.editor__input').fill(`${SOLUTION.javascript}

console.log('Counter ready');
console.log('initial state', { count: 0, ready: true });
console.warn('this is only a sample warning');`);
    await page.waitForTimeout(1500);
    await page.locator('.console__summary').click();
    await page.waitForTimeout(600);
    await shot(page, '23-console');
    await page.locator('.editor__input').fill(SOLUTION.javascript);
    await page.waitForTimeout(800);

    fs.mkdirSync(path.join(ROOT, 'client', 'assets', 'img'), { recursive: true });
    await captureHeroShot();

    await page.click('button:has-text("Submit")');
    await page.waitForSelector('.toast--success', { timeout: 40_000 });
    await page.waitForTimeout(2500);
    await shot(page, '06-results');

    await page.goto(`${app.baseUrl}/#/submissions`);
    await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
    await page.locator('.table tbody tr').first().click();
    await page.waitForSelector('.results__summary', { timeout: 20_000 });
    await shot(page, '07-submission-detail', { full: true });

    for (let index = 0; index < 8; index += 1) {
      await page.goto(`${app.baseUrl}/#/submissions`);
      await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
      const rows = page.locator('.table tbody tr');
      if (index >= await rows.count()) break;

      await rows.nth(index).click();
      await page.waitForSelector('.results__summary', { timeout: 20_000 });
      const panel = page.locator('.compare__verdicts');
      if (await panel.count() > 0) {
        await panel.first().waitFor({ timeout: 10_000 });
        await shot(page, '22-compare', { full: true });
        break;
      }
    }

    await page.goto(`${app.baseUrl}/#/progress`);
    await page.waitForSelector('svg.chart', { timeout: 20_000 });
    await shot(page, '08-progress');

    await page.goto(`${app.baseUrl}/#/leaderboard`);
    await page.waitForSelector('.leaderboard__rank', { timeout: 20_000 });
    await shot(page, '09-leaderboard');

    await context.close();
  }

  if (!GIF_ONLY) {
    const context = await openContext({ theme: 'light', locale: 'en' });
    const page = await context.newPage();
    await signIn(page, ACCOUNTS.student);
    await page.goto(`${app.baseUrl}/#/solve/todo-list`);
    await page.waitForSelector('.editor__input', { timeout: 20_000 });
    await page.waitForTimeout(1200);
    await shot(page, '10-workspace-light');
    await context.close();
  }
  if (!GIF_ONLY) {
    const context = await openContext({ theme: 'dark' });
    const page = await context.newPage();
    await signIn(page, ACCOUNTS.instructor);

    await page.goto(`${app.baseUrl}/#/reports`);
    await page.waitForSelector('svg.chart', { timeout: 20_000 });
    await shot(page, '11-reports', { full: true });

    await page.goto(`${app.baseUrl}/#/manage`);
    await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
    await shot(page, '12-manage');

    const exerciseRow = page.locator('.table tbody tr').first();
    await exerciseRow.click();
    await page.waitForSelector('.card', { timeout: 20_000 });
    await page.locator('button:has-text("Add test")').first().click();
    await page.waitForSelector('.modal', { timeout: 20_000 });
    await page.locator('.modal input[type="search"]').fill('a11y');
    await page.waitForTimeout(800);
    await shot(page, '13-test-authoring');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    const splitButton = page.locator('.md-editor .segmented__option').nth(1);
    if (await splitButton.count()) {
      await splitButton.click();
      await page.locator('.md-editor').scrollIntoViewIfNeeded();
      await page.waitForTimeout(800);
      await shot(page, '24-markdown-editor');
    }

    await page.goto(`${app.baseUrl}/#/review`);
    await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
    await shot(page, '14-review');

    await page.goto(`${app.baseUrl}/#/gradebook`);
    await page.waitForSelector('.gradebook__table tbody tr', { timeout: 20_000 });
    await shot(page, '19-gradebook');

    await context.close();
  }
  if (!GIF_ONLY) {
    const context = await openContext({ theme: 'dark' });
    const page = await context.newPage();
    await signIn(page, ACCOUNTS.admin);

    await page.goto(`${app.baseUrl}/#/admin/users`);
    await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
    await shot(page, '15-admin-users');

    await page.goto(`${app.baseUrl}/#/admin/audit`);
    await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
    await shot(page, '16-audit-log');

    await page.goto(`${app.baseUrl}/#/admin/settings`);
    await page.waitForSelector('.settings__judge', { timeout: 20_000 });
    await shot(page, '20-settings', { full: true });

    await page.goto(`${app.baseUrl}/#/admin/judge`);
    await page.waitForSelector('.stat-grid', { timeout: 20_000 });
    await shot(page, '21-judge-fleet');

    await context.close();
  }
  if (!GIF_ONLY) {
    const context = await browser.newContext({
      viewport: { width: 414, height: 896 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      colorScheme: 'dark',
      locale: 'en-GB',
    });
    await context.addInitScript(() => {
      localStorage.setItem('knjudge.theme', 'dark');
      localStorage.setItem('knjudge.locale', 'en');
      localStorage.setItem('knjudge.locale.explicit', '1');
    });
    const page = await context.newPage();
    await signIn(page, ACCOUNTS.student);
    await shot(page, '17-mobile-dashboard');

    await page.goto(`${app.baseUrl}/#/exercises`);
    await page.waitForSelector('.exercise-card', { timeout: 20_000 });
    await shot(page, '18-mobile-exercises');
    await context.close();
  }

  for (const theme of GIF_ONLY ? [] : ['dark', 'light']) {
    const context = await openContext({ theme });
    const page = await context.newPage();
    await page.goto(`${app.baseUrl}/#/`);
    await page.waitForSelector('.landing__title', { timeout: 20_000 });

    await page.waitForFunction(
      () => !document.querySelector('.landing__stat-value')?.textContent.includes('—'),
      { timeout: 10_000 },
    ).catch(() => {});

    await page.evaluate(() => document.querySelector('.landing__shot')?.scrollIntoView());
    await page.waitForFunction(
      () => {
        const image = document.querySelector('.landing__shot-image');
        return !image || image.complete;
      },
      { timeout: 15_000 },
    ).catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);

    await shot(page, `00-landing-${theme}`, { full: true });
    await context.close();
  }

  if (WITH_GIF) {
    async function record(name, { account = ACCOUNTS.student, theme = 'dark', fps = 10, width = 800 }, script) {
      fs.mkdirSync(VIDEO_DIR, { recursive: true });
      const before = new Set(fs.readdirSync(VIDEO_DIR).filter((file) => file.endsWith('.webm')));

      const context = await openContext({ theme, video: true, motion: 'no-preference' });
      const page = await context.newPage();

      try {
        if (account) await signIn(page, account);
        await script(page);
      } catch (error) {
        process.stdout.write(`  ! ${name}: ${String(error.message).slice(0, 140)}\n`);
      } finally {
        await context.close();
      }

      const fresh = fs.readdirSync(VIDEO_DIR)
        .filter((file) => file.endsWith('.webm') && !before.has(file));

      if (fresh.length === 0) {
        process.stdout.write(`  ! ${name}: no video was recorded\n`);
        return;
      }

      const source = path.join(VIDEO_DIR, fresh[0]);
      fs.copyFileSync(source, path.join(OUTPUT, `${name}.webm`));
      toGif(source, path.join(OUTPUT, `${name}.gif`), { fps, width, label: name });
    }

    process.stdout.write('  recording the demos…\n');

    await record('demo-solve', {}, async (page) => {
      await page.goto(`${app.baseUrl}/#/solve/click-counter`);
      await page.waitForSelector('.editor__input', { timeout: 20_000 });
      await page.waitForTimeout(900);

      await page.locator('.editor__input').fill('');
      await page.locator('.editor__input').pressSequentially(SOLUTION.html, { delay: 5 });
      await page.waitForTimeout(600);

      await openFile(page, 'styles.css');
      await page.locator('.editor__input').pressSequentially(SOLUTION.css, { delay: 5 });
      await page.waitForTimeout(600);

      await openFile(page, 'app.js');
      await page.locator('.editor__input').pressSequentially(SOLUTION.javascript, { delay: 5 });
      await page.waitForTimeout(900);

      await page.click('button:has-text("Run tests")');
      await page.waitForSelector('.results__summary', { timeout: 40_000 });
      await page.waitForTimeout(2000);

      await page.click('button:has-text("Submit")');
      await page.waitForSelector('.confetti, .toast--success', { timeout: 40_000 });
      await page.waitForTimeout(2800);
    });

    await record('demo-file-manager', {}, async (page) => {
      await page.goto(`${app.baseUrl}/#/solve/multi-page-site`);
      await page.waitForSelector('.file-tree__row', { timeout: 20_000 });
      await page.waitForTimeout(900);

      await page.locator('.file-panel__header button').first().click();
      await page.waitForSelector('.modal input', { timeout: 10_000 });
      await page.locator('.modal input').pressSequentially('about.html', { delay: 55 });
      await page.waitForTimeout(500);
      await page.locator('.modal__footer .btn--primary').click();
      await page.waitForTimeout(1200);

      await page.locator('.file-panel__header button').nth(1).click();
      await page.waitForSelector('.modal input', { timeout: 10_000 });
      await page.locator('.modal input').fill('');
      await page.locator('.modal input').pressSequentially('components/card.css', { delay: 45 });
      await page.waitForTimeout(500);
      await page.locator('.modal__footer .btn--primary').click();
      await page.waitForTimeout(1400);

      await openFile(page, 'index.html');
      await page.waitForTimeout(900);
      await openFile(page, 'styles.css');
      await page.waitForTimeout(1200);
    });

    await record('demo-authoring', { account: ACCOUNTS.instructor }, async (page) => {
      await page.goto(`${app.baseUrl}/#/manage`);
      await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
      await page.waitForTimeout(700);

      await page.locator('.table tbody tr').first().click();
      await page.waitForSelector('.card', { timeout: 20_000 });
      await page.waitForTimeout(700);

      await page.locator('button:has-text("Add test")').first().click();
      await page.waitForSelector('.modal', { timeout: 20_000 });
      await page.waitForTimeout(500);

      await page.locator('.modal input[type="search"]').pressSequentially('aria', { delay: 90 });
      await page.waitForTimeout(1400);
      await page.locator('.modal input[type="search"]').fill('');
      await page.locator('.modal input[type="search"]').pressSequentially('contrast', { delay: 90 });
      await page.waitForTimeout(1200);
      await page.locator('.modal input[type="search"]').fill('');
      await page.locator('.modal input[type="search"]').pressSequentially('react', { delay: 90 });
      await page.waitForTimeout(1600);
    });

    await record('demo-review', { account: ACCOUNTS.instructor }, async (page) => {
      await page.goto(`${app.baseUrl}/#/review`);
      await page.waitForSelector('.table tbody tr', { timeout: 20_000 });
      await page.waitForTimeout(800);

      await page.locator('.table tbody tr').first().click();
      await page.waitForSelector('.results__summary', { timeout: 20_000 });
      await page.waitForTimeout(1200);

      const failing = page.locator('.result--fail .result__head');
      if (await failing.count()) {
        await failing.first().click();
        await page.waitForTimeout(1400);
      }

      const feedback = page.locator('textarea, .md-editor__input').first();
      if (await feedback.count()) {
        await feedback.scrollIntoViewIfNeeded();
        await feedback.pressSequentially('Good structure — watch the cascade in the second rule.', { delay: 22 });
        await page.waitForTimeout(1200);
      }
    });

    await record('demo-judge-fleet', { account: ACCOUNTS.admin }, async (page) => {
      await page.goto(`${app.baseUrl}/#/admin/judge`);
      await page.waitForSelector('.stat-grid', { timeout: 20_000 });
      await page.waitForTimeout(2200);
      await page.evaluate(() => window.scrollBy({ top: 320, behavior: 'smooth' }));
      await page.waitForTimeout(1800);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(1200);
    });

    await record('demo-reports', { account: ACCOUNTS.instructor }, async (page) => {
      await page.goto(`${app.baseUrl}/#/reports`);
      await page.waitForSelector('svg.chart', { timeout: 20_000 });
      await page.waitForTimeout(2000);
      await page.evaluate(() => window.scrollBy({ top: 420, behavior: 'smooth' }));
      await page.waitForTimeout(1800);

      await page.goto(`${app.baseUrl}/#/gradebook`);
      await page.waitForSelector('.gradebook__table tbody tr', { timeout: 20_000 });
      await page.waitForTimeout(2200);
    });

    await record('demo-theme', { theme: 'dark' }, async (page) => {
      await page.goto(`${app.baseUrl}/#/`);
      await page.waitForSelector('.stat-grid', { timeout: 20_000 });
      await page.waitForTimeout(1400);

      const toggle = page.locator('[data-tooltip*="heme"], button[aria-label*="heme"]').first();
      for (let round = 0; round < 3; round += 1) {
        if (await toggle.count()) await toggle.click();
        await page.waitForTimeout(1300);
      }
    });
  }

  await browser.close();
  await app.stop();

  process.stdout.write(`\n  ${shots.length} screenshots written to docs/media/\n`);
}

function toGif(source, target, { fps = 10, width = 800, maxColors = 128, label = 'demo' } = {}) {
  const ffmpeg = resolveFfmpeg();
  if (!ffmpeg) {
    process.stdout.write(`  ! ffmpeg not found — skipping ${label}.gif (the .webm is still there)\n`);
    return;
  }

  const framesDir = path.join(path.dirname(source), 'frames');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  try {
    execFileSync(ffmpeg, [
      '-y', '-i', source,
      '-vf', `scale=${width}:-1`,
      '-r', String(fps),
      path.join(framesDir, 'f%05d.png'),
    ], { stdio: 'ignore' });

    const files = fs.readdirSync(framesDir).filter((file) => file.endsWith('.png')).sort();
    if (files.length === 0) throw new Error('ffmpeg produced no frames');

    process.stdout.write(`  encoding ${files.length} frames…\n`);
    const { decodePng, encodeGif } = require('./lib/gif');
    const frames = files.map((file) => decodePng(fs.readFileSync(path.join(framesDir, file))));

    const gif = encodeGif(frames, {
      width: frames[0].width,
      height: frames[0].height,
      delayMs: Math.round(1000 / fps),
      maxColors,
    });
    fs.writeFileSync(target, gif);

    const size = (gif.length / 1024 / 1024).toFixed(2);
    process.stdout.write(`  ✓ ${label}.gif (${size} MB, ${frames.length} frames)\n`);
  } catch (error) {
    process.stdout.write(`  ! ${label}: GIF conversion failed — ${error.message.slice(0, 140)}\n`);
  } finally {
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('\ncapture failed:', error);
  process.exitCode = 1;
}).finally(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 400).unref();
});
