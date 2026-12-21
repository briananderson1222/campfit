import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

const cleanup = () => getTestPool().query(`DELETE FROM "ReviewFlag" WHERE id LIKE 'pq-%'; DELETE FROM "Camp" WHERE id LIKE 'pq-%'; DELETE FROM "Provider" WHERE id LIKE 'pq-%'`);

test('a moderator drafts one message for a provider and marks a private location, on a phone', async ({ page }) => {
  await cleanup();
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Provider"(id,slug,name,"communitySlug","contactEmail") VALUES ('pq-river','pq-river','Fixture Questions','denver','office@questions.example');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","providerId","campType",category,city,address) VALUES
      ('pq-clay','pq-clay','Fixture Clay Week','denver','https://questions.example/clay','pq-river','SUMMER_DAY','ARTS','Denver',''),
      ('pq-hike','pq-hike','Fixture Hike Week','denver','https://questions.example/hike','pq-river','SUMMER_DAY','NATURE','Denver','');
    INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy") VALUES ('pq-flag','CAMP','pq-clay','Two fees shown','staff-fixture')`);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => { document.body.dataset.copied = value; } },
    }));
    await page.goto('/admin/source-checks');
    await page.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
    await page.getByPlaceholder('••••••••').fill('fixture-only');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.waitForURL('http://127.0.0.1:3198/admin/source-checks');

    const panel = page.locator('details#questions');
    await panel.locator('> summary').click();
    const provider = panel.locator('details[data-provider-questions]').filter({ hasText: 'Fixture Questions' });
    await provider.locator('summary').click();
    const draft = provider.getByRole('textbox', { name: 'Draft message' });
    await expect(draft).toHaveValue(/Fixture Clay Week[\s\S]*Fixture Hike Week/);
    await expect(draft).not.toHaveValue(/Two fees shown/);
    await provider.getByRole('checkbox', { name: 'Two fees shown' }).check();
    await expect(draft).toHaveValue(/Two fees shown/);
    await draft.fill('Which fee is right?');
    await expect(provider.getByRole('checkbox', { name: 'Two fees shown' })).toBeDisabled();
    await expect(provider.getByRole('link', { name: 'Open in email' })).toHaveAttribute('href', /^mailto:office@questions\.example\?.*Which%20fee/);
    await provider.getByRole('button', { name: 'Copy' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-copied', 'Which fee is right?');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const catalog = page.locator('details#catalog');
    await catalog.locator('> summary').click();
    await catalog.getByRole('button', { name: /^Addresses · \d+$/ }).click();
    const row = catalog.locator('[data-catalog-kind=address]').filter({ hasText: 'Fixture Hike Week' });
    page.once('dialog', (d) => d.accept());
    await row.getByRole('button', { name: 'Private location' }).click();
    await expect(row).toHaveCount(0);
    await page.goto('/c/denver/camps/pq-hike');
    await expect(page.locator('main')).toContainText('Location shared after enrollment · Denver');
    await expect(page.getByRole('link', { name: /Check drive time/ })).toHaveCount(0);
  } finally {
    await cleanup();
  }
});
