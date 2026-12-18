import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

// A 1×1 PNG.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function login(page: Page, role: string, path: string) {
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

test('provider pictures show to admins on camp pages and cards, and to no one else yet', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "ListingImageLink"(camp,url,alt,page) VALUES ('clay','https://pictures.example/clay.png','Kids at the wheel','https://arts.example/clay')
    ON CONFLICT (camp) DO UPDATE SET url=excluded.url, alt=excluded.alt`);
  const referrers: (string | undefined)[] = [];
  await page.route('https://pictures.example/**', (route) => {
    referrers.push(route.request().headers()['referer']);
    return route.fulfill({ contentType: 'image/png', body: png });
  });
  try {
    // Families: no picture, and no request for one.
    await page.goto('/c/denver/camps/clay');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByAltText('Kids at the wheel')).toHaveCount(0);
    expect((await page.request.get('/api/listing-pictures')).status()).toBe(401);
    await login(page, 'moderator', '/c/denver/camps/clay');
    await expect(page.getByAltText('Kids at the wheel')).toHaveCount(0);
    expect((await page.request.get('/api/listing-pictures')).status()).toBe(403);
    await page.context().clearCookies();

    await login(page, 'admin', '/c/denver/camps/clay');
    const hero = page.getByAltText('Kids at the wheel');
    await expect(hero).toBeVisible();
    await expect(page.getByText('Admins only').first()).toBeVisible();
    await page.goto('/c/denver');
    await expect(page.locator('.camp-card').filter({ hasText: 'Clay Explorers' }).getByAltText('Kids at the wheel')).toBeVisible();
    // The provider's site is never told which CampFit page asked.
    expect(referrers.length).toBeGreaterThan(0);
    expect(referrers.every((referrer) => !referrer)).toBe(true);
  } finally {
    await db.query(`DELETE FROM "ListingImageLink" WHERE camp='clay'`);
  }
});
