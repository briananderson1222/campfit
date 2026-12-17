import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

// A 1×1 PNG, padded past the minimum size with a trailing text chunk browsers ignore.
const png = Buffer.concat([
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ),
  Buffer.alloc(64, 0x20),
]);

test('camp cards and the camp page show the provider’s copied icon from CampFit', async ({ page }) => {
  const db = getTestPool();
  await db.query(
    `INSERT INTO "ProviderIcon"(provider,image,type,digest,source) VALUES ('arts',$1,'image/png',$2,'https://arts.example/icon.png')
     ON CONFLICT (provider) DO UPDATE SET image=excluded.image, type=excluded.type, digest=excluded.digest`,
    [png, 'a'.repeat(64)],
  );
  try {
    const providerSite: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).hostname.endsWith('arts.example')) providerSite.push(request.url());
    });
    await page.goto('/c/denver');
    const card = page.locator('.camp-card').filter({ hasText: 'Clay Explorers' });
    const icon = card.locator('img[src^="/provider-icon/arts?v=aaaaaaaaaaaa"]');
    await expect(icon).toBeVisible();
    expect(await icon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    expect(await icon.getAttribute('alt')).toBe('');
    // A provider with no icon on file shows none, and nothing is fetched from provider sites.
    await page.goto('/c/boulder');
    await expect(page.locator('.camp-card img[src^="/provider-icon/"]')).toHaveCount(0);
    await page.goto('/c/denver/camps/clay');
    await expect(page.locator('img[src^="/provider-icon/arts"]')).toBeVisible();
    // The browser never contacts the provider's site to draw a listing.
    expect(providerSite).toEqual([]);
    const response = await page.request.get('/provider-icon/arts');
    expect(response.headers()['content-type']).toBe('image/png');
    expect(response.headers()['x-content-type-options']).toBe('nosniff');
    expect((await page.request.get('/provider-icon/boulder')).status()).toBe(404);
  } finally {
    await db.query(`DELETE FROM "ProviderIcon"`);
  }
});
