import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// The suite runs with CAMPFIT_REGISTRATION_EVENTS=staff and
// CAMPFIT_REGISTRATION_REMINDERS=staff, the fixture parent the one pilot
// account for both (server.ts). Synthetic dates and links only.
test.beforeAll(assertTestDatabase);
test.afterAll(async () => {
  await getTestPool().query(`DELETE FROM "RegistrationEvent" WHERE camp='paint'; DELETE FROM "SavedCamp" WHERE id='events-save'`);
  await closeTestPool();
});

const shots = process.env.EVENT_SCREENSHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
};

async function login(page: Page, role: string, path: string) {
  await page.context().clearCookies();
  await page.goto('/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

const inDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

test('staff publish a priority-group opening; a pilot family sees it, asks for a reminder and downloads it; others see nothing', async ({ page }) => {
  await getTestPool().query(`INSERT INTO "SavedCamp"(id,"userId","campId","notifyEmail") VALUES ('events-save','parent','paint',true) ON CONFLICT DO NOTHING`);

  // Staff record the date on the camp's admin page.
  await login(page, 'moderator', '/admin/camps/paint');
  const panel = page.locator('#registration-dates');
  await expect(panel.getByText('Pilot accounts and staff', { exact: true })).toBeVisible();
  await expect(panel.getByText('Reminders: pilot accounts', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'New date', exact: true }).click();
  await panel.getByLabel(/^Group/).fill('Members');
  await panel.getByLabel('Date', { exact: true }).fill(inDays(30));
  await panel.getByLabel(/^Time/).fill('09:00');
  await panel.getByLabel('Provider page you checked', { exact: true }).fill('https://arts.example/paint/register');
  const publish = panel.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await panel.getByLabel(/I checked this date on the provider’s page today/).check();
  await shot(page, 'admin-form');
  await publish.click();
  await expect(panel.getByText('Registration opens · Members', { exact: true })).toBeVisible();
  await expect(panel.getByText('Live', { exact: true })).toBeVisible();
  await shot(page, 'admin-card');

  // Families outside the pilot see nothing.
  await page.context().clearCookies();
  await page.goto('/c/denver/camps/paint');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Registration dates' })).toHaveCount(0);

  // The pilot family sees the date, marked next, in the provider's zone.
  await login(page, 'parent', '/c/denver/camps/paint');
  const dates = page.getByRole('region', { name: 'Registration dates' });
  await expect(dates.getByText('Registration opens · Members', { exact: true })).toBeVisible();
  await expect(dates.getByText(/^Next · In \d+ days$/)).toBeVisible();
  await expect(dates.getByText(/9:00 AM M[SD]T/)).toBeVisible();

  // The reminder works from the keyboard and survives a reload.
  const bell = dates.getByRole('button', { name: /Email me a week and a day before: Registration opens · Members/ });
  await expect(bell).toHaveAttribute('aria-pressed', 'false');
  await bell.focus();
  await page.keyboard.press('Enter');
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'camp-page');

  // Phone width: no sideways scroll, the bell keeps a full tap target.
  await page.setViewportSize({ width: 390, height: 844 });
  await dates.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const box = await bell.boundingBox();
  expect(box && box.height >= 44 && box.width >= 44).toBe(true);
  await shot(page, 'camp-page-phone');

  // Spanish labels where the site offers them.
  await page.goto('/c/denver/camps/paint?lang=es');
  await expect(page.getByRole('region', { name: 'Fechas de inscripción' }).getByText('Abre la inscripción · Members', { exact: true })).toBeVisible();
  await page.goto('/c/denver/camps/paint?lang=en');
  // English is also the server default. Wait for LangProvider to persist the switch before navigating.
  await expect.poll(async () => (await page.context().cookies()).find(c => c.name === 'lang')?.value).toBe('en');
  await expect(dates.getByText('Registration opens · Members', { exact: true })).toBeVisible();

  // Saved lists it with the camp, and the calendar file is a dated snapshot with a stable UID.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/dashboard');
  const saved = page.getByRole('region', { name: 'Registration dates' });
  await expect(saved.getByRole('link', { name: 'Watercolor Workshop' })).toBeVisible();
  await expect(saved.getByRole('button', { name: /Email me a week and a day before/ })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'saved');
  const ics = await (await page.request.get('/api/calendar/export?scope=openings')).text();
  expect(ics).toMatch(/UID:registration-event-[0-9a-f-]+@camp\.fit/);
  expect(ics).toContain('DTSTART:' + inDays(30).replaceAll('-', ''));
  expect(ics).toContain('Snapshot from');

  // Staff mark it unconfirmed: the family sees that in words, with no reminder button.
  await login(page, 'moderator', '/admin/camps/paint');
  await panel.getByRole('button', { name: 'Mark unconfirmed', exact: true }).click();
  await expect(panel.getByText('Unconfirmed', { exact: true })).toBeVisible();
  await login(page, 'parent', '/c/denver/camps/paint');
  await expect(dates.getByText('Unconfirmed', { exact: true })).toBeVisible();
  await expect(dates.getByRole('button', { name: /Email me/ })).toHaveCount(0);
});
