import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { SUMMER_YEAR } from '../../lib/types';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

async function login(page: Page, role: string, path: string) {
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

const Y = SUMMER_YEAR;

test('a director corrects several sessions in one reviewed batch, and staff apply it', async ({ page, browser }) => {
  // Phone width: the season view, preview and receipt must work without a wide table.
  await page.setViewportSize({ width: 390, height: 844 });
  const db = getTestPool();
  const admin = await browser.newPage();
  try {
    await db.query(`
      INSERT INTO "Camp"(id,slug,name,"websiteUrl","communitySlug","campType",category,city,"directoryStatus","registrationStatus") VALUES
        ('season-a','season-a','Season Art','https://www.campfit.test/art','denver','SUMMER_DAY','ARTS','Denver','PUBLISHED','OPEN'),
        ('season-b','season-b','Season Bugs','https://www.campfit.test/bugs','denver','SUMMER_DAY','NATURE','Golden','PUBLISHED','OPEN');
      INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
        ('sa1','season-a','Art Week 1','${Y}-06-07','${Y}-06-11','9:00 AM','3:00 PM'),
        ('sa2','season-a','Art Week 2','${Y}-06-28','${Y}-07-02','9:00 AM','3:00 PM'),
        ('sa3','season-a','Art Week 3','${Y}-07-05','${Y}-07-09','9:00 AM','3:00 PM'),
        ('sb1','season-b','Bugs Week 1','${Y}-06-07','${Y}-06-11','9:00 AM','3:00 PM');
      INSERT INTO "ListingAccess"(camp,member,email,website,area,reviewer,evidence,approved)
      SELECT id,'parent','parent@campfit.test',"websiteUrl","communitySlug",'admin','https://www.campfit.test/contact',now()
      FROM "Camp" WHERE id IN ('season-a','season-b')`);

    await login(page, 'parent', '/provider');
    await page.getByRole('navigation', { name: 'Provider' }).getByRole('link', { name: 'Season' }).click();
    await expect(page.getByRole('heading', { name: 'Season ' + Y })).toBeVisible();
    await expect(page.getByText('2 listings')).toBeVisible();

    // Filter to the camp in Golden, then back to everything.
    await page.getByLabel('Location').selectOption('Golden');
    await expect(page.getByRole('region', { name: 'Season Art' })).toHaveCount(0);
    await page.getByLabel('Location').selectOption('');

    const art = page.getByRole('region', { name: 'Season Art' });
    await art.getByRole('checkbox', { name: 'Select all sessions of Season Art' }).check();
    // Keyboard: a session checkbox toggles with Space.
    const week3 = art.getByRole('checkbox', { name: /Art Week 3/ });
    await week3.focus();
    await page.keyboard.press('Space');
    await expect(week3).not.toBeChecked();
    await page.keyboard.press('Space');
    await expect(week3).toBeChecked();
    // The July 4 week stays as it is.
    await art.getByRole('button', { name: 'Leave unchanged: Art Week 2' }).click();
    await expect(page.getByText('3 selected · 1 exception')).toBeVisible();

    await page.getByRole('button', { name: 'Set details' }).click();
    await page.getByRole('checkbox', { name: 'Late pickup' }).check();
    await page.getByLabel('Late pickup until').fill('17:30');
    await page.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByRole('region', { name: 'Preview' });
    await expect(preview.getByRole('heading', { name: 'Preview' })).toBeFocused();
    await expect(preview.getByText('2 changes', { exact: true })).toBeVisible();
    await expect(preview.getByText('Unchanged:')).toBeVisible();
    await expect(preview.getByLabel('After: 5:30 PM')).toHaveCount(2);
    await expect(preview.getByLabel('Source on www.campfit.test')).toHaveValue('https://www.campfit.test/art');

    await preview.getByRole('checkbox', { name: /I represent these programs/ }).check();
    await preview.getByRole('button', { name: 'Send 2 changes for review' }).click();
    await expect(page.getByRole('heading', { name: 'Sent' })).toBeFocused();
    await expect(page.getByText('In review · 2 changes')).toBeVisible();
    // Nothing public changes until staff apply it.
    expect((await db.query(`SELECT count(*)::int AS n FROM "CampSchedule" WHERE "latePickup" IS NOT NULL AND "campId"='season-a'`)).rows[0].n).toBe(0);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('region', { name: 'Season Art' }).getByText('In review')).toBeVisible();

    await login(admin, 'admin', '/admin/changes?tab=corrections');
    await admin.getByRole('link', { name: 'Review season changes' }).click();
    await expect(admin.getByRole('heading', { name: 'Season update · Season Art' })).toBeVisible();
    await expect(admin.getByText('Unchanged: Art Week 2', { exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Apply' }).click();
    await expect(admin.getByText(/Decided · applied/)).toBeVisible();
    const { rows } = await db.query(`SELECT id,"latePickup" FROM "CampSchedule" WHERE "campId"='season-a' ORDER BY id`);
    expect(rows).toEqual([
      { id: 'sa1', latePickup: '5:30 PM' },
      { id: 'sa2', latePickup: null },
      { id: 'sa3', latePickup: '5:30 PM' },
    ]);

    await page.reload();
    await expect(page.getByRole('region', { name: 'Season Art' }).getByText(/Applied/)).toBeVisible();

    // Insights: no collection ran, so the period reads as not enough data, and a missing detail links to its fix.
    await page.getByRole('navigation', { name: 'Provider' }).getByRole('link', { name: 'Insights' }).click();
    await expect(page.getByRole('heading', { name: 'Insights' })).toBeVisible();
    await expect(page.getByText('Not enough data yet for this period.')).toBeVisible();
    await page.getByRole('link', { name: /Official link/ }).first().click();
    await expect(page).toHaveURL(/\/provider\/season\?camp=season-[ab]&missing=link/);
    await expect(page.getByLabel('Missing')).toHaveValue('link');
  } finally {
    await admin.close();
    await db.query(`DELETE FROM "Camp" WHERE id IN ('season-a','season-b')`);
  }
});

test('season and insights stay hidden from accounts outside the pilot', async ({ page }) => {
  await login(page, 'moderator', '/provider');
  await expect(page.getByRole('navigation', { name: 'Provider' })).toHaveCount(0);
  expect((await page.goto('/provider/season'))?.status()).toBe(404);
  expect((await page.goto('/provider/insights'))?.status()).toBe(404);
});
