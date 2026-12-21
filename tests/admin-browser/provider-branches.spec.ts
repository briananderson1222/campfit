import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('a mobile admin creates a local branch without copying the original camp or its regional links', async ({ page }) => {
  const db = getTestPool();
  const domain = 'branches.example';
  await page.setViewportSize({ width: 375, height: 812 });
  try {
    await db.query(`INSERT INTO "Provider" (id, slug, name, "communitySlug", domain, "websiteUrl", "crawlRootUrl")
      VALUES ('branch-source', 'branch-source', 'Branch Academy', 'denver', $1,
              'https://branches.example/denver', 'https://branches.example/denver/schedule')`, [domain]);
    await page.goto('/auth/login?next=/admin/providers/branch-source');
    await page.getByPlaceholder('you@example.com').fill('admin@campfit.test');
    await page.getByPlaceholder('••••••••').fill('fixture-only');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('link', { name: 'Add branch' }).click();
    const area = page.getByLabel('Community', { exact: true });
    await expect(area).toHaveValue('');
    await expect(area.locator('option[value="denver"]')).toHaveCount(0);
    await area.selectOption('austin');
    const website = page.getByLabel(/Website URL/);
    await expect(website).toHaveValue('');
    await expect(page.getByLabel('Crawl Root URL')).toHaveValue('');
    const submit = page.getByRole('button', { name: /Create Austin.*branch/ });
    await website.fill('https://unrelated.example/');
    await expect(submit).toBeDisabled();
    await website.fill('https://www.branches.example/austin');
    await submit.click();
    const branches = page.locator('[aria-label="Community branches"]');
    await expect(branches.getByRole('link', { name: /Denver/ })).toBeVisible();
    const { rows } = await db.query(`SELECT id, "communitySlug", "websiteUrl", "crawlRootUrl"
      FROM "Provider" WHERE domain=$1 ORDER BY "communitySlug"`, [domain]);
    expect(rows).toMatchObject([
      { communitySlug: 'austin', websiteUrl: 'https://www.branches.example/austin', crawlRootUrl: null },
      { communitySlug: 'denver', websiteUrl: 'https://branches.example/denver', crawlRootUrl: 'https://branches.example/denver/schedule' },
    ]);
    await branches.getByRole('link', { name: /Denver/ }).click();
    await expect(branches.getByRole('link', { name: /Austin/ })).toHaveAttribute('href', '/admin/providers/' + rows[0].id);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  } finally {
    await db.query(`DELETE FROM "Provider" WHERE domain=$1`, [domain]);
  }
});
