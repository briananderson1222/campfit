import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// The suite runs with CAMPFIT_CARE_QUOTES=staff and the fixture parent as
// its one pilot account (server.ts). Synthetic session, prices and source.
// The plan's full-day example: $550 tuition, $50 morning and $100 afternoon
// care per week, 8 AM–5 PM.
test.beforeAll(async () => {
  await assertTestDatabase();
  const db = getTestPool();
  await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime")
    VALUES ('care-w1','paint','Care week','2027-06-14','2027-06-18','9:00 AM','4:00 PM') ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO "CampPricing"(id,"campId","scheduleId",label,amount,unit)
    VALUES ('care-rate','paint','care-w1','Weekly tuition',550,'PER_WEEK') ON CONFLICT DO NOTHING`);
});
test.afterAll(async () => {
  await getTestPool().query(`DELETE FROM "CareSheet" WHERE camp='paint'; DELETE FROM "SavedCamp" WHERE id='care-save';
    DELETE FROM "CampPricing" WHERE id='care-rate'; DELETE FROM "CampSchedule" WHERE id='care-w1'`);
  await closeTestPool();
});

const shots = process.env.CARE_SCREENSHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
};

// Other specs may add sessions to the same fixture camp: quote this spec's own week.
async function pickCareWeek(scope: ReturnType<Page['locator']>) {
  const select = scope.locator('select').filter({ has: scope.page().locator('option[value="care-w1"]') }).first();
  if (await select.count()) await select.selectOption('care-w1');
}

async function login(page: Page, role: string, path: string) {
  await page.context().clearCookies();
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

test('staff review care and fees, families see the full-day cost with any pickup gap first, and it follows them to Saved', async ({ page }) => {
  await getTestPool().query(`INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('care-save','parent','paint') ON CONFLICT DO NOTHING;
    INSERT INTO "SavedSession"(save,session) VALUES ('care-save','care-w1') ON CONFLICT DO NOTHING`);

  // Staff write the care sheet on the admin page and see a live preview.
  await login(page, 'moderator', '/admin/camps/paint');
  const panel = page.locator('#care-quotes');
  await expect(panel.getByText('Pilot accounts and staff see quotes', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Review care and fees', exact: true }).click();
  await panel.getByRole('button', { name: 'Early', exact: true }).click();
  await panel.getByLabel('Care option 1 starts', { exact: true }).fill('08:00');
  await panel.getByRole('button', { name: 'Late', exact: true }).click();
  await panel.getByLabel('Care option 2 starts', { exact: true }).fill('16:00');
  await panel.getByLabel('Care option 2 ends', { exact: true }).fill('17:00');
  await panel.getByRole('button', { name: '+ Price it' }).first().click();
  await panel.getByLabel('Fee 1 amount in dollars', { exact: true }).fill('50');
  await panel.getByRole('button', { name: '+ Price it' }).nth(1).click();
  await panel.getByLabel('Fee 2 amount in dollars', { exact: true }).fill('100');
  await panel.getByLabel('Provider page you checked', { exact: true }).fill('https://arts.example/paint/fees');
  // The preview asks for 8:00–5:30: $700, and a 30-minute gap.
  await expect(panel.getByText('$700', { exact: true })).toBeVisible();
  await expect(panel.getByText(/30 min pickup gap/)).toBeVisible();
  const publish = panel.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await panel.getByLabel('I checked every amount and time on the provider’s page on the date above.', { exact: true }).check();
  await shot(page, 'admin-form');
  await publish.click();
  await expect(panel.getByText('Live', { exact: true })).toBeVisible();
  await expect(panel.getByText('Revision 1', { exact: true })).toBeVisible();
  await shot(page, 'admin-card');

  // Staff preview on the camp page. The gap comes before the price.
  await page.goto('/c/denver/camps/paint');
  const quote = page.getByRole('region', { name: 'Cost for your hours' });
  await expect(quote.getByText('Staff preview', { exact: true })).toBeVisible();
  await pickCareWeek(quote);
  const gap = quote.getByRole('status').filter({ hasText: /pickup gap/ });
  await expect(gap).toHaveText(/30 min pickup gap · care ends 5:00 PM/);
  await expect(quote.getByText('$700', { exact: true })).toBeVisible();
  // The price is complete, but a gap remains: no green tick beside it.
  await expect(quote.getByText('Price complete', { exact: true })).toBeVisible();
  // Picking up at 5 closes the gap; the same hours are remembered.
  await quote.getByLabel('Pickup', { exact: true }).fill('17:00');
  await expect(gap).toHaveCount(0);
  await expect(quote.getByText('✓ Price complete', { exact: true })).toBeVisible();

  // Families outside the pilot see nothing.
  await page.context().clearCookies();
  await page.goto('/c/denver/camps/paint');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cost for your hours' })).toHaveCount(0);

  // The pilot family: no preview label, the breakdown behind a disclosure, keyboard-only day toggles.
  await login(page, 'parent', '/c/denver/camps/paint');
  await expect(quote.getByText('Staff preview', { exact: true })).toHaveCount(0);
  await pickCareWeek(quote);
  await quote.getByText('What’s included', { exact: true }).click();
  await expect(quote.getByText('Tuition', { exact: true })).toBeVisible();
  await expect(quote.getByText('Early care', { exact: true })).toBeVisible();
  const friday = quote.getByRole('button', { name: 'Friday', exact: true });
  await friday.focus();
  await page.keyboard.press('Space');
  await expect(friday).toHaveAttribute('aria-pressed', 'false');
  // Weekly care is never prorated: four days still cost the full week.
  await expect(quote.getByText('$700', { exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await shot(page, 'camp-page');
  await page.setViewportSize({ width: 390, height: 844 });
  await quote.scrollIntoViewIfNeeded();
  await shot(page, 'camp-page-phone');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Spanish labels.
  await page.goto('/c/denver/camps/paint?lang=es');
  await expect(page.getByRole('region', { name: 'Costo para tu horario' })).toBeVisible();
  await page.goto('/c/denver/camps/paint?lang=en');

  // Comparison and Saved use the same calculation and hours.
  await page.goto('/c/denver/compare?camps=paint');
  const comparison = page.getByRole('region', { name: 'Camp comparison' });
  await pickCareWeek(comparison);
  await expect(comparison.getByText('$700', { exact: true }).first()).toBeVisible();
  await page.goto('/dashboard');
  const plan = page.getByRole('region', { name: 'Full-day cost of your plan' });
  // The plan total, then this session's own row: its price and chip (the chip's icon is aria-hidden, so match by containment).
  await expect(plan.getByRole('status')).toContainText('$700');
  await expect(plan.getByRole('status')).toContainText('✓ Price complete');
  const week = plan.getByRole('listitem').filter({ hasText: 'Care week' });
  await expect(week).toContainText('$700');
  await expect(week).toContainText('Works with paid care');
  await expect(week).not.toContainText('Pickup gap');
  await expect(week).not.toContainText('Check fees');
  await shot(page, 'saved');
});
