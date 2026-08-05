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
  await page.goto(`${baseUrl}/#/login`);
  await page.waitForSelector('#email');
  await page.fill('#email', account.email);
  await page.fill('#password', account.password || PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar')).toBeVisible({ timeout: 15_000 });
}

test('a visitor lands on the marketing page, not a password box', async ({ page }) => {
  await page.goto(`${baseUrl}/`);
  await page.waitForSelector('body[data-app-ready="true"]', { timeout: 20_000 });

  await expect(page.locator('.landing__title')).toBeVisible();
  await expect(page.locator('.sidebar')).toBeHidden();
});

test('the landing counters come from the server, not from a literal', async ({ page }) => {
  await page.goto(`${baseUrl}/`);
  await expect(page.locator('.landing__stat-value').first()).toBeVisible({ timeout: 20_000 });

  const values = await page.locator('.landing__stat-value').allTextContents();
  expect(values.length).toBe(4);

  const checks = Number(values[1]);
  expect(checks, 'the check count should be the real catalogue size').toBeGreaterThan(50);

  const catalogueSize = await page.evaluate(async () => {
    const response = await fetch('/api/meta');
    const payload = await response.json();
    return payload.data.assertionKinds.length;
  });
  expect(checks).toBe(catalogueSize);
});

test('a signed-in user gets the dashboard at the same URL', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/`);

  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('.landing__title')).toHaveCount(0);
});

test('an administrator changes a setting and it survives a reload', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto(`${baseUrl}/#/admin/settings`);
  await expect(page.locator('.settings__judge').first()).toBeVisible({ timeout: 20_000 });

  const save = page.locator('.page-header__actions button').filter({ hasText: /Save|ذخیره/ });
  await expect(save, 'a clean form has nothing to save').toBeDisabled();

  const siteName = page.locator('.card input[type="text"]').first();
  await siteName.fill('KN Web Lab');
  await expect(save, 'a changed form becomes saveable').toBeEnabled();
  await save.click();

  await expect(page.locator('.toast--success').filter({ hasText: /Saved|ذخیره شد/ }))
    .toBeVisible({ timeout: 15_000 });
  await expect(save).toBeDisabled({ timeout: 10_000 });

  await page.reload();
  await expect(page.locator('.settings__judge').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.card input[type="text"]').first()).toHaveValue('KN Web Lab');
});

test('the judge switches are built from the server registry', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto(`${baseUrl}/#/admin/settings`);
  await expect(page.locator('.settings__judge').first()).toBeVisible({ timeout: 20_000 });

  const rendered = await page.locator('.settings__judge').count();
  const fromServer = await page.evaluate(async () => {
    const response = await fetch('/api/meta');
    const payload = await response.json();
    return payload.data.judges.length;
  });

  expect(rendered).toBe(fromServer);
  await expect(page.locator('.settings__judge .badge--danger').first()).toBeVisible();
});

test('a student cannot reach the settings page', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/admin/settings`);
  await page.waitForTimeout(800);

  await expect(page.locator('.settings__judge')).toHaveCount(0);
  expect(page.url()).toContain('/forbidden');
});

test('the gradebook renders a real table with a blank for missing work', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/gradebook`);
  await expect(page.locator('.gradebook__table')).toBeVisible({ timeout: 20_000 });

  const rows = page.locator('.gradebook__table tbody tr');
  await expect(rows).toHaveCount(2);

  await expect(page.locator('.gradebook__cell--empty').first(),
    'a student with no submission must show a blank, not a zero').toBeVisible();
});

test('switching missing-as-zero changes the average, and says so in the URL', async ({ page }) => {
  await signIn(page, accounts.instructor);
  await page.goto(`${baseUrl}/#/gradebook`);
  await expect(page.locator('.gradebook__table')).toBeVisible({ timeout: 20_000 });

  const blankAverages = await page.locator('.gradebook__average').allTextContents();

  await page.locator('.segmented__option').last().click();
  await expect(page.locator('.gradebook__table')).toBeVisible({ timeout: 20_000 });
  expect(page.url()).toContain('missing=zero');

  const zeroAverages = await page.locator('.gradebook__average').allTextContents();
  expect(zeroAverages, 'treating a blank as zero must change somebody’s average')
    .not.toEqual(blankAverages);
});

test('a student cannot reach the gradebook', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/gradebook`);
  await page.waitForTimeout(800);

  await expect(page.locator('.gradebook__table')).toHaveCount(0);
  expect(page.url()).toContain('/forbidden');
});

test('the fleet panel reports the queue counts the API actually returns', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto(`${baseUrl}/#/admin/judge`);
  await expect(page.locator('.stat').first()).toBeVisible({ timeout: 20_000 });

  const tiles = await page.locator('.stat__value').allTextContents();
  expect(tiles.length).toBe(6);

  const expected = await page.evaluate(async () => {
    const refreshed = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const token = (await refreshed.json()).data.accessToken;

    const response = await fetch('/api/judge/status', {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'same-origin',
    });
    const payload = await response.json();
    const byStatus = payload.data.queue.byStatus || {};
    return {
      queued: (byStatus.queued || 0) + (byStatus.claimed || 0),
      hasByStatus: Object.prototype.hasOwnProperty.call(payload.data.queue, 'byStatus'),
    };
  });

  expect(expected.hasByStatus, 'queueStats() must keep nesting counts under byStatus').toBe(true);

  const toLatin = (text) => text.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[^\d]/g, '');
  expect(Number(toLatin(tiles[2]))).toBe(expected.queued);

  for (const value of tiles) {
    expect(value.trim(), 'a fleet tile rendered something that is not a count').toMatch(/^[\d,٬۰-۹]+$/);
  }
});

test('an empty fleet says what to do about it', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto(`${baseUrl}/#/admin/judge`);
  await expect(page.locator('.stat').first()).toBeVisible({ timeout: 20_000 });

  await expect(page.locator('.empty').first()).toBeVisible();
  await expect(page.locator('.alert--warning')).toBeVisible();
});

function projectZip() {
  const { createZip } = require('../../src/lib/archive/zip');
  return createZip({
    'index.html': '<!DOCTYPE html><html lang="fa"><head><meta charset="UTF-8"><title>p</title></head>'
      + '<body><h1 id="title">پروژهٔ من</h1></body></html>',
    'styles.css': 'body { margin: 2rem; }',
    'app.js': "console.log('ready');",
  });
}

test('a student uploads a project through the browser and it is graded', async ({ page }) => {
  await signIn(page, accounts.student);

  await page.goto(`${baseUrl}/#/submissions`);
  await page.waitForSelector('.table tbody tr, .empty', { timeout: 20_000 });
  const before = await page.locator('.table tbody tr').filter({ hasText: /Final Project/ }).count();

  await page.goto(`${baseUrl}/#/exercises/final-project`);

  const drop = page.locator('.uploader__drop');
  await expect(drop).toBeVisible({ timeout: 20_000 });

  await page.locator('.uploader input[type="file"]').setInputFiles({
    name: 'project.zip',
    mimeType: 'application/zip',
    buffer: projectZip(),
  });

  await expect(page.locator('.uploader__file-name')).toHaveText('project.zip', { timeout: 20_000 });
  await expect(page.locator('.uploader__entries li')).toHaveCount(3);

  await page.locator('button', { hasText: /Submit a project|ارسال پروژه/ }).click();

  await expect(page.locator('.results__summary')).toBeVisible({ timeout: 20_000 });

  await page.goto(`${baseUrl}/#/submissions`);
  const rows = page.locator('.table tbody tr').filter({ hasText: /Final Project/ });
  await expect(rows).toHaveCount(before + 1, { timeout: 20_000 });
});

test('an oversized file is refused before it is sent', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/exercises/final-project`);
  await expect(page.locator('.uploader__drop')).toBeVisible({ timeout: 20_000 });

  const limit = await page.evaluate(async () => {
    const response = await fetch('/api/meta');
    return (await response.json()).data.limits.maxUploadBytes;
  });

  await page.locator('.uploader input[type="file"]').setInputFiles({
    name: 'huge.zip',
    mimeType: 'application/zip',
    buffer: Buffer.alloc(limit + 1),
  });

  await expect(page.locator('.toast--error')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.uploader__drop')).toBeVisible();
});

test('a file that is not an archive is refused', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/exercises/final-project`);
  await expect(page.locator('.uploader__drop')).toBeVisible({ timeout: 20_000 });

  await page.locator('.uploader input[type="file"]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('this is not a project'),
  });

  await expect(page.locator('.toast--error')).toBeVisible({ timeout: 15_000 });
});
