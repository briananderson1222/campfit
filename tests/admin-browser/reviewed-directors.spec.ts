import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { readFileSync } from 'node:fs';
import type { ReviewedStaffing } from '../../lib/staffing';
import { denverDate } from '../../lib/types';

const reviewed: ReviewedStaffing[] = JSON.parse(readFileSync('data/staffing/reviewed.json', 'utf8'));

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('reviewed director stays out of family pages and can be confirmed from the staff list', async ({ page }) => {
  const record = reviewed.find(r => r.director && r.ratio)!;
  const camp = { slug: record.slugs[0], websiteUrl: record.websiteUrl };
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category)
    VALUES ('director-test',$1,'Fixture Camp','denver',$2,'PUBLISHED','SUMMER_DAY','SPORTS')`, [camp.slug, camp.websiteUrl]);
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    const url = '/c/denver/camps/' + camp.slug;
    await page.goto(url);
    const card = page.getByTestId('camp-staff');
    expect(await page.content()).not.toContain(record.director);
    const expires = new Date(record.checkedOn);
    expires.setUTCFullYear(expires.getUTCFullYear() + 1);
    if (record.checkedOn > denverDate() || denverDate() > expires.toISOString().slice(0, 10)) {
      await expect(card).toHaveCount(0);
      return;
    }
    await card.locator('summary').click();
    await expect(card).toContainText(record.ratio!);
    await expect(card.getByRole('link', { name: new URL(record.source).hostname.replace(/^www\./, '') })).toHaveAttribute('href', record.source);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto('/auth/login?next=/admin/staff');
    await page.getByPlaceholder('you@example.com').fill('admin@campfit.test');
    await page.getByPlaceholder('••••••••').fill('fixture-only');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByText(/Directors to review/).click();
    await page.getByRole('link', { name: /Fixture Camp/ }).click();
    const lead = page.getByTestId('staffing-lead');
    await expect(lead).toContainText(record.director!);
    await lead.getByRole('button', { name: 'Add to staff' }).click();
    await expect(lead).toContainText('On staff');
    await page.goto('/admin/staff');
    await expect(page.getByText(/Directors to review/)).toHaveCount(0);
    await page.goto(url);
    expect(await page.content()).not.toContain(record.director);
  } finally {
    await db.query(`DELETE FROM "Person" WHERE id IN (SELECT "personId" FROM "CampPersonRole" WHERE "campId"='director-test');
      DELETE FROM "Camp" WHERE id='director-test'`);
  }
});
