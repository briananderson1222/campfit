import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

// Key directory actions and the first camp stay above the fold from a narrow
// phone through a square and a wide-short window. Resizing keeps the query,
// sort and open state; layout follows width and height only.
const sizes = [
  { width: 320, height: 620, top: 330 },
  { width: 375, height: 620, top: 320 },
  { width: 540, height: 720, top: 320 },
  { width: 720, height: 720, top: 300 },
  { width: 750, height: 650, top: 300 },
  { width: 1114, height: 705, top: 290 },
  { width: 1366, height: 768, top: 290 },
];

async function check(page: Page, size: { width: number; height: number; top: number }, query: string) {
  await page.setViewportSize(size);
  const label = `${size.width}x${size.height}`;
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ' no horizontal scroll').toBe(true);
  for (const name of ['Change area', 'Summer calendar', 'Multiple cities', 'Camps near my location'])
    await expect(page.getByRole('link', { name, exact: true }).or(page.getByRole('button', { name, exact: true })), label + ' ' + name).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search camps' })).toHaveValue(query);
  await expect(page.getByRole('button', { name: 'Toggle filters' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear all filters' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Follow Denver' })).toBeVisible();
  // Count and Sort share a line at every width.
  const count = (await page.getByRole('heading', { level: 2, name: /camps? found/ }).boundingBox())!;
  const sort = (await page.getByRole('combobox', { name: 'Sort camps' }).boundingBox())!;
  expect(Math.abs((count.y + count.height / 2) - (sort.y + sort.height / 2)), label + ' count beside sort').toBeLessThan(12);
  await expect(page.getByRole('combobox', { name: 'Sort camps' })).toHaveValue('name');
  await expect(page.locator('summary').filter({ hasText: 'How we check dates' })).toBeVisible();
  const first = page.locator('.camp-card').first();
  await expect(first).toBeVisible();
  const box = (await first.boundingBox())!;
  expect(box.y, label + ' first camp top').toBeLessThanOrEqual(size.top);
  // The review link inside the closed disclosure is not a visible toolbar action.
  for (const name of ['Change area', 'Multiple cities', 'Summer calendar']) {
    const rect = await page.getByRole('link', { name, exact: true }).boundingBox();
    expect(rect?.height, label + ' ' + name).toBeGreaterThanOrEqual(44);
  }
  const dates = await page.locator('summary').filter({ hasText: 'How we check dates' }).boundingBox();
  expect(dates?.height, label + ' date disclosure').toBeGreaterThanOrEqual(36);
}

test('directory actions and first camp stay above the fold across narrow, square and wide windows', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 620 });
  await page.goto('/c/denver');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Denver area camps');
  const search = page.getByRole('searchbox', { name: 'Search camps' });
  await search.fill('a');
  await page.getByRole('combobox', { name: 'Sort camps' }).selectOption('name');
  await expect(page.locator('.camp-card').first()).toBeVisible();
  const names = await page.locator('.camp-card h3').allTextContents();
  // The search matched real camps, sorted by name.
  expect(names.length).toBeGreaterThan(1);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
  // Narrow → square → wide → back to narrow: same query, sort and order.
  for (const size of [...sizes, sizes[0]]) await check(page, size, 'a');
  expect(await page.locator('.camp-card h3').allTextContents()).toEqual(names);
  // Open filters survive a resize too, and Escape still closes them.
  await page.getByRole('button', { name: 'Toggle filters' }).click();
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.getByRole('combobox', { name: 'Session dates' })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 620 });
  await expect(page.getByRole('combobox', { name: 'Session dates' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: 'Session dates' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit search and filters' })).toBeFocused();
});
