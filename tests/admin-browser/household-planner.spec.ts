import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { SUMMER_YEAR } from '../../lib/types';

// The suite runs with CAMPFIT_HOUSEHOLD_PLANNER=staff and the fixture parent
// as its pilot account (server.ts). Synthetic district, camp and sessions only.
const shots = process.env.HOUSEHOLD_SCREENSHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
};

// The second Monday of June this summer, so the dates work in any year.
const iso = (d: Date) => d.toISOString().slice(0, 10);
const june = new Date(Date.UTC(SUMMER_YEAR, 5, 8));
june.setUTCDate(8 + ((8 - june.getUTCDay()) % 7));
const day = (offset: number) => iso(new Date(june.getTime() + offset * 86400000));
const longDay = (offset: number) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(day(offset) + 'T00:00:00Z'));

test.beforeAll(async () => {
  await assertTestDatabase();
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,"providerId","websiteUrl","communitySlug","campType",category,"registrationStatus",city,description)
    VALUES ('hh-camp','hh-camp','Synthetic Day Camp','arts','https://arts.example/day','denver','SUMMER_DAY','ARTS','OPEN','Denver','Synthetic.') ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO "CampAgeGroup" (id,"campId",label,"minGrade","maxGrade") VALUES ('hh-grades','hh-camp','K–8',0,8) ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
    ('hh-w1','hh-camp','Week one',$1,$2,'8:00 AM','5:00 PM'), ('hh-w2','hh-camp','Short week',$3,$4,'8:00 AM','5:00 PM') ON CONFLICT DO NOTHING`,
    [day(0), day(4), day(7), day(10)]);
  await db.query(`INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('hh-save','parent','hh-camp') ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO "SchoolCalendar"(id,district,name,community,"schoolYear","timeZone",season,revision,status,"summerStart","summerEnd",days,partial,"sourceUrl","reviewedOn","reviewedBy")
    VALUES ('hh-cal','synthetic-front-range','Synthetic Front Range Schools','denver',$1,'America/Denver',$2,1,'PUBLISHED',$3,$4,'[]',true,'https://calendar.example/synthetic','2026-12-01','fixture')
    ON CONFLICT DO NOTHING`, [`${SUMMER_YEAR - 1}-${String(SUMMER_YEAR % 100).padStart(2, '0')}`, SUMMER_YEAR, day(0), day(11)]);
});
test.afterAll(async () => {
  await getTestPool().query(`DELETE FROM "PlannerHousehold" WHERE owner='parent'; DELETE FROM "SavedCamp" WHERE id='hh-save';
    DELETE FROM "SchoolCalendar" WHERE id='hh-cal'; DELETE FROM "Camp" WHERE id='hh-camp'`);
  await closeTestPool();
});

async function login(page: Page, role: string, path: string) {
  await page.context().clearCookies();
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

const cell = (page: Page, camper: number, offset: number) =>
  page.getByRole('button', { name: new RegExp(`^Camper ${camper}, ${longDay(offset)}: `) });

test('a pilot parent plans two campers, keeps the plan, and the one-camper plan cannot clear it', async ({ page }) => {
  await login(page, 'parent', '/dashboard');
  await page.getByRole('link', { name: 'Plan for 2+ campers', exact: true }).click();
  await page.waitForURL('**/dashboard/household');
  await expect(page.getByRole('heading', { level: 1, name: 'Household plan' })).toBeVisible();
  await expect(page.getByText('On this page only', { exact: true })).toBeVisible();

  // Two campers by number only, on the synthetic district calendar.
  await page.getByLabel('Fall grade').selectOption('3');
  // Camp ends at 5 PM: the default 5:30 PM pickup would leave a half-hour gap.
  await page.getByRole('form').filter({ has: page.getByLabel('Fall grade') }).getByLabel('Pickup', { exact: true }).fill('17:00');
  await expect(page.getByLabel('School calendar')).toHaveValue('hh-cal');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Add camper', exact: true }).click();
  await page.getByLabel('Fall grade').selectOption('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Camper 2', exact: true })).toBeVisible();
  // Notices are counted up top and folded; the grid comes first.
  await page.locator('summary', { hasText: 'Needs a look · 1' }).click();
  await expect(page.getByText(/Synthetic Front Range Schools: summer dates are checked/)).toBeVisible();

  // Every day starts as a gap, said in words and symbols, not color.
  await expect(cell(page, 1, 0)).toHaveAccessibleName(new RegExp(': Gap$'));
  await expect(cell(page, 2, 0)).toHaveAccessibleName(new RegExp(': Gap$'));

  // Camper 1 registered, Camper 2 waitlisted: only Camper 1 is covered.
  await page.getByLabel('Camper 1, Synthetic Day Camp').first().selectOption('REGISTERED');
  await page.getByLabel('Camper 2, Synthetic Day Camp').first().selectOption('WAITLISTED');
  await expect(cell(page, 1, 0)).toHaveAccessibleName(/: Covered\. Synthetic Day Camp · Week one$/);
  await expect(cell(page, 2, 0)).toHaveAccessibleName(new RegExp(': Gap$'));
  await shot(page, 'household-desktop');

  // Keyboard only: pick a day in the grid and step to the next one.
  await cell(page, 1, 2).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 3, name: longDay(2) })).toBeVisible();

  // Keeping it is an explicit choice, and it survives a reload.
  await expect(page.getByRole('heading', { name: 'Keep this plan in your account?' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep in my account', exact: true }).click();
  await expect(page.getByText(/^Saved privately until September 30$/)).toBeVisible();
  await page.reload();
  await expect(cell(page, 1, 0)).toHaveAccessibleName(/: Covered/);

  // The calendar file has the session once, numbers only on request.
  const plain = await (await page.request.get('/api/household/calendar')).text();
  expect(plain.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(plain).not.toContain('Camper');
  expect(await (await page.request.get('/api/household/calendar?campers=1')).text()).toContain('Camper 1');

  // The one-camper plan cannot remove a session a camper attends.
  await page.goto('/dashboard#saved-weeks');
  const weekButton = page.locator('#saved-weeks').locator('..').getByRole('button', { name: /planned/ }).first();
  await weekButton.click();
  await page.getByRole('button', { name: 'Remove from plan', exact: true }).first().click();
  await expect(page.getByRole('alert').filter({ hasText: 'A camper in your household plan attends this session' })).toBeVisible();

  // Phone: one day at a time with both campers, stepped by keyboard.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard/household');
  await expect(page.getByRole('table')).toBeHidden();
  const dayView = page.locator('section[aria-labelledby="hh-day"]');
  const today = page.locator('#hh-day');
  // Web-first: wait out a transient render with two day views, fail if it stays.
  await expect(dayView).toHaveCount(1);
  await expect(today).toHaveCount(1);
  await expect(today).toHaveText(longDay(0));
  // The selected day and both campers fill the first screen; settings are folded below.
  await expect(today).toBeInViewport();
  await expect(dayView.getByText('Camper 1', { exact: true })).toBeInViewport();
  await expect(dayView.getByText('Camper 2', { exact: true })).toBeInViewport();
  await expect(page.getByRole('status', { name: 'Plan totals' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Edit Camper 1', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Next day', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(today).toHaveCount(1);
  await expect(today).toHaveText(longDay(1));
  await shot(page, 'household-phone');
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);

  // Spanish labels.
  await page.goto('/dashboard/household?lang=es');
  await expect(page.getByRole('heading', { level: 1, name: 'Plan familiar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Día siguiente', exact: true })).toBeVisible();
  await page.goto('/dashboard/household?lang=en');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Deleting removes the plan and keeps the saved camp.
  await page.getByRole('button', { name: 'Delete household plan', exact: true }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('On this page only', { exact: true })).toBeVisible();
  expect((await getTestPool().query(`SELECT count(*)::int AS n FROM "PlannerHousehold" WHERE owner='parent'`)).rows[0].n).toBe(0);
  expect((await getTestPool().query(`SELECT count(*)::int AS n FROM "SavedCamp" WHERE id='hh-save'`)).rows[0].n).toBe(1);
});

// Accounts outside the pilot get 404 (tests/integration/household-planner.test.ts).
test('staff can open the planner, and the API needs a session', async ({ page }) => {
  await login(page, 'moderator', '/dashboard');
  await page.goto('/dashboard/household');
  await expect(page.getByRole('heading', { level: 1, name: 'Household plan' })).toBeVisible();
  await page.context().clearCookies();
  const response = await page.request.get('/api/household');
  expect(response.status()).toBe(401);
});
