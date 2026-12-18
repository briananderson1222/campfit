import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool } from '../integration/test-db';
import { seedSessionSource } from '../integration/session-source-fixture';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('a moderator compares an AI observation with the provider before verifying', async ({ page }) => {
  await seedSessionSource();
  const path = '/c/denver/camps/source-camp';
  await page.goto(path);
  await expect(page.locator('#session-source-session time')).toBeVisible();
  await expect(page.getByText('Unverified', { exact: true }).first()).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Waitlist');
  const feed = (await (await page.request.get('/llms-full.txt')).text()).split('### [Blue Ridge Test Camp]')[1].split('---')[0];
  expect(feed).toContain('AI date check on ');
  expect(feed).toContain('https://camp.fit' + path + '#session-source-session');
  expect(feed).not.toMatch(/Waitlist|example.test\/one|valueSha256/);
  await page.goto('/admin/camps?view=verification&year=2098');
  await page.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.locator('summary').filter({ hasText: /^\s*View/ }).click();
  await page.getByRole('navigation', { name: 'Camp views' }).getByRole('link', { name: /^AI source checks/ }).click();
  await expect(page).toHaveURL(/view=sources/);
  await page.setViewportSize({ width: 375, height: 800 });
  const camp = page.getByRole('article').filter({ hasText: 'Blue Ridge Test Camp' });
  await expect(camp).toContainText('Needs verification');
  await camp.getByText('Review 1 session source').click();
  await expect(camp.getByText('Waitlist', { exact: true })).toBeVisible();
  await expect(camp.locator('details a')).toHaveAttribute('href', 'https://example.test/one');
  await expect(camp.getByRole('link', { name: 'Check requirements' })).toHaveAttribute('href', '/admin/camps/source-camp#verification');
  expect(await camp.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
});
