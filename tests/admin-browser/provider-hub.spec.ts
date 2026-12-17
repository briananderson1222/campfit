import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { SUMMER_WEEKS } from '../../lib/types';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);
async function login(page: Page, role: string, path: string) {
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

test('provider hub suggests matches and keeps additions, feedback and rechecks in staff review', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 730 });
  const db = getTestPool();
  const admin = await browser.newPage();
  try {
    await db.query(`INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,city) VALUES
      ('hub','hub','Provider Arts','https://www.campfit.test/camps','denver','SUMMER_DAY','ARTS','Denver');
      INSERT INTO "CrawlRun"(id) VALUES ('hub-run');
      INSERT INTO "CampChangeProposal"(id,"campId","crawlRunId","sourceUrl","proposedChanges","overallConfidence","extractionModel","reviewerNotes") VALUES
      ('hub-proposal','hub','hub-run','https://www.campfit.test/camps','{"city":{"old":"Denver","new":"Arvada","mode":"update","excerpt":"Staff excerpt"}}',0.9,'fixture','Private reviewer note')`);
    await page.goto('/contact');
    await page.getByRole('link', { name: 'Add or manage a camp' }).first().click();
    await expect(page.getByRole('heading', { name: 'Start with your work email' })).toBeVisible();
    await login(page, 'parent', '/provider');
    await expect(page.getByText('Matches your email domain')).toBeVisible();
    await page.getByLabel('Search listings').fill('arts.example');
    await expect(page.getByText('Clay Explorers', { exact: true })).toBeVisible();
    await page.getByLabel('Search listings').clear();
    for (const [key, value] of Object.entries({
      organization: 'Mountain school',
      camp: 'New winter camp',
      city: 'Golden',
      season: 'Winter 2027',
      hours: 'Pickup at 5 PM',
      website: 'https://mountain.test/winter',
    }))
      await page.locator(`input[name="${key}"]`).fill(value);
    await page.getByLabel(/I represent/).check();
    await page.getByRole('button', { name: 'Send camp for review' }).click();
    await expect(page.getByText(/Request received/)).toBeVisible();
    await page.getByRole('link', { name: /Provider Arts/ }).click();
    await expect(page.getByText(/email domain matches/)).toBeVisible();
    await expect(page.getByText('Arvada')).toHaveCount(0);
    await page.getByLabel(/I represent/).check();
    await page.getByRole('button', { name: 'Request listing access' }).click();
    await expect(page.getByText(/awaiting review/)).toBeVisible();
    await login(admin, 'admin', '/admin/inbox');
    await expect(admin.getByText(/New winter camp/)).toBeVisible();
    const request = admin.locator('form').filter({ hasText: 'Provider Arts' });
    await request.getByLabel(/Official page/).fill('https://www.campfit.test/contact');
    await request.getByRole('checkbox').check();
    await request.getByText('Approve representative').click();
    await expect(request.getByText('Revoke access')).toBeVisible();
    const response = await page.reload();
    expect(response?.headers()['referrer-policy']).toBe('same-origin');
    const html = await response!.text();
    expect(html).not.toContain('Staff excerpt');
    expect(html).not.toContain('Private reviewer note');
    await expect(page.getByText('Arvada', { exact: true })).toBeVisible();
    await page.getByLabel(/How do the details/).selectOption('Needs a correction');
    await page.getByLabel(/Feedback \(/).fill('We moved to Lakewood');
    await page.locator('form').filter({ hasText: 'Send feedback' }).getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Send feedback' }).click();
    await expect(page.getByText('Feedback sent for review.')).toBeVisible();
    await page.getByLabel(/What changed on your website/).fill('Updated tuition for July');
    await page.getByLabel(/want staff to check/).check();
    await page.getByRole('button', { name: 'Request recheck' }).click();
    await expect(page.getByText(/A recheck was requested/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await admin.goto('/admin/review?tab=reports');
    await expect(admin.getByText('Review website recheck request')).toBeVisible();
    await admin.getByText('Check proposed changes', { exact: true }).click();
    await expect(admin.getByText(/We moved to Lakewood/)).toBeVisible();
    expect((await db.query(`SELECT city FROM "Camp" WHERE id='hub' OR name='New winter camp'`)).rows).toEqual(
      [{ city: 'Denver' }],
    );
  } finally {
    await admin.close();
    await db.query(
      `DELETE FROM "Camp" WHERE id='hub'; DELETE FROM "CrawlRun" WHERE id='hub-run'; DELETE FROM "PrivateRequest" WHERE message LIKE '%New winter camp%'`,
    );
  }
});

test('aftercare search links to the matching session on local and statewide calendars', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 750 });
  const db = getTestPool();
  try {
    await db.query(
      `INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,city) VALUES ('late','late','Late Studio','https://late.test/','denver','SUMMER_DAY','ARTS','Denver')`,
    );
    await db.query(
      `INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","endTime","latePickup") VALUES
      ('regular','late','Regular program',$1,$2,'6 PM',null),('care','late','Afternoon club',$1,$2,'4 PM','5:30 PM')`,
      [SUMMER_WEEKS[1].start, SUMMER_WEEKS[1].end],
    );
    for (const path of ['/c/denver', '/c/denver/calendar', '/c/colorado', '/c/colorado/calendar']) {
      await page.goto(path);
      await page.getByTitle('Toggle filters').click();
      const filter = page.getByRole('combobox', { name: 'Aftercare' });
      await filter.selectOption('5:30 PM');
      await expect(page.getByText('Late Studio', { exact: true }).first()).toBeVisible();
      if (path.endsWith('calendar'))
        await expect(page.locator('a[href$="#session-care"]').first()).toBeVisible();
      else await expect(page.getByText('Aftercare until 5:30 PM', { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await filter.selectOption('6:00 PM');
      await expect(page.getByText('Late Studio', { exact: true })).toHaveCount(0);
    }
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='late'`);
  }
});

test('staff can see dated source notes on matching provider leads without approving them', async ({
  page,
}) => {
  const db = getTestPool();
  try {
    await db.query(`INSERT INTO "ProviderCandidate" (id,name,"normalizedName","websiteUrl","sourceKey","sourceLabel","retrievedAt")
    VALUES ('hub-lead','SNÖBAHN','snobahn','https://snobahn.com/summer-camps-2027/','denver-camp-programs','Programs',now())`);
    await login(page, 'admin', '/admin/directory?tab=providers&community=denver');
    await expect(page.getByText('AI source review · December 16, 2026')).toBeVisible();
    await expect(page.getByText(/Optional care runs 4–5 PM/)).toBeVisible();
    expect(
      (await db.query(`SELECT status FROM "ProviderCandidate" WHERE id='hub-lead'`)).rows[0].status,
    ).toBe('PENDING');
  } finally {
    await db.query(`DELETE FROM "ProviderCandidate" WHERE id='hub-lead'`);
  }
});
