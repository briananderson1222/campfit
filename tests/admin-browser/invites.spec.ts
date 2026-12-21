import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);
test.afterEach(async () => {
  await getTestPool().query(`DELETE FROM "User" WHERE id IN ('friend','google-friend');
    DELETE FROM "SavedCamp" WHERE id = 'invite-example'`);
});
test.use({ viewport: { width: 320, height: 680 } });

async function sender(page: Page) {
  await page.goto('/auth/login');
  await page.getByPlaceholder('you@example.com').fill('parent@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('**/dashboard');
  await expect(page.getByRole('main').getByText(/of 5 saves used/)).toBeVisible();
  await page.getByRole('button', { name: 'Invite a friend' }).click();
  return page.getByRole('dialog', { name: 'Invite a friend' });
}

test('invitation from Saved returns after email confirmation and rewards both families on first save', async ({ page, browser }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "SavedCamp" (id,"userId","campId",notes)
    VALUES ('invite-example','parent','print','Private family note') ON CONFLICT DO NOTHING`);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: async (data: ShareData) => {
      document.body.dataset.shared = JSON.stringify(data);
      throw new DOMException('Cancelled', 'AbortError');
    } });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value: string) => { document.body.dataset.copied = value; } } });
  });
  const dialog = await sender(page);
  const link = dialog.getByLabel('Invitation link');
  await expect(link).toHaveValue(/^http:\/\/127.0.0.1:3198\/invite\?ref=[a-f0-9-]{36}$/);
  await dialog.getByLabel('Printmaking').check();
  const url = await link.inputValue();
  expect(url).toMatch(/&camps=print$/);
  await dialog.getByRole('button', { name: 'Share invite' }).click();
  const shared = JSON.parse((await page.locator('body').getAttribute('data-shared'))!);
  expect(shared.url).toEqual(url);
  expect(JSON.stringify(shared)).not.toMatch(/@|Private|parent@campfit/);
  await expect(page.locator('body')).not.toHaveAttribute('data-copied');
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', url);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();

  const guest = await browser.newPage({ viewport: { width: 320, height: 680 } });
  try {
    await guest.goto(url);
    await expect(guest.getByRole('link', { name: 'Printmaking' })).toBeVisible();
    await expect(guest.getByText('5 extra free saves each.')).toBeVisible();
    await expect(guest.locator('main')).not.toContainText('Private');
    expect(await guest.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await guest.getByLabel('Email', { exact: true }).fill('friend@campfit.test');
    await guest.getByLabel('Password', { exact: true }).fill('fixture-only');
    const signup = guest.waitForRequest(req => req.method() === 'POST' && req.url().includes('/auth/v1/signup'));
    await guest.getByRole('button', { name: 'Create Account' }).click();
    await expect(guest.getByText('Check your email')).toBeVisible();
    const callback = new URL(new URL((await signup).url()).searchParams.get('redirect_to')!);
    expect(callback.searchParams.get('next')).toBe(new URL(url).pathname + new URL(url).search);
    callback.searchParams.set('code', 'local-confirmation');
    await guest.goto(callback.href);
    await expect(guest).toHaveURL(url);
    await expect(guest.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
    expect((await db.query('SELECT "qualifiedAt" FROM "ParentReferral" WHERE "recipientId" = $1', ['friend'])).rows)
      .toEqual([{ qualifiedAt: null }]);
    await guest.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(guest.getByRole('alert').filter({ hasText: 'unlocked 5 extra saves' })).toBeVisible();
    await guest.getByRole('link', { name: 'View saved camps' }).click();
    await expect(guest.getByRole('main').getByText('1 of 10 saves used', { exact: false })).toBeVisible();
    await page.goto('/dashboard');
    await expect(page.getByRole('main').getByText(/of 10 saves used/)).toBeVisible();
    const rewards = page.getByRole('region', { name: 'Earn more free saves' });
    await expect(rewards).toContainText('10 of 25 free saves unlocked');
    await expect(rewards).toContainText('15 free saves for you');
    expect(await rewards.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  } finally {
    await guest.close();
  }
});

test('Google invitation survives the callback and qualifies on a different camp page', async ({ page, browser }) => {
  const dialog = await sender(page);
  const link = dialog.getByLabel('Invitation link');
  await expect(link).toBeVisible();
  const guest = await browser.newPage();
  try {
    await guest.goto(await link.inputValue());
    await guest.getByRole('button', { name: 'Continue with Google' }).click();
    await expect(guest.getByRole('link', { name: 'View saved camps' })).toBeVisible();
    await guest.goto('/c/denver/camps/print');
    await guest.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(guest.getByRole('alert').filter({ hasText: 'unlocked 5 extra saves' })).toBeVisible();
    await page.goto('/dashboard');
    await expect(page.getByRole('main').getByText(/of 10 saves used/)).toBeVisible();
  } finally {
    await guest.close();
  }
});

test('guest invitations exclude unrelated parameters and offer a manual copy fallback', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await page.goto('/c/denver/compare?camps=print,paint&notes=private#private');
  await page.getByRole('button', { name: 'Invite a friend' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(dialog.getByRole('status')).toContainText('Select the link');
  await expect(dialog.getByLabel('Invitation link')).toHaveValue('http://127.0.0.1:3198/invite?camps=print%2Cpaint');
  await page.goto('/invite?ref=made-up&camps=print,print,unknown');
  await expect(page.getByRole('link', { name: 'Printmaking' })).toHaveCount(1);
  await expect(page.getByText('Some camps are no longer available.')).toBeVisible();
  await expect(page.getByText('5 extra free saves each.')).toHaveCount(0);
  await page.goto('/invite?camps=print&camps=paint');
  await expect(page.getByRole('article')).toHaveCount(0);
});

test('existing parents return to the shared camp without earning a new-account bonus', async ({ page, browser }) => {
  const dialog = await sender(page);
  const link = dialog.getByLabel('Invitation link');
  await expect(link).toBeVisible();
  const url = (await link.inputValue()) + '&camps=print';
  const guest = await browser.newPage({ viewport: { width: 320, height: 680 } });
  try {
    const response = await guest.goto(url);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    expect(response?.headers()['cache-control']).toContain('no-store');
    await expect(guest.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
    await guest.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click();
    await guest.getByRole('link', { name: 'Sign up free' }).click();
    await expect(guest).toHaveURL(url);
    const nav = guest.getByRole('navigation').first();
    await nav.getByRole('button', { name: 'Open menu' }).click();
    await nav.getByRole('link', { name: 'Sign In', exact: true }).click();
    await expect(guest.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await guest.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
    await guest.getByPlaceholder('••••••••').fill('fixture-only');
    await guest.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(guest).toHaveURL(url);
    await expect(guest.getByRole('link', { name: 'Printmaking' })).toBeVisible();
    await guest.getByRole('link', { name: 'View saved camps' }).click();
    await expect(guest.getByRole('main').getByText(/of 5 saves used/)).toBeVisible();
  } finally {
    await guest.close();
  }
});
