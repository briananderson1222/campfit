import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// The suite runs with CAMPFIT_REGISTRATION_PREP=staff and the fixture parent
// as its one pilot account (server.ts). Synthetic steps and links only.
test.beforeAll(assertTestDatabase);
test.afterAll(async () => {
  await getTestPool().query(`DELETE FROM "RegistrationPrep" WHERE camp='paint'; DELETE FROM "SavedCamp" WHERE id='prep-save'`);
  await closeTestPool();
});

const shots = process.env.PREP_SCREENSHOTS;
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

test('staff publish registration prep, preview it, and a pilot family keeps its own check marks until the steps change', async ({ page }) => {
  await getTestPool().query(`INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('prep-save','parent','paint') ON CONFLICT DO NOTHING`);

  // Staff write the checklist on the camp's admin page.
  await login(page, 'moderator', '/admin/camps/paint');
  const panel = page.locator('#registration-prep');
  await expect(panel.getByText('Pilot accounts and staff see live checklists', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'New checklist', exact: true }).click();
  await panel.getByPlaceholder('Step 1: what to do, in a short sentence', { exact: true }).fill('Create a family account on the registration site');
  await panel.getByLabel('Link for step 1 (optional)', { exact: true }).fill('https://register.example/account');
  await panel.getByRole('button', { name: 'Add a step', exact: true }).click();
  await panel.getByPlaceholder('Step 2: what to do, in a short sentence', { exact: true }).fill('Download the medical form');
  await panel.getByLabel('Provider page you checked', { exact: true }).fill('https://arts.example/paint/register');
  const publish = panel.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await panel.getByLabel('I checked every step on the provider’s page on the date above.', { exact: true }).check();
  await shot(page, 'admin-form');
  await publish.click();
  await expect(panel.getByText('Live', { exact: true })).toBeVisible();
  await expect(panel.getByText('Revision 1', { exact: true })).toBeVisible();
  await shot(page, 'admin-card');

  // Staff see a preview on the camp page.
  await page.goto('/c/denver/camps/paint');
  const checklist = page.getByRole('region', { name: 'Get ready to register' });
  await expect(checklist).toBeVisible();
  await expect(checklist.getByText('Staff preview', { exact: true })).toBeVisible();

  // Families outside the pilot see nothing.
  await page.context().clearCookies();
  await page.goto('/c/denver/camps/paint');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Get ready to register' })).toHaveCount(0);

  // The pilot family sees it, ticks a step, and the mark survives a reload.
  await login(page, 'parent', '/c/denver/camps/paint');
  await expect(checklist.getByText('Staff preview', { exact: true })).toHaveCount(0);
  const first = checklist.getByRole('checkbox', { name: /Create a family account/ });
  await first.check();
  await expect(checklist.getByText('1 of 2 done', { exact: true })).toBeVisible();
  await page.reload();
  await expect(first).toBeChecked();
  await shot(page, 'camp-page');
  await page.setViewportSize({ width: 390, height: 844 });
  await checklist.scrollIntoViewIfNeeded();
  await shot(page, 'camp-page-phone');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Saved shows the same marks, led by the next step.
  await page.goto('/dashboard');
  // Only this camp's checklist, by its own summary: other saved camps have checklists too, and each
  // checklist nests an "About these steps" disclosure.
  const saved = page.locator('details').filter({ has: page.locator(':scope > summary', { hasText: 'Get ready to register for Watercolor Workshop' }) });
  await expect(saved).toHaveCount(1);
  await expect(saved.getByText('· 1 of 2 done', { exact: true })).toBeVisible();
  await expect(saved.getByText(/^Next: Download the medical form/)).toBeVisible();
  await saved.locator(':scope > summary').click();
  await expect(saved.getByRole('checkbox', { name: /Create a family account/ })).toBeChecked();
  await shot(page, 'saved');

  // Staff reword a step: a new revision, and the family's marks clear.
  await login(page, 'admin', '/admin/camps/paint');
  await panel.getByRole('button', { name: 'Edit', exact: true }).click();
  await panel.getByPlaceholder('Step 1: what to do, in a short sentence', { exact: true }).fill('Create a family account before January');
  await expect(panel.getByText(/^Changed steps start revision 2\./)).toBeVisible();
  await panel.getByLabel('I checked every step on the provider’s page on the date above.', { exact: true }).check();
  await panel.getByRole('button', { name: 'Publish changes', exact: true }).click();
  await expect(panel.getByText('Revision 2', { exact: true })).toBeVisible();

  await login(page, 'parent', '/c/denver/camps/paint');
  await expect(checklist.getByText(/These steps changed on/)).toBeVisible();
  await expect(checklist.getByRole('checkbox', { name: /Create a family account before January/ })).not.toBeChecked();
  await expect(checklist.getByText('0 of 2 done', { exact: true })).toBeVisible();
  await shot(page, 'camp-page-revised');

  // Withdrawn: gone at once.
  await login(page, 'admin', '/admin/camps/paint');
  page.once('dialog', (dialog) => dialog.accept());
  await panel.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(panel.getByText('Withdrawn', { exact: true })).toBeVisible();
  await login(page, 'parent', '/c/denver/camps/paint');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Get ready to register' })).toHaveCount(0);
});
