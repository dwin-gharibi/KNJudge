const { test, expect } = require('@playwright/test');
const { startServer, stopServer, PASSWORD, openWorkspaceFile } = require('./harness');
let baseUrl; let accounts;
test.beforeAll(async () => { const s = await startServer(); baseUrl = s.baseUrl; accounts = s.accounts; });
test.afterAll(async () => { await stopServer(); });

async function signIn(page, account) {
  await page.goto(`${baseUrl}/#/login`);
  await page.waitForSelector('#email');
  await page.fill('#email', account.email);
  await page.fill('#password', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.sidebar', { state: 'attached' });
}

test('the console panel shows the student own console output', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15000 });
  await openWorkspaceFile(page, 'app.js');
  await page.locator('.editor__input').fill("console.log('hello from the student', {a:1});\nconsole.error('boom');");
  await page.locator('.console__summary').click();
  await expect(page.locator('.console__line--log')).toContainText('hello from the student', { timeout: 15000 });
  await expect(page.locator('.console__line--log')).toContainText('{"a":1}');
  await expect(page.locator('.console__line--error')).toContainText('boom');
});

test('picking an element in the preview reports its selector', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto(`${baseUrl}/#/solve/click-counter`);
  await expect(page.locator('.editor__input')).toBeVisible({ timeout: 15000 });
  await page.locator('.editor__input').fill('<div id="app"><button class="go">Hi</button></div>');
  await page.waitForTimeout(2000);
  await page.locator('button[aria-label*="Pick an element"]').click();
  const stage = page.frameLocator('iframe.preview__frame').frameLocator('#stage');
  await stage.locator('button.go').waitFor({ state: 'visible', timeout: 10000 });
  await stage.locator('button.go').click();
  await expect(page.locator(".toast--success", { hasText: "button.go" })).toBeVisible({ timeout: 10000 });
});
