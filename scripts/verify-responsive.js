'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

const MONGODB_URI = process.env.MONGODB_URI_TEST
  || process.env.MONGODB_URI
  || 'mongodb://127.0.0.1:27017/knjudge-responsive?replicaSet=rs0&directConnection=true';

const widthArg = process.argv.find((entry) => entry.startsWith('--widths='));
const WIDTHS = widthArg
  ? widthArg.slice('--widths='.length).split(',').map(Number)
  : [360, 390, 414, 768, 1024, 1280, 1600];

const PAGES = [
  { path: '/', as: null, name: 'landing' },
  { path: '/login', as: null, name: 'sign in' },
  { path: '/register', as: null, name: 'sign up' },
  { path: '/', as: 'student', name: 'dashboard', wait: '.stat-grid' },
  { path: '/exercises', as: 'student', name: 'catalogue', wait: '.exercise-card' },
  { path: '/solve/click-counter', as: 'student', name: 'workspace', wait: '.editor__input' },
  { path: '/submissions', as: 'student', name: 'submissions', wait: '.table, .empty' },
  { path: '/progress', as: 'student', name: 'progress', wait: 'svg.chart, .empty' },
  { path: '/leaderboard', as: 'student', name: 'leaderboard', wait: '.leaderboard__rank, .empty' },
  { path: '/manage', as: 'instructor', name: 'manage', wait: '.table, .empty' },
  { path: '/review', as: 'instructor', name: 'review', wait: '.table, .empty' },
  { path: '/gradebook', as: 'instructor', name: 'gradebook', wait: '.gradebook__table, .empty' },
  { path: '/reports', as: 'instructor', name: 'reports', wait: 'svg.chart, .empty' },
  { path: '/admin/users', as: 'admin', name: 'users', wait: '.table, .empty' },
  { path: '/admin/judge', as: 'admin', name: 'judge fleet', wait: '.stat-grid' },
  { path: '/admin/settings', as: 'admin', name: 'settings', wait: '.card' },
];

const PASSWORD = `Responsive-${Math.random().toString(36).slice(2, 10)}1`;

const ACCOUNTS = {
  admin: 'admin@knjudge.local',
  instructor: 'instructor@knjudge.local',
  student: 'dwin.gharibi@student.knjudge.local',
};

function resolveChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !fs.existsSync(root)) return undefined;
  return fs.readdirSync(root)
    .filter((entry) => entry.startsWith('chromium-'))
    .map((entry) => path.join(root, entry, 'chrome-linux', 'chrome'))
    .find((file) => fs.existsSync(file));
}

function environment() {
  return {
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    RATE_LIMIT_ENABLED: 'false',
    BCRYPT_ROUNDS: '4',
    MONGODB_URI,
    JWT_ACCESS_SECRET: 'responsive-access-secret-long-enough-for-config',
    JWT_REFRESH_SECRET: 'responsive-refresh-secret-long-enough-for-cfg',
    JUDGE_WORKER_TOKEN: 'responsive-worker-token-0123456789abcdef',
  };
}

const OVERFLOW_PROBE = `(() => {
  const viewport = document.documentElement.clientWidth;
  const offenders = [];

  const contained = (node) => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX)) return true;
      if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflow)) return true;
    }
    return false;
  };

  for (const node of document.querySelectorAll('body *')) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (style.overflowX === 'auto' || style.overflowX === 'scroll') continue;
    if (style.position === 'fixed') continue;
    if (contained(node)) continue;

    const box = node.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;

    const overhang = Math.round(box.right - viewport);
    if (overhang <= 1) continue;

    // Report the outermost offender: a child sticking out because its parent
    // does is noise.
    if (offenders.some((entry) => entry.node.contains(node))) continue;
    offenders.push({ node, overhang, box });
  }

  const describe = (node) => {
    const classes = (node.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 3);
    return node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + (classes.length ? '.' + classes.join('.') : '');
  };

  const small = [...document.querySelectorAll('button, a[href], input, select, [role="button"]')]
    .filter((node) => {
      const box = node.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return false;
      return box.height < 30;
    })
    .slice(0, 6)
    .map(describe);

  return {
    scrollWidth: document.documentElement.scrollWidth,
    viewport,
    offenders: offenders.slice(0, 6).map((entry) => ({
      selector: describe(entry.node),
      overhang: entry.overhang,
      width: Math.round(entry.box.width),
    })),
    smallTargets: small,
  };
})()`;

async function main() {
  process.stdout.write('\nKNJudge responsive audit\n');
  process.stdout.write(`  ${'─'.repeat(72)}\n`);

  Object.assign(process.env, environment());

  const db = require(path.join(ROOT, 'server', 'src', 'config', 'db'));
  await db.connect(MONGODB_URI);
  await db.mongoose.connection.dropDatabase();

  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(ROOT, 'server', 'scripts', 'provision.js'), '--reset', '--scale=demo', '--quiet',
    ], { env: environment(), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(output.slice(-1200)))));
  });

  const User = require(path.join(ROOT, 'server', 'src', 'models', 'User'));
  for (const email of Object.values(ACCOUNTS)) {
    const user = await User.findOne({ email });
    if (!user) throw new Error(`provisioning did not create ${email}`);
    await user.setPassword(PASSWORD);
    await user.save();
  }

  const server = http.createServer(require(path.join(ROOT, 'server', 'src', 'app'))());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  process.stdout.write(`  ${baseUrl}, widths ${WIDTHS.join(', ')}\n\n`);

  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({
    executablePath: resolveChromium(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const problems = [];

  for (const width of WIDTHS) {
    process.stdout.write(`  ${String(width).padStart(4)}px\n`);

    const roles = [null, 'student', 'instructor', 'admin'];

    for (const role of roles) {
      const targets = PAGES.filter((entry) => entry.as === role);
      if (targets.length === 0) continue;

      const context = await browser.newContext({
        viewport: { width, height: 900 },
        deviceScaleFactor: 1,
        isMobile: width < 700,
        hasTouch: width < 700,
        reducedMotion: 'reduce',
      });
      await context.addInitScript(() => {
        localStorage.setItem('knjudge.theme', 'dark');
        localStorage.setItem('knjudge.locale', 'en');
        localStorage.setItem('knjudge.locale.explicit', '1');
      });

      const page = await context.newPage();

      if (role) {
        await page.goto(`${baseUrl}/#/login`);
        await page.waitForSelector('#email', { timeout: 20_000 });
        await page.fill('#email', ACCOUNTS[role]);
        await page.fill('#password', PASSWORD);
        await page.click('button[type="submit"]');
        await page.waitForSelector('.sidebar, .topbar', { state: 'attached', timeout: 20_000 });
      }

      for (const target of targets) {
        await page.goto(`${baseUrl}/#${target.path}`);
        if (target.wait) {
          await page.waitForSelector(target.wait, { timeout: 20_000 }).catch(() => {});
        }
        await page.waitForTimeout(400);

        const report = await page.evaluate(OVERFLOW_PROBE);
        const scrolls = report.scrollWidth > report.viewport + 1;

        if (scrolls || report.offenders.length > 0) {
          problems.push({ width, page: target.name, ...report });
          process.stdout.write(
            `    \u001b[31m✕\u001b[0m ${target.name.padEnd(14)} `
            + `content ${report.scrollWidth}px in a ${report.viewport}px viewport\n`,
          );
          for (const offender of report.offenders) {
            process.stdout.write(`        ${offender.selector} — ${offender.width}px, ${offender.overhang}px past the edge\n`);
          }
        } else {
          process.stdout.write(`    \u001b[32m✓\u001b[0m ${target.name}\n`);
        }
      }

      await context.close();
    }

    process.stdout.write('\n');
  }

  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await db.disconnect().catch(() => {});

  process.stdout.write(`  ${'─'.repeat(72)}\n`);
  if (problems.length === 0) {
    process.stdout.write(`  No horizontal overflow at any of ${WIDTHS.length} widths.\n\n`);
  } else {
    process.stdout.write(`  ${problems.length} page/width combination(s) overflow.\n\n`);
  }

  process.exitCode = problems.length === 0 ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`\nresponsive audit failed: ${error.stack}\n`);
  process.exitCode = 1;
}).finally(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 400).unref();
});
