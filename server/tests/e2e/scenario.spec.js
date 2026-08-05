'use strict';

const { test, expect } = require('@playwright/test');
const { startServer, stopServer, PASSWORD } = require('./harness');

let baseUrl;
let accounts;

test.beforeAll(async () => {
  const started = await startServer();
  baseUrl = started.baseUrl;
  accounts = started.accounts;
});

test.afterAll(async () => {
  await stopServer();
});

async function signIn(page, account) {
  await signOut(page);

  await page.fill('#email', account.email);
  await page.fill('#password', account.password || PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar')).toBeVisible({ timeout: 15_000 });
}

async function signOut(page) {
  await page.context().clearCookies();

  await page.goto(`${baseUrl}/`);
  await page.reload();
  await page.waitForSelector('body[data-app-ready="true"]', { timeout: 20_000 });

  await page.goto(`${baseUrl}/#/login`);
  await expect(page.locator('.auth__form')).toBeVisible({ timeout: 20_000 });
}

test('every screen the brief lists exists and renders real content', async ({ page }) => {
  const screens = [
    { as: null, path: '/login', shows: '.auth__form', name: 'sign in' },
    { as: null, path: '/register', shows: '.auth__form', name: 'register' },
    { as: 'student', path: '/', shows: '.stat', name: 'student dashboard' },
    { as: 'student', path: '/exercises', shows: '.exercise-card', name: 'exercise list' },
    { as: 'student', path: '/exercises/click-counter', shows: '.prose', name: 'exercise detail' },
    { as: 'student', path: '/solve/click-counter', shows: '.editor__input', name: 'the workspace' },
    { as: 'student', path: '/submissions', shows: '.table tbody tr', name: 'submission history' },
    { as: 'student', path: '/progress', shows: 'svg.chart', name: 'own progress' },
    { as: 'instructor', path: '/manage', shows: '.table tbody tr', name: 'exercise management' },
    { as: 'instructor', path: '/review', shows: '.table, .empty', name: 'review queue' },
    { as: 'instructor', path: '/reports', shows: 'svg.chart', name: 'reports' },
    { as: 'instructor', path: '/gradebook', shows: '.gradebook__table', name: 'gradebook' },
    { as: 'admin', path: '/admin/users', shows: '.table tbody tr', name: 'user administration' },
    { as: 'admin', path: '/admin/audit', shows: '.table, .empty', name: 'audit log' },
    { as: 'admin', path: '/admin/settings', shows: '.settings__judge', name: 'instance settings' },
  ];

  let signedInAs = null;
  for (const screen of screens) {
    if (screen.as !== signedInAs) {
      if (screen.as === null) await signOut(page);
      else await signIn(page, accounts[screen.as]);
      signedInAs = screen.as;
    }

    await page.goto(`${baseUrl}/#${screen.path}`);
    await expect(page.locator(screen.shows).first(), `${screen.name} (${screen.path}) rendered nothing`)
      .toBeVisible({ timeout: 20_000 });
  }
});

test('the workspace shows the code and its live output at the same time', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 20_000 });

  await page.locator('.editor__input').fill('<h1 id="live">hello</h1>');
  await page.waitForTimeout(900);

  const editorBox = await page.locator('.editor__input').boundingBox();
  const previewBox = await page.locator('.preview__frame').boundingBox();

  expect(editorBox, 'the editor must be on screen').not.toBeNull();
  expect(previewBox, 'the preview must be on screen at the same time').not.toBeNull();

  const rendered = page.frameLocator('.preview__frame').frameLocator('#stage').locator('#live');
  await expect(rendered).toHaveText('hello', { timeout: 15_000 });
});

test('the full scenario: author, publish, solve, submit, review, read feedback', async ({ page }) => {
  test.setTimeout(120_000);

  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/manage/new`);
  await expect(page.locator('.card').first()).toBeVisible({ timeout: 20_000 });

  const title = 'Sign-up form';
  await page.locator('.field input[type="text"]').first().fill(title);
  await page.locator('.field input[type="text"]').nth(1).fill('Build a sign-up form with two inputs and a button.');

  const deadline = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16);
  await page.locator('input[type="datetime-local"]').fill(deadline);

  await page.locator('.page-header__actions button', { hasText: /Save|ذخیره/ }).click();
  await expect(page).toHaveURL(/\/manage\/[a-f0-9]{24}/, { timeout: 20_000 });

  const exerciseId = page.url().split('/manage/')[1];

  const created = await page.evaluate(async ([id]) => {
    const refreshed = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
    const token = (await refreshed.json()).data.accessToken;

    const definitions = [
      { title: 'Form exists', kind: 'html.element-exists', config: { selector: 'form#signup', min: 1 }, weight: 2 },
      { title: 'Two inputs', kind: 'html.element-count', config: { selector: 'form#signup input', mode: 'at-least', count: 2 }, weight: 3 },
      { title: 'Submit button', kind: 'html.text', config: { selector: 'form#signup button', mode: 'contains', value: 'Sign up', index: 0 }, weight: 2 },
    ];

    const results = [];
    for (const definition of definitions) {
      const response = await fetch(`/api/exercises/${id}/tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        credentials: 'same-origin',
        body: JSON.stringify(definition),
      });
      results.push(response.status);
    }
    return results;
  }, [exerciseId]);
  expect(created, `test creation returned ${created}`).toEqual([201, 201, 201]);

  await page.reload();
  await page.locator('.page-header__actions button', { hasText: /Publish|انتشار/ }).click();
  await expect(page.locator('.toast--success').filter({ hasText: /[Pp]ublish|منتشر/ }))
    .toBeVisible({ timeout: 20_000 });

  await signOut(page);
  await signIn(page, accounts.student);

  await page.goto(`${baseUrl}/#/exercises`);
  const card = page.locator('.exercise-card').filter({ hasText: title });
  await expect(card, 'a published exercise must appear in the catalogue').toHaveCount(1, { timeout: 20_000 });
  await card.click();

  await expect(page.locator('.page-header__title')).toContainText(title);
  await expect(page.locator('.result'), 'the three checks must be listed').toHaveCount(3);

  await page.locator('a', { hasText: /Solve|حل/ }).first().click();
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 20_000 });

  await page.locator('.editor__input').fill('<form id="signup"><input name="email"></form>');
  await page.locator('button', { hasText: /Run tests|اجرای تست/ }).click();
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 30_000 });

  const afterDryRun = await page.evaluate(async () => {
    const refreshed = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
    const token = (await refreshed.json()).data.accessToken;
    const response = await fetch('/api/submissions/me', {
      headers: { Authorization: `Bearer ${token}` }, credentials: 'same-origin',
    });
    return (await response.json()).data.length;
  });

  const failing = page.locator('.result--fail').first();
  await expect(failing).toBeVisible();

  await expect(failing.locator('.result__detail')).toBeHidden();
  await failing.locator('.result__head').click();
  await expect(failing.locator('.result__detail')).toBeVisible({ timeout: 10_000 });
  await expect(failing.locator('.result__head')).toHaveAttribute('aria-expanded', 'true');

  await page.locator('.editor__input').fill(
    '<form id="signup"><input name="email"><input name="password"><button>Sign up</button></form>',
  );
  await page.waitForTimeout(700);

  await page.locator('button', { hasText: /Submit|ثبت نهایی/ }).first().click();
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 30_000 });

  const submissions = await page.evaluate(async () => {
    const refreshed = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
    const token = (await refreshed.json()).data.accessToken;
    const response = await fetch('/api/submissions/me', {
      headers: { Authorization: `Bearer ${token}` }, credentials: 'same-origin',
    });
    return (await response.json()).data;
  });

  expect(submissions.length, 'the dry run must not have been recorded as an attempt')
    .toBe(afterDryRun + 1);
  const mine = submissions.find((entry) => entry.exercise?.title === title);
  expect(mine, 'the submission must be on the student’s history').toBeTruthy();
  expect(mine.score, 'the fixed answer should pass every check').toBe(100);

  await signOut(page);
  await signIn(page, accounts.instructor);

  await page.goto(`${baseUrl}/#/submissions/${mine.id}`);
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.code-block, pre').first()).toBeVisible();

  const note = 'ساختار فرم درست است. برای تمرین بعدی برچسب‌ها را هم اضافه کنید.';
  await page.locator('textarea').last().fill(note);
  await page.locator('button', { hasText: /Save feedback|ثبت بازخورد|Save/ }).last().click();
  await expect(page.locator('.toast--success').filter({ hasText: /[Ff]eedback|بازخورد/ }))
    .toBeVisible({ timeout: 20_000 });

  await signOut(page);
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/submissions/${mine.id}`);

  await expect(page.locator('.card').filter({ hasText: note })).toHaveCount(1, { timeout: 20_000 });
});
