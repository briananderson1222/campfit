import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { readFileSync } from 'node:fs';
import type { TrackedRepair } from '../../lib/admin/catalog-venues';

const { repairs }: { repairs: TrackedRepair[] } = JSON.parse(readFileSync('data/venue-repairs/denver-2027.json', 'utf8'));

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('catalog venue approval shows the source and fills only blank fields on mobile', async ({ page }) => {
  const db = getTestPool();
  const r = repairs.find(r => r.slug === 'fussbally')!;
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","campType",category,city,address)
      VALUES ('pf-venue',$1,'Fixture Soccer','denver',$2,'SUMMER_DAY','SPORTS',$3,$4)`, [r.slug, r.url, r.city, r.address]);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/admin');
    await page.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
    await page.getByPlaceholder('••••••••').fill('fixture-only');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('link', { name: 'Review catalog findings' }).click();
    await expect(page).toHaveURL(/\/admin\/source-checks#catalog$/);
    const catalog = page.locator('#catalog');
    await expect(catalog).toHaveAttribute('open', '');
    await catalog.getByRole('button', { name: /^Reviewed venues/ }).click();
    const row = catalog.locator('[data-catalog-kind="correction"]').filter({ hasText: 'Fixture Soccer' });
    await expect(row.getByRole('link', { name: /Source/ })).toHaveAttribute('href', r.source);
    await expect(row.getByRole('table')).toContainText(r.zip);
    await expect(row.getByRole('table')).not.toContainText('Address');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await row.getByRole('button', { name: /Fill missing venue details/ }).click();
    await expect(row).toHaveCount(0);
    const result = await db.query(`SELECT address,state,zip FROM "Camp" WHERE id='pf-venue'`);
    expect(result.rows[0]).toEqual({ address: r.address, state: r.state, zip: r.zip });
    const log = await db.query(`SELECT "fieldName" FROM "CampChangeLog" WHERE "campId"='pf-venue' ORDER BY 1`);
    expect(log.rows.map(r => r.fieldName)).toEqual(['state', 'zip']);
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='pf-venue'`);
  }
});
