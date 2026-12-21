import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// The suite runs with CAMPFIT_AVAILABILITY=staff, INGEST=staff, ALERTS=staff
// and the fixture parent as the pilot account; email stays in shadow
// (server.ts). Synthetic sessions, IDs and export only.
test.beforeAll(async () => {
  await assertTestDatabase();
  await getTestPool().query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate") VALUES
    ('avail-1','paint','Week A','2099-06-15','2099-06-19'), ('avail-2','paint','Week B','2099-06-22','2099-06-26')
    ON CONFLICT DO NOTHING`);
});
test.afterAll(async () => {
  await getTestPool().query(`DELETE FROM "AvailabilitySource" WHERE name IN ('Synthetic studio export','Synthetic studio feed');
    DELETE FROM "CampSchedule" WHERE id IN ('avail-1','avail-2')`);
  await closeTestPool();
});

const shots = process.env.AVAILABILITY_SCREENSHOTS;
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

test('admins add an export source and bind a session; staff preview it; a pilot family watches in English and Spanish', async ({ page }) => {
  await login(page, 'admin', '/admin/availability');
  await expect(page.getByText('Email · shadow', { exact: true })).toBeVisible();

  // A source needs written permission, a contact and the listings it may describe.
  await page.getByText('New source', { exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Synthetic studio export');
  await page.getByLabel(/^Listings/).fill('paint');
  await page.getByLabel('Operator contact', { exact: true }).fill('Synthetic studio lead');
  await page.getByLabel('Where the written permission is kept', { exact: true }).fill('Private review folder');
  await page.getByLabel('The operator gave written permission for this use', { exact: true }).check();
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  const card = page.getByRole('article', { name: 'Synthetic studio export' });
  await expect(card.getByText('Test', { exact: true })).toBeVisible();
  await expect(card.getByText('Timestamp only', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Go live' })).toBeDisabled();

  // An unseen ID waits for a deliberate binding.
  const importExport = async (csv: string) => {
    await card.getByText('Import operator export').click();
    await card.locator('textarea[name="text"]').fill(csv);
    await card.getByLabel('Where the export is kept', { exact: true }).fill('Private review folder');
    await card.getByLabel('Export valid until', { exact: true }).fill('2099-01-01');
    await card.getByLabel('The operator confirmed this export', { exact: true }).check();
    await card.getByRole('button', { name: 'Import', exact: true }).click();
  };
  await importExport('id,status,start_date,end_date\nPA-1,sold out,2099-06-15,2099-06-19');
  await expect(card.getByText('Imported: 1 unmatched')).toBeVisible();
  const queue = page.getByRole('region', { name: /Needs a binding/ });
  await queue.getByLabel('Session for PA-1').selectOption({ label: 'Watercolor Workshop · Denver · Week A · 2099-06-15' });
  await queue.getByRole('button', { name: 'Bind', exact: true }).click();
  await expect(queue.getByText('PA-1')).toHaveCount(0);
  await page.reload();
  await importExport('id,status,observed_at\nPA-1,sold out,' + new Date(Date.now() - 60_000).toISOString());
  await expect(page.getByText('Imported: 1 applied')).toBeVisible();
  // An export goes live after staff review an import; it never offers alerts.
  await card.getByRole('button', { name: 'Go live' }).click();
  await expect(card.getByText('Live', { exact: true })).toBeVisible();
  await shot(page, 'admin-console');

  // Staff see a preview beside the session, and the mix across sessions.
  await page.goto('/c/denver/camps/paint');
  const row = page.locator('[data-session-availability="avail-1"]');
  await expect(row.getByText('Full', { exact: true })).toBeVisible();
  await expect(row.getByText('Staff preview', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Availability', { exact: true }).getByText('1 not tracked')).toBeVisible();
  await expect(page.locator('[data-session-availability="avail-2"]')).toHaveCount(0);

  // Families outside the pilot see nothing.
  await page.context().clearCookies();
  await page.goto('/c/denver/camps/paint');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-session-availability]')).toHaveCount(0);

  // A live sub-daily feed for Week B (seeded: no feed is fetched in tests).
  await getTestPool().query(`
    INSERT INTO "AvailabilitySource"(id,name,kind,state,authoritative,"feedUrl","refreshMinutes","ttlMinutes","statusMap","permissionRef",contact,"createdBy")
    VALUES ('avail-feed','Synthetic studio feed','FEED','ACTIVE',true,'https://feed.example/sessions.json',60,720,'{"full":"FULL"}','Private review folder','Synthetic lead','fixture');
    INSERT INTO "AvailabilitySourceCamp"(source,camp) VALUES ('avail-feed','paint');
    INSERT INTO "AvailabilityBinding"(source,"externalId",session,revision,"boundBy")
      SELECT 'avail-feed','PF-2',s.id,session_availability_revision(s),'fixture' FROM "CampSchedule" s WHERE s.id='avail-2';
    INSERT INTO "AvailabilityRun"(id,source,kind,ok) VALUES ('avail-run','avail-feed','FETCH',true);
    WITH o AS (
      INSERT INTO "AvailabilityObservation"(source,run,"externalId",session,revision,status,"rawStatus","observedAt","expiresAt",evidence,outcome)
      SELECT 'avail-feed','avail-run','PF-2',s.id,session_availability_revision(s),'FULL','full',now()-interval '5 minutes',now()+interval '6 hours',
             'https://feed.example/sessions.json','APPLIED' FROM "CampSchedule" s WHERE s.id='avail-2'
      RETURNING id, session, revision, "observedAt", "expiresAt")
    INSERT INTO "SessionAvailability"(session,source,observation,status,"observedAt","expiresAt",revision,run)
      SELECT session,'avail-feed',id,'FULL',"observedAt","expiresAt",revision,'avail-run' FROM o;`);

  // The pilot family, on a phone: the export shows a timestamped status only;
  // the feed's full week offers an alert, used with the keyboard.
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'parent', '/c/denver/camps/paint');
  const exported = page.locator('[data-session-availability="avail-1"]');
  await expect(exported.getByText('Full', { exact: true })).toBeVisible();
  await expect(exported.getByText(/^Checked/)).toBeVisible();
  await expect(exported.getByRole('button', { name: 'Tell me if it reopens' })).toHaveCount(0);
  const family = page.locator('[data-session-availability="avail-2"]');
  await expect(family.getByText('Full', { exact: true })).toBeVisible();
  await expect(family.getByText(/Checked about every 60 minutes/)).toBeVisible();
  await expect(page.getByLabel('Availability', { exact: true }).getByText('2 full')).toBeVisible();
  const watch = family.getByRole('button', { name: 'Tell me if it reopens' });
  await watch.focus();
  await page.keyboard.press('Enter');
  await expect(family.getByText('Watching', { exact: true })).toBeVisible();
  await family.getByRole('button', { name: /^Pause:/ }).focus();
  await page.keyboard.press('Enter');
  await expect(family.getByText('Paused', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, 'family-phone');

  // Spanish labels, same state after a reload.
  await page.goto('/c/denver/camps/paint?lang=es');
  const es = page.locator('[data-session-availability="avail-2"]');
  await expect(es.getByText('Llena', { exact: true })).toBeVisible();
  await expect(es.getByText('En pausa', { exact: true })).toBeVisible();
  await expect(es.getByRole('button', { name: /^Reanudar:/ })).toBeVisible();
  await shot(page, 'family-spanish');

  // Manage it from the alerts page, and stop it.
  await page.goto('/alerts?lang=en');
  const alerts = page.getByRole('region', { name: 'Reopen alerts' });
  await expect(alerts.getByText(/Watercolor Workshop · Week B/)).toBeVisible();
  await alerts.getByRole('button', { name: /^Stop:/ }).click();
  await expect(alerts.getByText(/No alerts/)).toBeVisible();
});
