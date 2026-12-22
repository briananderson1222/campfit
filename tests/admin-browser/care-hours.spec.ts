import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('staff set care hours for chosen sessions on a phone', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"campType",category,"websiteUrl","communitySlug","directoryStatus") VALUES
      ('care-camp','care-camp','Care Camp','SUMMER_DAY','ARTS','https://arts.example/care','denver','PUBLISHED');
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
      ('care-1','care-camp','Care week 1','2027-06-07','2027-06-11','9:00 AM','3:00 PM'),
      ('care-2','care-camp','Care week 2','2027-06-14','2027-06-18','9:00 AM','3:00 PM')`);
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/auth/login?next=/admin');
    await page.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
    await page.getByPlaceholder('••••••••').fill('fixture-only');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.waitForURL('http://127.0.0.1:3198/admin');
    await page.goto('/admin/camps/care-camp#schedules');
    await page.getByRole('button', { name: 'Set care hours' }).click();
    const form = page.getByRole('form', { name: 'Care hours' });
    await expect(form).toContainText('2 of 2');
    await form.getByLabel(/Care week 2/).uncheck();
    await form.getByLabel('Late pickup until').fill('2:00 PM');
    await form.getByRole('button', { name: 'Save care hours' }).click();
    await expect(form.getByRole('alert')).toContainText('after it ends');
    await form.getByLabel('Early drop-off from').fill('8:00 AM');
    await form.getByLabel('Late pickup until').fill('6:00 PM');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await form.getByRole('button', { name: 'Save care hours' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.locator('#schedule-care-1')).toContainText('Care from 8:00 AM until 6:00 PM');
    await expect(page.locator('#schedule-care-2')).not.toContainText('Care from');
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='care-camp'`);
  }
});
