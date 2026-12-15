import { expect, test } from '@playwright/test';

// Requires an isolated admin session, a seeded aggregator and a fixture extraction provider.
// The local admin suite covers terms and onboarding with seeded candidates.
// This live-discovery scenario also needs a fixture extraction provider.
test.skip(true, 'Waiting for a fixture extraction provider.');

test('register → ToS-approve → discover → curate → onboard → lands on FirstCrawlOffer', async ({ page }) => {
  const aggregatorName = `Playwright Fixture Aggregator ${Date.now()}`;

  await page.goto('/admin/aggregators');
  await expect(page.getByRole('heading', { name: 'Discovery sources' })).toBeVisible();

  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByPlaceholder('Aggregator site name').fill(aggregatorName);
  await page.getByPlaceholder('https://...').fill('https://fixture-aggregator.test/');
  await page.getByRole('button', { name: 'Add source' }).last().click();

  await expect(page.getByText('ToS review required before discovery can run')).toBeVisible();
  await page.getByLabel(/Approve/).check();
  await page.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByText('ToS Approved')).toBeVisible();

  await page.getByRole('button', { name: 'Run discovery' }).click();
  await expect(page.getByText(/Discovered \d+ candidate/)).toBeVisible({ timeout: 30_000 });

  const firstCandidateCheckbox = page.locator('input[type="checkbox"]').first();
  await firstCandidateCheckbox.check();
  await page.getByRole('button', { name: /Onboard selected/ }).click();

  const createdLink = page.getByRole('link', { name: 'View & run first crawl →' });
  await expect(createdLink).toBeVisible({ timeout: 15_000 });
  await createdLink.click();

  await expect(page.getByText('Run a first crawl?')).toBeVisible();
});
