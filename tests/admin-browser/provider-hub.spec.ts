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
    await login(admin, 'admin', '/admin');
    const attention = admin.getByRole('region', { name: /Provider requests/ });
    await expect(attention.getByRole('link', { name: /Access requests/ })).toBeVisible();
    await attention.getByRole('link', { name: /New camp requests/ }).click();
    await expect(admin.getByText(/New winter camp/)).toBeVisible();
    await admin.getByRole('link', { name: 'Show all private requests' }).click();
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
    await page
      .getByLabel('Aftercare pickup time, sessions and fees')
      .fill('July afternoons until 5:45 PM, $25');
    await page.getByLabel('Ages or grades').fill('Grades 2 through 6');
    await page.locator('form').filter({ hasText: 'Submit update' }).getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Submit update' }).click();
    await expect(page.getByText('Update sent for review.')).toBeVisible();
    await admin.goto('/admin');
    await expect(attention.getByText(/including 1 with aftercare/)).toBeVisible();
    await attention.getByRole('link', { name: /Provider Arts · Aftercare/ }).click();
    await expect(admin.getByRole('article')).toHaveCount(1);
    await expect(admin.getByText(/July afternoons until 5:45 PM/)).toBeVisible();
    await admin.goto('/admin');
    await attention.getByRole('link', { name: /Missing details/ }).click();
    await expect(admin.getByText('Provider supplied aftercare details')).toBeVisible();
    await expect(admin.getByText(/July afternoons until 5:45 PM/)).toBeVisible();
    await expect(admin.getByText('Review website recheck request')).toHaveCount(0);
    await admin.getByRole('link', { name: 'Provider reports', exact: true }).click();
    await expect(admin.getByText('Review website recheck request')).toBeVisible();
    await admin.getByText('Check proposed changes', { exact: true }).click();
    await expect(admin.getByText(/We moved to Lakewood/)).toBeVisible();
    await admin.goto('/admin/changes?tab=corrections&origin=missing');
    await admin.getByRole('button', { name: 'Mark reviewed' }).click();
    await admin.getByRole('dialog').getByRole('button', { name: 'Mark reviewed' }).click();
    await expect(admin.getByText(/July afternoons until 5:45 PM/)).toHaveCount(0);
    await admin.goto('/admin');
    await expect(attention.getByRole('link', { name: /Missing details/ })).toHaveCount(0);
    await expect(attention.getByRole('link', { name: /All provider reports/ })).toBeVisible();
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
      ('regular','late','Regular program',$1,$2,'6 PM',null),('care','late','Afternoon club',$1,$2,'4 PM','17:45')`,
      [SUMMER_WEEKS[1].start, SUMMER_WEEKS[1].end],
    );
    for (const path of ['/c/denver', '/c/denver/calendar', '/c/colorado', '/c/colorado/calendar']) {
      await page.goto(path);
      await page.getByTitle('Toggle filters').click();
      const filter = page.getByRole('combobox', { name: 'Aftercare' });
      await expect(filter.locator('option[value=\"6:00 PM\"]')).toHaveCount(0);
      await filter.selectOption('5:45 PM');
      await expect(page.getByText('Late Studio', { exact: true }).first()).toBeVisible();
      if (path.endsWith('calendar'))
        await expect(page.locator('a[href$="#session-care"]').first()).toBeVisible();
      else await expect(page.getByText('Aftercare until 5:45 PM', { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await page.getByRole('searchbox').first().fill('no such studio');
      await expect(filter).toHaveValue('5:45 PM');
      await expect(page.getByText('Late Studio', { exact: true })).toHaveCount(0);
      await filter.selectOption('');
      await expect(filter).toBeDisabled();
    }
    await login(page, 'admin', '/admin/camps?view=care');
    await expect(page.locator('a[href$="#schedule-regular"]')).toHaveText('Check pickup times (1)');
    await expect(page.locator('a[href$="#schedule-care"]')).toHaveCount(0);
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
    await login(page, 'admin', '/admin');
    await page.getByRole('link', { name: /Review aftercare leads/ }).click();
    await expect(page.getByText('AI source review · December 16, 2026')).toBeVisible();
    await expect(page.getByText(/Optional care runs 4–5 PM/)).toBeVisible();
    expect(
      (await db.query(`SELECT status FROM "ProviderCandidate" WHERE id='hub-lead'`)).rows[0].status,
    ).toBe('PENDING');
  } finally {
    await db.query(`DELETE FROM "ProviderCandidate" WHERE id='hub-lead'`);
  }
});

test('site admins can preview provider states and real public proposals without grants or writes', async ({
  page,
  browser,
}) => {
  const db = getTestPool();
  const denied = await browser.newPage();
  const path = '/provider/preview/arts';
  try {
    await db.query(`INSERT INTO "CrawlRun"(id) VALUES ('preview-run');
      INSERT INTO "CampChangeProposal"(id,"campId","crawlRunId","sourceUrl","proposedChanges","overallConfidence","extractionModel","reviewerNotes") VALUES
      ('preview-proposal','clay','preview-run','https://arts.example/clay','{"city":{"new":"Northglenn","excerpt":"Private excerpt"}}',0.9,'fixture','Staff memo')`);
    await login(page, 'admin', '/admin/providers/arts');
    await page.getByRole('link', { name: 'View as provider' }).click();
    await expect(page.getByText('Read-only preview · Maple Arts')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send camp for review' })).toBeDisabled();
    await expect(page.getByText('Forest School')).toHaveCount(0);
    await page.getByRole('link', { name: /Clay Explorers/ }).click();
    await expect(page.getByText('Northglenn')).toBeVisible();
    await expect(page.getByLabel('Aftercare pickup time, sessions and fees')).toBeDisabled();
    await expect(page.getByLabel('Program description')).toHaveCount(0);
    await expect(page.getByText(/Private excerpt|Staff memo/)).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 700 });
    for (const name of ['Submit update', 'Request recheck', 'Send feedback'])
      await expect(page.getByRole('button', { name })).toBeDisabled();
    await expect(page.locator('article form')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.getByRole('link', { name: 'Before request' }).click();
    await expect(page.getByRole('button', { name: 'Request listing access' })).toBeDisabled();
    await expect(page.getByText('Northglenn')).toHaveCount(0);
    await page.getByRole('link', { name: 'Access pending' }).click();
    await expect(page.getByText(/Your request is awaiting/)).toBeVisible();
    await page.getByRole('link', { name: 'Exit preview' }).click();
    await expect(page).toHaveURL(/admin\/providers\/arts$/);
    await page.goto(path + '?camp=trees');
    await expect(page.getByText(/Read-only preview|Forest School/)).toHaveCount(0);
    await login(denied, 'moderator', '/admin/providers/arts');
    await expect(denied.getByText('View as provider')).toHaveCount(0);
    const response = await denied.goto(path + '?camp=clay');
    expect(await response!.text()).not.toContain('Northglenn');
    await expect(denied.getByText(/Read-only preview/)).toHaveCount(0);
    expect(
      (await db.query(`SELECT FROM "ListingAccess" WHERE camp='clay' AND member='admin'`)).rowCount,
    ).toBe(0);
  } finally {
    await denied.close();
    await db.query(
      `DELETE FROM "CampChangeProposal" WHERE id='preview-proposal'; DELETE FROM "CrawlRun" WHERE id='preview-run'`,
    );
  }
});

test('admins open the read-only provider preview from the providers list and a public camp on mobile', async ({
  page,
  browser,
}) => {
  const db = getTestPool();
  const denied = await browser.newPage();
  const fitsWidth = async (p: Page) =>
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  try {
    await page.setViewportSize({ width: 390, height: 800 });
    await denied.setViewportSize({ width: 390, height: 800 });
    await db.query(`INSERT INTO "Camp" (id,slug,name,"providerId","websiteUrl","communitySlug","campType",category,city,"directoryStatus")
      VALUES ('preview-draft','preview-draft','Draft Glaze Lab','arts','https://arts.example/glaze','denver','SUMMER_DAY','ARTS','Denver','DRAFT')`);

    await login(page, 'admin', '/admin/providers');
    const listShortcut = page.getByRole('link', { name: /^View Maple Arts \(.+\) as provider$/ });
    await expect(listShortcut).toBeVisible();
    await fitsWidth(page);
    await listShortcut.click();
    await expect(page).toHaveURL(/\/provider\/preview\/arts$/);
    const banner = page.getByRole('complementary', { name: 'Provider preview' });
    await expect(banner).toContainText('Read-only preview · Maple Arts');
    await expect(banner).toContainText('Community: Denver');
    await expect(page.getByRole('link', { name: 'Approved' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'Send camp for review' })).toBeDisabled();
    await expect(page.getByText('Draft Glaze Lab')).toHaveCount(0);
    await fitsWidth(page);

    await page.goto('/admin/camps/clay');
    const campShortcut = page.getByRole('link', { name: 'View Clay Explorers as provider' });
    await expect(campShortcut).toBeVisible();
    await fitsWidth(page);
    await campShortcut.click();
    await expect(page).toHaveURL(/\/provider\/preview\/arts\?view=approved&camp=clay$/);
    await expect(banner).toContainText('Community: Denver');
    await expect(page.getByText('Clay Explorers').first()).toBeVisible();
    await expect(page.getByText('No proposed website changes to check right now.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send feedback' })).toHaveCount(0);
    for (const name of ['Submit update', 'Request recheck'])
      await expect(page.getByRole('button', { name })).toBeDisabled();
    await expect(page.locator('article form')).toHaveCount(0);
    await fitsWidth(page);

    // The preview could not open a draft camp, so the camp offers no shortcut.
    await page.goto('/admin/camps/preview-draft');
    await expect(page.getByRole('heading', { name: 'Draft Glaze Lab' })).toBeVisible();
    await expect(page.getByRole('link', { name: /as provider$/ })).toHaveCount(0);

    await login(denied, 'moderator', '/admin/providers');
    await expect(denied.getByRole('link', { name: 'Maple Arts', exact: true })).toBeVisible();
    await expect(denied.getByRole('link', { name: /as provider$/ })).toHaveCount(0);
    await denied.goto('/admin/camps/clay');
    await expect(denied.getByRole('heading', { name: 'Clay Explorers' })).toBeVisible();
    await expect(denied.getByRole('link', { name: /as provider$/ })).toHaveCount(0);
    const response = await denied.goto('/provider/preview/arts?view=approved&camp=clay');
    expect(await response!.text()).not.toContain('Read-only preview');

    expect(
      (await db.query(`SELECT FROM "ListingAccess" WHERE camp IN ('clay','preview-draft') AND member='admin'`)).rowCount,
    ).toBe(0);
  } finally {
    await denied.close();
    await db.query(`DELETE FROM "Camp" WHERE id='preview-draft'`);
  }
});

test('mobile catalog checks show the evidence and open the affected camp without a crawl', async ({page}) => {
  await page.setViewportSize({width: 375, height: 812});
  const db = getTestPool();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","applicationUrl","directoryStatus","campType",category,"lastVerifiedAt")
      VALUES ('dated-dance','dated-dance','Dated Dance','denver','https://studio.example/camps','https://studio.example/booking?date=08/10/21','PUBLISHED','SUMMER_DAY','ARTS','2026-12-19T04:07:06Z'::timestamptz)`);
    await login(page,'admin','/admin/source-checks');
    await page.locator('details#catalog summary').click();
    await page.getByRole('button',{name:/Old booking links/}).click();
    const row = page.getByRole('link',{name:/^Dated Dance/});
    await expect(row).toContainText('2021');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await row.click();
    await expect(page).toHaveURL(/admin\/camps\/dated-dance$/);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.reload();
    await expect(page.getByRole('button',{name:'Check links'})).toBeVisible();
    await expect(page.locator('dt').filter({hasText:'Last Verified'}).locator('..').locator('dd')).toHaveText('Dec 18, 2026');
    expect(errors).toEqual([]);
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='dated-dance'`);
  }
});
