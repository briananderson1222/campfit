import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool } from '../integration/test-db';
import { seedSessionSource } from '../integration/session-source-fixture';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('a moderator compares an AI observation with the provider before verifying', async ({ page }) => {
  await seedSessionSource();
  await page.goto('/admin/directory?year=2098&filter=verification');
  await page.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('link', { name: 'Review AI source checks' }).click();
  await expect(page).toHaveURL(/filter=sources/);
  await page.setViewportSize({ width: 375, height: 800 });
  const camp = page.getByRole('article').filter({ hasText: 'Blue Ridge Test Camp' });
  await expect(camp).toContainText('Needs verification');
  await camp.getByText('Review 1 session source').click();
  await expect(camp.getByText('Waitlist', { exact: true })).toBeVisible();
  await expect(camp.locator('details a')).toHaveAttribute('href', 'https://example.test/one');
  await expect(camp.getByRole('link', { name: 'Check requirements' })).toHaveAttribute('href', '/admin/camps/source-camp#verification');
  expect(await camp.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
});
