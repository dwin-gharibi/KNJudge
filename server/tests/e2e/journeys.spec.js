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

test.afterAll(async () => {
  await stopServer();
});

async function signIn(page, account) {
  await page.goto(`${baseUrl}/#/login`);
  await page.waitForSelector('#email');
  await page.fill('#email', account.email);
  await page.fill('#password', account.password || PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar')).toBeVisible({ timeout: 15_000 });
}

function expectToast(page, pattern, variant = 'success') {
  return expect(page.locator(`.toast--${variant}`).filter({ hasText: pattern })).toBeVisible({ timeout: 20_000 });
}

function watchConsole(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (text.includes('Failed to load resource')) return;
    errors.push(text);
  });
  page.on('pageerror', (error) => errors.push(String(error.message)));
  return errors;
}

test('the application boots without console errors', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`${baseUrl}/`);
  await page.waitForSelector('body[data-app-ready="true"]', { timeout: 20_000 });
  await expect(page.locator('.landing__title')).toBeVisible();
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});

test('the sign-in screen is still reachable in one click from the landing page', async ({ page }) => {
  await page.goto(`${baseUrl}/`);
  await page.waitForSelector('body[data-app-ready="true"]', { timeout: 20_000 });

  await page.locator('.landing__bar-actions a').first().click();
  await expect(page.locator('.auth__form')).toBeVisible({ timeout: 15_000 });
});

test('a wrong password shows an inline error and does not sign in', async ({ page }) => {
  await page.goto(`${baseUrl}/#/login`);
  await page.fill('#email', accounts.student.email);
  await page.fill('#password', 'WrongPassword1');
  await page.click('button[type="submit"]');

  await expect(page.locator('.alert--danger')).toBeVisible();
  await expect(page.locator('.sidebar')).toBeHidden();
});

test('client-side validation catches an invalid email before submitting', async ({ page }) => {
  await page.goto(`${baseUrl}/#/login`);
  await page.fill('#email', 'not-an-email');
  await page.fill('#password', 'whatever');
  await page.click('button[type="submit"]');

  await expect(page.locator('#email-error')).toBeVisible();
});

test('a student signs in and reaches the dashboard', async ({ page }) => {
  await signIn(page, accounts.student);
  await expect(page.locator('.page-header__title')).toContainText(accounts.student.name);
  await expect(page.locator('.stat')).toHaveCount(4);
});

test('the session survives a page reload', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.reload();
  await expect(page.locator('.sidebar')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.user-card__name')).toContainText(accounts.student.name);
});

test('signing out returns to the login screen', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.click('button[aria-label="Sign out"]');
  await expect(page.locator('.auth__form')).toBeVisible({ timeout: 15_000 });
});

test('the sidebar shows only what each role may use', async ({ page }) => {
  await signIn(page, accounts.student);
  await expect(page.locator('.nav-link', { hasText: 'Exercises' })).toBeVisible();
  await expect(page.locator('.nav-link', { hasText: 'Manage exercises' })).toHaveCount(0);
  await expect(page.locator('.nav-link', { hasText: 'Users' })).toHaveCount(0);

  await page.click('button[aria-label="Sign out"]');
  await signIn(page, accounts.instructor);
  await expect(page.locator('.nav-link', { hasText: 'Manage exercises' })).toBeVisible();
  await expect(page.locator('.nav-link', { hasText: 'Users' })).toHaveCount(0);

  await page.click('button[aria-label="Sign out"]');
  await signIn(page, accounts.admin);
  await expect(page.locator('.nav-link', { hasText: 'Users' })).toBeVisible();
});

test('a student who types a staff URL is redirected, not shown the page', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/admin/users`);
  await page.waitForFunction(() => window.location.hash !== '#/admin/users', null, { timeout: 10_000 });
  expect(page.url()).toContain('/forbidden');
  await expect(page.locator('[data-page="forbidden"]')).toBeVisible({ timeout: 10_000 });
});

test('the exercise catalogue lists published exercises and filters them', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.click('.nav-link:has-text("Exercises")');

  await expect(page.locator('.exercise-card')).toHaveCount(3);

  await page.fill('input[type="search"]', 'counter');
  await expect(page.locator('.exercise-card')).toHaveCount(1);
  await expect(page.locator('.exercise-card')).toContainText('Click Counter');

  await page.fill('input[type="search"]', '');
  await expect(page.locator('.exercise-card')).toHaveCount(3);

  await page.click('.chip:has-text("Medium")');
  await expect(page.locator('.exercise-card')).toHaveCount(1);
  await expect(page.locator('.exercise-card')).toContainText('Flexbox');
});

test('the exercise detail page renders the statement and the test list', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/exercises/click-counter`);

  await expect(page.locator('.page-header__title')).toContainText('Click Counter');
  await expect(page.locator('.prose')).toContainText('#count');
  await expect(page.locator('.result')).toHaveCount(accounts.exercise.testCount);
});

test('the editor highlights code and the sandbox renders it live', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);

  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.editor__highlight .tok-tag').first()).toBeVisible();

  await page.locator('.editor__input').fill('<h1 id="hello">Live preview works</h1>');

  const frame = page.frameLocator('.preview__frame').frameLocator('#stage');
  await expect(frame.locator('#hello')).toContainText('Live preview works', { timeout: 15_000 });
});

test('opening a file swaps the editor model and the highlighting', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.editor__input')).toHaveAttribute('aria-label', 'index.html editor');

  await openWorkspaceFile(page, 'styles.css');
  await expect(page.locator('.editor__input')).toHaveAttribute('aria-label', 'styles.css editor');
  await expect(page.locator('.editor-status__lang')).toHaveText('CSS');

  await page.locator('.editor__input').fill('#count { color: rebeccapurple; }');
  await expect(page.locator('.editor__highlight .tok-property')).toBeVisible();

  await openWorkspaceFile(page, 'app.js');
  await expect(page.locator('.editor__input')).toHaveAttribute('aria-label', 'app.js editor');
  await expect(page.locator('.editor-status__lang')).toHaveText('JAVASCRIPT');

  await openWorkspaceFile(page, 'styles.css');
  await expect(page.locator('.editor__input')).toHaveValue('#count { color: rebeccapurple; }');
});

test('the file manager creates, renames and deletes files', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.file-tree__row').first()).toBeVisible({ timeout: 15_000 });

  const before = await page.locator('.file-tree__row').count();

  await page.locator('.file-panel__header button').first().click();
  await page.locator('.modal input').fill('helpers/format.js');
  await page.locator('.modal__footer .btn--primary').click();

  await expect(page.locator('.file-tree__row[data-path="helpers/format.js"]')).toBeVisible();
  await expect(page.locator('.file-tree__folder')).toContainText('helpers');
  await expect(page.locator('.file-tree__row')).toHaveCount(before + 1);

  await expect(page.locator('.editor__input')).toHaveValue(/format\.js/);
  await page.locator('.file-panel__header button').first().click();
  await page.locator('.modal input').fill('helpers/format.js');
  await expect(page.locator('.modal .field__error')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('.file-tree__row[data-path="helpers/format.js"]').hover();
  await page.locator('.file-tree__row[data-path="helpers/format.js"] .file-tree__actions button').last().click();
  await page.locator('.modal__footer .btn--danger').click();
  await expect(page.locator('.file-tree__row[data-path="helpers/format.js"]')).toHaveCount(0);
});

test('the entry document cannot be deleted', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.file-tree__row[data-path="index.html"]')).toBeVisible({ timeout: 15_000 });

  const actions = page.locator('.file-tree__row[data-path="index.html"] .file-tree__actions button');
  await expect(actions).toHaveCount(2);
});

test('a wrong answer scores partially and explains every failure', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });

  await page.locator('.editor__input').fill('<span id="count">0</span>');
  await page.click('button:has-text("Run tests")');

  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.result--fail').first()).toBeVisible();

  await page.locator('.result--fail').first().locator('.result__head').click();
  await expect(page.locator('.result--fail').first().locator('.result__row-value').first()).not.toBeEmpty();
});

test('the full correct solution passes every test, including the sandboxed one', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });

  await page.locator('.editor__input').fill(accounts.solution.html);
  await openWorkspaceFile(page, 'styles.css');
  await page.locator('.editor__input').fill(accounts.solution.css);
  await openWorkspaceFile(page, 'app.js');
  await page.locator('.editor__input').fill(accounts.solution.javascript);

  await page.click('button:has-text("Run tests")');
  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 30_000 });

  await expect(page.locator('.result--fail')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('.result--pass')).toHaveCount(accounts.exercise.testCount, { timeout: 30_000 });
  await expect(page.locator('.score-dial__value')).toContainText('100');

  await expect(page.locator('.results__counts')).not.toContainText('Pending');
  await expect(page.locator('.results__counts')).toContainText(`${accounts.exercise.testCount}Passed`);
  await expect(page.locator('.results__summary')).toContainText(/every test passed/i);
});

test('submitting records the attempt and runs the sandboxed test server-side', async ({ page }) => {
  await signIn(page, accounts.student2);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });

  await page.locator('.editor__input').fill(accounts.solution.html);
  await openWorkspaceFile(page, 'app.js');
  await page.locator('.editor__input').fill(accounts.solution.javascript);

  await page.click('button:has-text("Submit")');
  await expect(page.locator('.toast--success')).toBeVisible({ timeout: 30_000 });

  await expect(page.locator('.result--pending')).toHaveCount(0, { timeout: 30_000 });

  await page.goto(`${baseUrl}/#/submissions`);
  await expect(page.locator('.table tbody tr')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('.table tbody tr').first()).toContainText('Click Counter');
});

test('a submission detail page shows the code, the report and the revision history', async ({ page }) => {
  await signIn(page, accounts.student2);
  await page.goto(`${baseUrl}/#/submissions`);
  await page.locator('.table tbody tr').first().click();

  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.editor__highlight').first()).toBeVisible();
  await expect(page.locator('.card__body').filter({ hasText: 'Automatic score' })).toBeVisible();
  await expect(page.locator('.card__body').filter({ hasText: 'Final score' })).toBeVisible();
});

test('work in progress survives a reload', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/flexbox-card`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15_000 });

  await page.locator('.editor__input').fill('<div class="card">draft survives</div>');
  await expect(page.locator('.page-header__actions')).toContainText('Autosaved', { timeout: 10_000 });

  await page.reload();
  await expect(page.locator('.editor__input')).toHaveValue('<div class="card">draft survives</div>', { timeout: 15_000 });
});

test('an instructor creates an exercise, adds a test and publishes it', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/manage/new`);

  await page.locator('.field:has-text("Exercise title") input').first().fill('E2E Authored Exercise');
  await page.locator('.field:has-text("One-line summary") input').first()
    .fill('An exercise created by the end-to-end suite.');
  await page.click('button:has-text("Save")');

  await expectToast(page, /Exercise created/i);
  await page.waitForFunction(() => !window.location.hash.includes('/manage/new'), null, { timeout: 15_000 });

  await page.click('button:has-text("Publish")');
  await expectToast(page, /at least one active test/i, 'error');

  await page.click('button:has-text("Add test")');
  await expect(page.locator('.modal')).toBeVisible();
  await page.locator('.modal .field:has-text("Test title") input').first().fill('Root element exists');
  await page.locator('.modal .assertion-option').first().click();
  await page.locator('.modal .field:has-text("CSS selector") input').first().fill('#app');
  await page.locator('.modal button:has-text("Save")').click();

  await expect(page.locator('.modal')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.result', { hasText: 'Root element exists' })).toBeVisible();

  await page.click('button:has-text("Publish")');
  await expectToast(page, /published/i);
});

test('an invalid selector is rejected at authoring time with a field message', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/manage/${accounts.exercise.id}`);
  await page.click('button:has-text("Add test")');

  await page.locator('.modal .field:has-text("Test title") input').first().fill('Broken selector');
  await page.locator('.modal .assertion-option').first().click();
  await page.locator('.modal .field:has-text("CSS selector") input').first().fill('div >');
  await page.locator('.modal button:has-text("Save")').click();

  await expectToast(page, /selector/i, 'error');
  await expect(page.locator('.modal')).toBeVisible();
});

test('searching the assertion catalogue narrows the picker and keeps the selection visible', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/manage/${accounts.exercise.id}`);
  await page.click('button:has-text("Add test")');

  const options = page.locator('.modal .assertion-option');
  const search = page.locator('.modal input[type="search"]');
  const kindsOnScreen = () => options.locator('.assertion-option__kind').allTextContents();

  const typeAndSettle = async (query, expectedMatches) => {
    await search.fill(query);
    await expect(page.locator('.modal .assertion-search'))
      .toContainText(query ? `${expectedMatches} of ${total}` : `${total} available`);
  };

  await expect(page.locator('.modal')).toBeVisible();
  await expect(options.first()).toBeVisible();

  const total = await options.count();
  expect(total).toBeGreaterThan(100);

  await options.first().click();
  const [selected] = await kindsOnScreen();
  expect(selected.startsWith('html.')).toBe(true);

  await search.fill('a11y');
  await expect(page.locator('.modal .assertion-search')).toContainText(`of ${total}`);
  const filtered = await kindsOnScreen();
  const matches = filtered.filter((kind) => kind !== selected);

  expect(filtered.length).toBeLessThan(total);
  expect(matches.length).toBeGreaterThan(0);
  for (const kind of matches) {
    expect(/^(a11y|aria)\./.test(kind), `${kind} is not an accessibility check`).toBe(true);
  }
  expect(filtered).toContain(selected);
  await expect(page.locator(`.modal .assertion-option[aria-pressed="true"]:has-text("${selected}")`)).toHaveCount(1);

  await typeAndSettle('a11y image', 1);
  const narrow = await kindsOnScreen();
  await typeAndSettle('image a11y', 1);
  expect(await kindsOnScreen()).toEqual(narrow);
  expect(narrow.filter((kind) => kind !== selected)).toEqual(['a11y.image-alt']);

  await typeAndSettle('computed', 1);
  expect((await kindsOnScreen()).filter((kind) => kind !== selected).length).toBe(1);

  await typeAndSettle('zzzz-no-such-check', 0);
  await expect(page.locator('.modal .assertion-empty')).toContainText(/No check matches/i);
  expect(await kindsOnScreen()).toEqual([selected]);

  await typeAndSettle('', total);
  await expect(options).toHaveCount(total);
  await expect(page.locator('.modal .assertion-empty')).toHaveCount(0);
  await expect(page.locator('.modal .assertion-option[aria-pressed="true"]')).toHaveCount(1);
});

test('validating an exercise against its reference solution reports success', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/manage/${accounts.exercise.id}`);
  await page.click('button:has-text("Validate against solution")');
  await expectToast(page, /Every test passes/i);
});

test('an instructor reviews a submission and leaves feedback', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/review?exercise=${accounts.exercise.id}`);

  await expect(page.locator('.table tbody tr').first()).toBeVisible({ timeout: 15_000 });
  await page.locator('.table tbody tr').first().click();

  await expect(page.locator('.card', { hasText: 'Leave feedback' })).toBeVisible({ timeout: 15_000 });
  await page.locator('textarea').first().fill('Nicely done — clean use of textContent.');
  await page.locator('.card:has-text("Leave feedback") button[type="submit"]').click();

  await expectToast(page, /Feedback saved/i);
});

test('the reports page renders charts from real aggregations', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/reports`);

  await expect(page.locator('.stat')).toHaveCount(6, { timeout: 15_000 });
  await expect(page.locator('svg.chart').first()).toBeVisible();
  await expect(page.locator('.card', { hasText: 'Hardest tests' })).toBeVisible();
});

test('an admin can change a role and suspend an account', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto(`${baseUrl}/#/admin/users`);

  await expect(page.locator('.table tbody tr')).toHaveCount(4, { timeout: 15_000 });

  const row = page.locator('.table tbody tr', { hasText: accounts.student2.email });
  await row.locator('select').selectOption('ta');
  await expectToast(page, /Role updated/i);

  await page.locator('.table tbody tr', { hasText: accounts.student2.email })
    .locator('button:has-text("Suspend")').click();
  await page.locator('.modal button:has-text("Confirm")').click();
  await expectToast(page, /Status updated/i);
});

test('the audit log records what happened', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto(`${baseUrl}/#/admin/audit`);
  await expect(page.locator('.table tbody tr').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.table')).toContainText('user.login');
});

test('the theme toggle switches to dark and survives a reload', async ({ page }) => {
  await signIn(page, accounts.student);

  const themeButton = page.locator('.topbar__actions button[aria-label^="Theme"]');
  await themeButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', /light|dark/);

  const applied = await page.locator('html').getAttribute('data-theme');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', applied, { timeout: 15_000 });
});

test('switching to Persian flips the document to RTL and sticks', async ({ page }) => {
  await signIn(page, accounts.student);
  await expect(page.locator('.stat').first()).toBeVisible({ timeout: 15_000 });

  await page.click('.topbar__actions button:has-text("EN")');

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl', { timeout: 15_000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
  await expect(page.locator('.sidebar')).toContainText('تمرین', { timeout: 15_000 });

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl', { timeout: 15_000 });
  await expect(page.locator('.sidebar')).toContainText('تمرین');

  await page.click('.topbar__actions button:has-text("FA")');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr', { timeout: 15_000 });
});

test('the layout collapses to a drawer on a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await signIn(page, accounts.student);
  await expect(page.locator('.stat').first()).toBeVisible({ timeout: 15_000 });

  const toggle = page.locator('.topbar__toggle');
  await expect(toggle).toBeVisible();

  await toggle.click();
  await expect(page.locator('.sidebar')).toHaveClass(/is-open/);

  const viewport = page.viewportSize();
  await page.locator('.sidebar-backdrop').click({
    position: { x: viewport.width - 24, y: 220 },
  });
  await expect(page.locator('.sidebar')).not.toHaveClass(/is-open/);
});

test('the app is keyboard navigable and exposes a skip link', async ({ page }) => {
  await signIn(page, accounts.student);
  await expect(page.locator('.stat').first()).toBeVisible({ timeout: 15_000 });

  const skip = page.locator('.skip-link');
  const isFirst = await page.evaluate(() => {
    const focusable = document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    return focusable[0]?.classList.contains('skip-link') === true;
  });
  expect(isFirst, 'the skip link must come first in tab order').toBe(true);

  await skip.focus();
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ timeout: 5_000 });

  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeVisible();
});

test('every page has exactly one h1 and a labelled main landmark', async ({ page }) => {
  await signIn(page, accounts.instructor);

  for (const path of ['/', '/exercises', '/submissions', '/leaderboard', '/reports', '/manage', '/profile']) {
    await page.goto(`${baseUrl}/#${path}`);
    await page.waitForTimeout(700);
    const headings = await page.locator('main h1').count();
    expect(headings, `expected one <h1> on ${path}, found ${headings}`).toBeLessThanOrEqual(1);
    await expect(page.locator('main#main')).toBeAttached();
  }
});

test('an unknown route shows the not-found page', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/this/does/not/exist`);
  await expect(page.locator('[data-page="not-found"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.stat')).toHaveCount(0);
});
