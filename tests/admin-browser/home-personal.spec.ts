import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// Signed-in home shortcuts on the seeded fixture: Denver (arts) and Boulder
// (Forest School) are live, and parent and moderator are separate accounts.
test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

const zip = '80302';
const changed = '80301';
const typed = 'homepage private words';

async function login(page: Page, role: string, path: string) {
  await page.context().clearCookies();
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}
const regions = (page: Page) => ({
  areas: page.getByRole('region', { name: 'Your areas' }),
  nearby: page.getByRole('region', { name: 'Nearby camps' }),
  more: page.getByRole('region', { name: 'Continue exploring' }),
});
const browserState = (page: Page) =>
  page.evaluate(() => JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }, history.state]));

// Only follows this file adds are removed, so other specs keep theirs.
async function followsAdded(run: () => Promise<void>) {
  const db = getTestPool();
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM "DirectoryFollow" WHERE "userId"='parent'`);
  try {
    await run();
  } finally {
    await db.query(`DELETE FROM "DirectoryFollow" WHERE "userId"='parent' AND NOT id::text = ANY($1::text[])`, [rows.map((r) => r.id)]);
  }
}

test.beforeEach(async ({ page }) => {
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
});

test('homepage shows personal shortcuts only to the signed-in parent', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1').first()).toBeVisible();
  for (const region of Object.values(regions(page))) await expect(region).toHaveCount(0);

  await followsAdded(async () => {
    await login(page, 'parent', '/');
    const headers = { 'sec-fetch-site': 'same-origin' };
    for (const data of [{ area: 'denver', filters: {} }, { area: 'boulder', filters: { category: 'OTHER' } }])
      expect((await page.request.post('/api/follows', { data, headers })).status()).toBe(200);
    await page.reload();
    const { areas, nearby, more } = regions(page);
    await expect(areas.locator('a[href="/c/denver"]')).toBeVisible();
    await expect(areas.locator('a[href="/c/boulder"]')).toBeVisible();
    await expect(nearby).toBeVisible();
    const followed = more.getByRole('link', { name: /Followed.*Other/ });
    await expect(followed).toBeVisible();
    await followed.click();
    await expect(page).toHaveURL(/\/c\/boulder#saved-search$/);
    await expect(page.locator('.camp-card', { hasText: 'Forest School' })).toBeVisible();

    // Another account sees none of the parent's shortcuts.
    await login(page, 'moderator', '/');
    await expect(regions(page).nearby).toBeVisible();
    await expect(regions(page).areas).toHaveCount(0);
    await expect(regions(page).more).toHaveCount(0);
  });
});

test('homepage ZIP stays in this browser for one account and can be changed and removed', async ({ page }) => {
  const leaks: string[] = [];
  const pattern = new RegExp(`(?<!\\d)(${zip}|${changed})(?!\\d)`);
  page.on('request', (request) => {
    const raw = [request.url(), request.postData() ?? '', JSON.stringify(request.headers())].join(' ');
    const decoded = raw.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (pattern.test(raw) || pattern.test(decoded)) leaks.push(request.method() + ' ' + request.url().split('?')[0]);
  });
  await login(page, 'parent', '/');
  const { nearby } = regions(page);
  await nearby.getByRole('button', { name: /home ZIP/ }).click();
  await expect(nearby).toContainText(/this browser/i);
  const input = nearby.getByLabel('Home ZIP code');
  await input.fill('99999');
  await nearby.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(nearby.getByRole('alert')).toBeVisible();
  await input.fill(zip);
  await nearby.getByRole('button', { name: 'Save', exact: true }).click();
  const near = nearby.getByRole('link', { name: new RegExp(`within .* of ${zip}`, 'i') });
  await expect(near).toBeVisible();

  // Saved for this account in local storage only: not the URL, tab storage or history.
  const stored = await page.evaluate(() => Object.entries(localStorage).filter(([, v]) => /^\d{5}$/.test(v)));
  expect(stored).toEqual([[expect.stringContaining('parent'), zip]]);
  expect(await page.evaluate(() => JSON.stringify([location.href, { ...sessionStorage }, history.state]))).not.toContain(zip);
  await page.reload();
  await expect(near).toBeVisible();
  await near.click();
  await expect(page).toHaveURL(/\/c\/colorado$/);
  await expect(page.getByRole('button', { name: /Within .* mi of/ })).toBeVisible();

  await page.goto('/');
  await nearby.getByRole('button', { name: /^Change/ }).click();
  await input.fill(changed);
  await nearby.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(nearby.getByRole('link', { name: new RegExp(`of ${changed}`) })).toBeVisible();
  await expect(nearby).not.toContainText(zip);

  // Signed out, or another account on the same browser, never sees it.
  await page.context().clearCookies();
  await page.goto('/');
  await expect(nearby).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(changed);
  await login(page, 'moderator', '/');
  await expect(nearby.getByRole('button', { name: /home ZIP/ })).toBeVisible();
  await expect(nearby).not.toContainText(changed);

  await login(page, 'parent', '/');
  await expect(nearby).toContainText(changed);
  await nearby.getByRole('button', { name: /^Remove/ }).click();
  await expect(nearby).not.toContainText(changed);
  await page.reload();
  await expect(nearby.getByRole('button', { name: /home ZIP/ })).toBeVisible();
  await expect(nearby).not.toContainText(changed);
  expect(await browserState(page)).not.toContain(changed);
  expect(leaks).toEqual([]);
});

test('homepage recent search reopens its filters without keeping typed text or following', async ({ page }) => {
  const db = getTestPool();
  const follows = async () => (await db.query(`SELECT count(*)::int AS n FROM "DirectoryFollow" WHERE "userId"='parent'`)).rows[0].n;
  const before = await follows();
  await login(page, 'parent', '/c/colorado');
  await page.getByTitle('Toggle filters').first().click();
  const arts = page.getByRole('button', { name: 'Arts & Crafts', exact: true }).first();
  await arts.click();
  await expect(arts).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Search camps', { exact: true }).fill(typed);
  await expect.poll(() => page.evaluate(() => Object.entries(sessionStorage)
    .filter(([k]) => k.includes('recent-searches')).map(([, v]) => v).join(''))).toContain('"category":"ARTS"');
  expect(await browserState(page)).not.toContain(typed);

  await page.goto('/');
  const { more } = regions(page);
  const recent = more.getByRole('link', { name: /Recent.*Arts & Crafts/ });
  await expect(recent).toBeVisible();
  await expect(page.locator('body')).not.toContainText(typed);
  await recent.click();
  await expect(page).toHaveURL(/\/c\/colorado#recent-search$/);
  await expect(page.locator('.camp-card', { hasText: 'Clay Explorers' })).toBeVisible();
  if (!(await arts.isVisible())) await page.getByTitle('Toggle filters').first().click();
  await expect(arts).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.camp-card', { hasText: 'Forest School' })).toHaveCount(0);
  await expect(page.getByLabel('Search camps', { exact: true })).toHaveValue('');
  expect(await follows()).toBe(before);

  await page.goto('/');
  await more.getByRole('button', { name: 'Clear recent' }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await expect(regions(page).nearby).toBeVisible();
  await expect(more.getByRole('link', { name: /Recent/ })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.includes('recent-searches')))).toEqual([]);
});
