'use strict';

const { test, expect } = require('@playwright/test');
const { startServer, stopServer, PASSWORD, openWorkspaceFile } = require('./harness');

let baseUrl;
let accounts;

test.beforeAll(async () => {
  const started = await startServer();
  baseUrl = started.baseUrl;
  accounts = started.accounts;
});

test.afterAll(async () => stopServer());

async function signIn(page, account) {
  await page.goto(`${baseUrl}/#/login`);
  await page.waitForSelector('#email');
  await page.fill('#email', account.email);
  await page.fill('#password', account.password || PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar')).toBeVisible({ timeout: 15_000 });
}

async function writeCode(page, sources) {
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });

  await page.locator('.editor__input').fill(sources.html || '');
  if (sources.css !== undefined) {
    await openWorkspaceFile(page, 'styles.css');
    await page.locator('.editor__input').fill(sources.css);
  }
  if (sources.javascript !== undefined) {
    await openWorkspaceFile(page, 'app.js');
    await page.locator('.editor__input').fill(sources.javascript);
  }
  await page.waitForTimeout(900);
}

test('student code runs in an opaque origin with no access to the app', async ({ page }) => {
  await signIn(page, accounts.student);

  await writeCode(page, {
    html: '<div id="probe">probing…</div>',
    javascript: `
      const results = {};
      try { results.origin = String(window.origin); } catch (e) { results.origin = 'threw'; }
      try { results.sameOrigin = String(document.domain); } catch (e) { results.sameOrigin = 'threw'; }
      try { results.cookie = String(document.cookie); } catch (e) { results.cookie = 'threw'; }
      try { results.storage = String(localStorage.getItem('knjudge.theme')); } catch (e) { results.storage = 'threw'; }
      try { results.parentDom = String(parent.document.body.className); } catch (e) { results.parentDom = 'threw'; }
      try { results.topDom = String(top.document.title); } catch (e) { results.topDom = 'threw'; }
      document.getElementById('probe').textContent = JSON.stringify(results);
    `,
  });

  const frame = page.frameLocator('.preview__frame').frameLocator('#stage');
  const text = await frame.locator('#probe').textContent({ timeout: 15_000 });
  const probe = JSON.parse(text);

  expect(probe.origin, 'the sandbox must not share the app origin').toBe('null');
  expect(['', 'threw'], 'the sandbox must not read cookies').toContain(probe.cookie);
  expect(probe.storage === 'threw' || probe.storage === 'null').toBe(true);
  expect(probe.parentDom, 'the sandbox must not reach the parent DOM').toBe('threw');
  expect(probe.topDom, 'the sandbox must not reach the top DOM').toBe('threw');
});

test('the refresh cookie is HttpOnly and unreadable from page scripts', async ({ page, context }) => {
  await signIn(page, accounts.student);

  const cookies = await context.cookies();
  const refresh = cookies.find((cookie) => cookie.name === 'knjudge_rt');
  expect(refresh, 'the refresh cookie must exist').toBeTruthy();
  expect(refresh.httpOnly, 'the refresh cookie must be HttpOnly').toBe(true);

  const visible = await page.evaluate(() => document.cookie);
  expect(visible).not.toContain('knjudge_rt');
});

test('the access token is never written to browser storage', async ({ page }) => {
  await signIn(page, accounts.student);

  const stored = await page.evaluate(() => ({
    local: Object.fromEntries(Object.entries(localStorage)),
    session: Object.fromEntries(Object.entries(sessionStorage)),
  }));

  const serialised = JSON.stringify(stored);
  expect(serialised, 'no JWT may be persisted in web storage')
    .not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./);
});

test('student code cannot call the API from inside the sandbox', async ({ page }) => {
  await signIn(page, accounts.student);

  await writeCode(page, {
    html: '<div id="probe">…</div>',
    javascript: `
      const probe = document.getElementById('probe');
      fetch('${baseUrl}/api/auth/me', { credentials: 'include' })
        .then((response) => { probe.textContent = 'REACHED:' + response.status; })
        .catch((error) => { probe.textContent = 'BLOCKED:' + String(error).slice(0, 60); });
      setTimeout(() => {
        if (probe.textContent === '…') probe.textContent = 'BLOCKED:no-response';
      }, 1200);
    `,
  });

  const frame = page.frameLocator('.preview__frame').frameLocator('#stage');
  await expect(frame.locator('#probe')).toContainText('BLOCKED', { timeout: 15_000 });
});

test('a script that throws in the sandbox does not break the application', async ({ page }) => {
  await signIn(page, accounts.student);

  await writeCode(page, {
    html: '<div id="ok">rendered anyway</div>',
    javascript: 'throw new Error("student code exploded"); ',
  });

  const frame = page.frameLocator('.preview__frame').frameLocator('#stage');
  await expect(frame.locator('#ok')).toContainText('rendered anyway', { timeout: 15_000 });

  await openWorkspaceFile(page, 'index.html');
  await expect(page.locator('.editor__input')).toBeVisible();
  await page.click('button:has-text("Run tests")');
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 30_000 });
});

test('an infinite loop in student code cannot hang the application', async ({ page }) => {
  await signIn(page, accounts.student);

  await writeCode(page, {
    html: '<div id="x">busy</div>',
    javascript: 'const started = Date.now(); while (Date.now() - started < 4000) { /* spin */ }',
  });

  await openWorkspaceFile(page, 'index.html');
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.sidebar')).toBeVisible();
});

test('the server ignores a client-supplied score', async ({ page }) => {
  await signIn(page, accounts.student2);

  const response = await page.evaluate(async () => {
    const module = await import('/assets/js/core/api.js');
    return module.default.raw('/exercises/click-counter/submissions', {
      method: 'POST',
      body: {
        html: '<div>nothing here</div>',
        css: '',
        javascript: '',
        score: 100,
        verifiedScore: 100,
        coverage: 100,
        results: [{ passed: true, title: 'fake' }],
      },
    });
  }, baseUrl);

  expect(response.submission.score, 'a fabricated score must be ignored').toBe(0);
  expect(response.submission.verifiedScore).toBe(0);
});

test('a student cannot read another student\'s submission', async ({ page }) => {
  await signIn(page, accounts.student2);

  const ids = await page.evaluate(async () => {
    const module = await import('/assets/js/core/api.js');
    const mine = await module.default.submissions.mine();
    return mine.map((entry) => entry.id);
  });
  expect(ids, "another student's submission must not be listed")
    .not.toContain(accounts.seededSubmission.id);

  const ownedStatus = await page.evaluate(async (id) => {
    const module = await import('/assets/js/core/api.js');
    try {
      await module.default.submissions.get(id);
      return 200;
    } catch (error) {
      return error.status;
    }
  }, accounts.seededSubmission.id);
  expect(ownedStatus, "reading another student's submission must 404").toBe(404);

  const status = await page.evaluate(async () => {
    const module = await import('/assets/js/core/api.js');
    try {
      await module.default.submissions.get('000000000000000000000001');
      return 200;
    } catch (error) {
      return error.status;
    }
  });
  expect(status).toBe(404);
});

test('a student cannot reach staff endpoints', async ({ page }) => {
  await signIn(page, accounts.student);

  const statuses = await page.evaluate(async () => {
    const module = await import('/assets/js/core/api.js');
    const api = module.default;
    const attempt = async (fn) => {
      try {
        await fn();
        return 200;
      } catch (error) {
        return error.status;
      }
    };
    return {
      createExercise: await attempt(() => api.exercises.create({ title: 'Sneaky exercise' })),
      listUsers: await attempt(() => api.admin.users()),
      reports: await attempt(() => api.reports.exercises()),
      auditLogs: await attempt(() => api.admin.auditLogs()),
    };
  });

  expect(statuses.createExercise).toBe(403);
  expect(statuses.listUsers).toBe(403);
  expect(statuses.reports).toBe(403);
  expect(statuses.auditLogs).toBe(403);
});

test('the security headers are what the app claims', async ({ page }) => {
  const response = await page.goto(`${baseUrl}/`);
  const headers = response.headers();

  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['content-security-policy']).toContain("script-src 'self'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).not.toContain("script-src 'self' 'unsafe-inline'");
  expect(headers['x-powered-by']).toBeUndefined();
});

test('the sandbox runner is served with its own, deliberately different policy', async ({ page }) => {
  const response = await page.goto(`${baseUrl}/sandbox/runner.html`);
  const csp = response.headers()['content-security-policy'];

  expect(csp).toContain('sandbox allow-scripts');
  expect(csp).not.toContain('allow-same-origin');
  expect(csp).toContain("connect-src 'none'");
  expect(csp).toContain("frame-ancestors 'self'");
  expect(csp).toContain("script-src 'unsafe-inline'");
});

test('markup in student code is rendered, never executed by the app', async ({ page }) => {
  await signIn(page, accounts.student);

  await writeCode(page, {
    html: '<img src=x onerror="parent.__pwned = true"><script>top.__pwned = true;<\/script><div id="marker">ok</div>',
    javascript: '',
  });

  await page.click('button:has-text("Run tests")');
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 30_000 });

  const pwned = await page.evaluate(() => Boolean(window.__pwned));
  expect(pwned, 'student markup must never execute in the app context').toBe(false);

  await expect(page.locator('.sidebar')).toBeVisible();
});

test('each behaviour test starts from a clean page', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await page.waitForSelector('.editor__input', { timeout: 20_000 });

  const solution = accounts.solution;
  await page.locator('.editor__input').fill(solution.html);
  await openWorkspaceFile(page, 'styles.css');
  await page.locator('.editor__input').fill(solution.css);
  await openWorkspaceFile(page, 'app.js');
  await page.locator('.editor__input').fill(solution.javascript);
  await page.waitForTimeout(800);

  await page.locator('button', { hasText: /Run tests|اجرای تست/ }).click();
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 40_000 });
  await page.waitForTimeout(2500);

  const failed = await page.locator('.result--fail').count();
  const titles = await page.locator('.result--fail .result__title').allTextContents();
  expect(failed, `the reference solution should pass everything; failed: ${titles.join(', ')}`).toBe(0);
});
