import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(async () => {
  await assertTestDatabase();
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (
      id, slug, name, "communitySlug", "campType", category, "websiteUrl",
      city, description, "directoryStatus", "registrationStatus",
      "registrationOpenDate", "registrationOpenTime"
    ) VALUES
      ('guide-zoo', 'denver-zoo', 'Denver Zoo', 'denver', 'SUMMER_DAY', 'NATURE',
       'https://denverzoo.org/safari-camps/', 'Denver', 'Zoo summer camp.',
       'PUBLISHED', 'COMING_SOON', '2027-01-13', '9:00 AM'),
      ('guide-past', 'neighborhood-art-studio', 'Neighborhood Art Studio', 'denver', 'SUMMER_DAY', 'ARTS',
       'https://neighborhoodartstudio.com/summer-camps', 'Denver', 'Art camp.',
       'PUBLISHED', 'OPEN', '2026-01-01', NULL),
      ('guide-draft', 'bluff-lake-camp', 'Bluff Lake Draft', 'denver', 'SUMMER_DAY', 'NATURE',
       'https://www.blufflake.org/camp-1', 'Denver', 'Unpublished camp.',
       'DRAFT', 'COMING_SOON', '2027-01-08', '10:00 AM')
    ON CONFLICT (id) DO NOTHING
  `);
});

test.afterAll(async () => {
  await getTestPool().query(
    `DELETE FROM "Camp" WHERE id IN ('guide-zoo', 'guide-past', 'guide-draft')`,
  );
  await closeTestPool();
});

test('guide pages render cleanly at 320px in light and dark mode with accessible tables and live openings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 620 });

  // Unobtrusive link on Denver community page and footer link both reach /guides.
  await page.goto('/c/denver');
  const directoryGuides = page.locator('main').getByRole('link', { name: 'Denver parent guides', exact: true });
  await expect(directoryGuides).toBeVisible();
  await expect(page.locator('footer').getByRole('link', { name: 'Guides', exact: true })).toBeVisible();

  await directoryGuides.click();
  await expect(page).toHaveURL(/\/guides$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Parent guides');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    '/guides no sideways scroll at 320px',
  ).toBe(true);
  await expect(page.locator('ins.adsbygoogle')).toHaveCount(0);

  // Full-workday guide at 320px
  await page.getByRole('link', { name: /Denver summer camps that cover a full workday/i }).click();
  await expect(page).toHaveURL(/\/guides\/denver-full-workday-camps$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('cover a full workday');
  await expect(page.locator('table caption')).toBeVisible();
  expect(await page.locator('table thead th[scope="col"]').count()).toBe(5);
  expect(await page.locator('table tbody th[scope="row"]').count()).toBe(9);
  // The cost stays on a phone screen, with ages and registration folded in.
  await expect(page.getByRole('cell', { name: /\$960/ })).toContainText('Open');
  expect(await page.locator('table').evaluate((t) => t.scrollWidth <= t.parentElement!.clientWidth)).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'workday guide no sideways scroll at 320px',
  ).toBe(true);
  await expect(page.locator('ins.adsbygoogle')).toHaveCount(0);

  // Dark mode check on workday guide
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'workday guide dark mode no sideways scroll at 320px',
  ).toBe(true);

  // January registration guide at 320px (live DB rows)
  await page.goto('/guides/january-camp-registration');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('January 2027');
  await expect(page.locator('table caption')).toBeVisible();
  expect(await page.locator('table thead th[scope="col"]').count()).toBe(3);
  await expect(page.getByRole('link', { name: 'Denver Zoo' })).toBeVisible();
  await expect(page.locator('table')).toContainText('9 AM MT');
  await expect(page.locator('table')).toContainText('Opened');
  await expect(page.locator('table')).not.toContainText('Upcoming');
  await expect(page.locator('table')).not.toContainText('Bluff Lake Draft');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'january guide no sideways scroll at 320px',
  ).toBe(true);
  await expect(page.locator('ins.adsbygoogle')).toHaveCount(0);
});
