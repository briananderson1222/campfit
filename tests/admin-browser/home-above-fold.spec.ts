import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool } from '../integration/test-db';

// The home page on short and near-square screens: the search, near me and
// every state shortcut start above the fold, nothing scrolls sideways, and a
// resize keeps what the parent typed and where focus is. Viewport sizes only;
// the page never asks which device it is on.
test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);
test.beforeEach(async ({ page }) => {
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
});

const fold = async (page: Page) => {
  const height = page.viewportSize()!.height;
  const search = await page.getByLabel('Search your city').boundingBox();
  const nearMe = await page.getByRole('button', { name: 'Camps near my location' }).boundingBox();
  expect(search && nearMe).toBeTruthy();
  // The search sits in the top 40% of the screen, and it and near me are wholly visible.
  expect(search!.y).toBeLessThanOrEqual(height * 0.4);
  expect(search!.y + search!.height).toBeLessThanOrEqual(height);
  expect(nearMe!.y + nearMe!.height).toBeLessThanOrEqual(height);
  // Several states: every state tile. One state (the usual fixture): its "All <state>" shortcut. Never zero.
  const tiles = page.getByRole('navigation', { name: 'States' }).getByRole('link');
  const states = await tiles.count() ? tiles : page.getByRole('link', { name: /^All / }).first();
  expect(await states.count()).toBeGreaterThan(0);
  for (const tile of await states.all()) {
    const box = await tile.boundingBox();
    expect(box!.y + box!.height, await tile.textContent() ?? '').toBeLessThanOrEqual(height);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // State tiles share one row and keep every name whole (pilot-directories.spec.ts checks the 320 px case with three states).
  if (await tiles.count() > 1) {
    const tops = await tiles.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
    expect(new Set(tops).size, 'state tiles on one line').toBe(1);
    for (const tile of await tiles.all())
      expect(await tile.evaluate((t) => [...t.children].every((c) => c.scrollWidth <= t.clientWidth))).toBe(true);
  }
};

for (const size of [{ width: 1366, height: 768 }, { width: 750, height: 650 }, { width: 375, height: 620 }, { width: 700, height: 720 }]) {
  test(`search, near me and state shortcuts start above the fold at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/');
    await fold(page);
  });
}

test('no sideways scroll at 320 px, and a resize keeps the typed search and its focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const search = page.getByLabel('Search your city');
  await search.fill('Boul');
  for (const size of [{ width: 1366, height: 768 }, { width: 375, height: 620 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    await expect(search).toHaveValue('Boul');
    await expect(search).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('the campaign keeps search visible and links to a no-card preview from local directories', async ({ page }) => {
  await page.route('**/api/stripe/status', route => route.fulfill({ json: {
    premium: false, source: 'free', offers: [], canCheckout: false, previewPhase: 'upcoming',
  } }));
  await page.setViewportSize({ width: 375, height: 620 });
  await page.goto('/');
  const preview = page.getByRole('link', { name: /Premium free Jan 1/ });
  await expect(preview).toBeVisible();
  await fold(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto('/c/denver?utm_campaign=registration_2027&utm_source=pta&utm_medium=email');
  await expect(preview).toBeVisible();
  await preview.click();
  await expect(page.locator('#premium-preview')).toBeVisible();
  await expect(page.getByRole('button', { name: /checkout|subscribe|pay now/i })).toHaveCount(0);
});
