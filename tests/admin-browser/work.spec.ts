import axe from 'axe-core';
import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { expectWorkRows, openWorkLane } from '../refresh-controls';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

async function login(page: Page, role: string, path = '/admin') {
  await page.goto(path);
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

async function seed() {
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city) VALUES
      ('work-denver','work-denver','Work Denver Pottery','denver','SUMMER_DAY','ARTS','https://arts.example/work','Denver'),
      ('work-boulder','work-boulder','Work Boulder Climbing','boulder','SUMMER_DAY','SPORTS','https://nature.example/work','Boulder');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges","createdAt") VALUES
      ('work-open','work-denver','https://arts.example/work','{"description":{"old":"","new":"Wheel throwing.","mode":"update"}}',now()-interval '9 days'),
      ('work-far','work-boulder','https://nature.example/work','{"description":{"old":"","new":"Bouldering.","mode":"update"}}',now()-interval '2 days');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl",status,"reviewedAt","reviewedBy","appliedFields","reviewerNotes") VALUES
      ('work-done','work-denver','https://arts.example/work','APPROVED',now()-interval '1 hour','admin@campfit.test','{description}','Checked the studio page.'),
      ('work-done-far','work-boulder','https://nature.example/work','REJECTED',now()-interval '1 hour','admin@campfit.test','{}','Wrong program.');
    INSERT INTO "CrawlRun"(id,"startedAt",status,trigger,"campLog") VALUES
      ('work-fail',now()-interval '3 days','COMPLETED','SCHEDULED','[{"campId":"work-denver","status":"error","error":"timeout: slow"}]'),
      ('work-ok',now()-interval '2 days','COMPLETED','SCHEDULED','[{"campId":"work-denver","status":"no_changes"}]');`);
}

async function cleanup() {
  await getTestPool().query(`DELETE FROM "CrawlRun" WHERE id LIKE 'work-%'; DELETE FROM "Camp" WHERE id LIKE 'work-%'`);
}

test('the Work page separates work that needs staff, scheduled checks and resolutions', async ({ page }) => {
  await cleanup();
  await seed();
  try {
    await login(page, 'admin');
    await expect(page.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
    const work = page.getByRole('region', { name: 'Work', exact: true });
    await expect(work.getByRole('link', { name: /Needs you$/ })).toHaveAttribute('aria-current', 'page');
    // The board previews each kind briefly. Full lists are one link away.
    const groups = work.locator('section[id^="work-group-"]');
    await expect(groups.first()).toBeVisible();
    for (const group of await groups.all()) {
      expect(await group.locator('li[data-work-kind]').count()).toBeLessThanOrEqual(3);
      await expect(group.getByRole('link', { name: 'Open queue' })).toHaveAttribute('href', /^\/admin\//);
    }
    await expect(work).not.toContainText('Needs a person');
    await page.goto('/admin?work=needs&all=proposal#work');
    const changes = work.getByRole('region', { name: /Camp changes/ });
    const open = changes.getByRole('listitem').filter({ hasText: 'Work Denver Pottery' });
    await expect(open).toContainText('Description');
    await expect(open).toContainText('9 days');
    await expect(open.getByRole('link', { name: 'Review evidence' })).toHaveAttribute(
      'href',
      '/admin/changes/work-open?campId=work-denver',
    );
    await expect(changes).toContainText('Work Boulder Climbing');
    expect(await expectWorkRows(page)).toBeGreaterThan(0);

    await openWorkLane(page, 'Being handled');
    await expect(page).toHaveURL(/\/admin\?work=handled#work$/);
    await expect(work.getByRole('link', { name: 'Review evidence' })).toHaveCount(0);
    await expectWorkRows(page);

    await openWorkLane(page, 'Resolved');
    const done = work.getByRole('listitem').filter({ hasText: 'Checked the studio page.' });
    await expect(done).toContainText('Approved · 1 field applied');
    await expect(done.getByRole('link', { name: 'Decision record' })).toHaveAttribute('href', '/admin/changes/work-done');
    await expect(done.getByRole('link', { name: 'Source page ↗' })).toHaveAttribute('href', 'https://arts.example/work');
    const recovered = work.getByRole('listitem').filter({ hasText: 'Crawl succeeded after a failure' }).filter({ hasText: 'Work Denver Pottery' });
    await expect(recovered.getByRole('link', { name: 'Successful crawl' })).toHaveAttribute('href', '/admin/crawls?runId=work-ok');
    await expect(recovered.getByRole('link', { name: 'Earlier failure' })).toHaveAttribute('href', '/admin/crawls?runId=work-fail');
    await expect(work.getByText('Wrong program.')).toBeVisible();
    // Older decisions are one link away. Adding a record is the only other link out.
    await expect(work.getByRole('link', { name: 'Full decision history' })).toHaveAttribute('href', '/admin/drafts?tab=history');
    const add = work.getByRole('navigation', { name: 'Add a record' });
    await expect(add.getByRole('link')).toHaveCount(2);
    await expect(add.getByRole('link', { name: 'Add camp' })).toHaveAttribute('href', '/admin/camps/new');
    // Charts and outcome figures are not on the Work page.
    await expect(page.getByRole('region', { name: 'Outcomes' })).toHaveCount(0);

    // They are on Insights, with the activity period.
    await page.goto('/admin/insights?period=7');
    await expect(page.getByRole('heading', { level: 1, name: 'Insights', exact: true })).toBeVisible();
    const outcomes = page.getByRole('region', { name: 'Outcomes' });
    await expect(outcomes.getByTestId('metric-recovery')).toContainText(/% of \d+ failing listings/);
    await expect(page.getByRole('region', { name: 'After a search' })).toBeVisible();
    await expect(outcomes.getByTestId('metric-coverage')).toContainText('Correction reports closed');
    await expect(outcomes.getByTestId('metric-cost')).toContainText('Pricing is not configured');
    await expect(outcomes.getByTestId('metric-age')).toContainText(/median for \d+ open items/);
  } finally {
    await cleanup();
  }
});

test('moderators see only their communities, without model usage, at 320 pixels in both themes', async ({ page }) => {
  await cleanup();
  await seed();
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    await login(page, 'moderator');
    const work = page.getByRole('region', { name: 'Work', exact: true });
    await page.goto('/admin?work=needs&all=proposal#work');
    const alerts = page.getByRole('region', { name: 'Work alerts' });
    await expect(alerts.getByRole('link', { name: /Waiting over 7 days/ })).toHaveAttribute('href', '/admin/changes/work-open?campId=work-denver');
    await expect(alerts.locator('a[href*="work-far"]')).toHaveCount(0);
    await expect(work).toContainText('Work Denver Pottery');
    await expect(work).not.toContainText('Work Boulder Climbing');
    // Private requests are for site admins only.
    await expect(work.getByRole('region', { name: /Private requests/ })).toHaveCount(0);
    await expect(work.locator('li[data-work-kind="request"]')).toHaveCount(0);
    await page.goto('/admin/insights');
    const outcomes = page.getByRole('region', { name: 'Outcomes' });
    await expect(outcomes.getByTestId('metric-age')).toBeVisible();
    await expect(outcomes.getByTestId('metric-cost')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'After a search' })).toHaveCount(0);
    await expect(outcomes).not.toContainText('Review and extraction quality');
    await page.goto('/admin?work=needs#work');
    await openWorkLane(page, 'Resolved');
    await expect(work).toContainText('Checked the studio page.');
    await expect(work).not.toContainText('Wrong program.');
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      for (const lane of ['needs', 'handled', 'resolved']) {
        await page.goto('/admin?work=' + lane + '#work');
        await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
        const overflow = await page.locator('main').last().evaluate((main) => main.scrollWidth - main.clientWidth);
        expect(overflow, colorScheme + ' ' + lane).toBeLessThanOrEqual(2);
        if (lane !== 'resolved') await expectWorkRows(page);
        const small = await page
          .locator('#work a')
          .evaluateAll((links) => links.filter((a) => a.getBoundingClientRect().height < 44).map((a) => a.textContent));
        expect.soft(small, colorScheme + ' ' + lane + ' touch targets').toEqual([]);
        await page.addScriptTag({ content: axe.source });
        const violations = await page.evaluate(async () => {
          const result = await (window as typeof window & { axe: typeof axe }).axe.run(
            { include: [['#work']] },
            { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } },
          );
          return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map((n) => n.target) }));
        });
        expect.soft(violations, colorScheme + ' ' + lane).toEqual([]);
      }
      // Outcome figures moved to Insights with the same checks.
      await page.goto('/admin/insights');
      await expect(page.getByRole('region', { name: 'Outcomes' })).toBeVisible();
      const overflow = await page.locator('main').last().evaluate((main) => main.scrollWidth - main.clientWidth);
      expect(overflow, colorScheme + ' insights').toBeLessThanOrEqual(2);
      await page.addScriptTag({ content: axe.source });
      const violations = await page.evaluate(async () => {
        const result = await (window as typeof window & { axe: typeof axe }).axe.run(
          { include: [['[aria-labelledby="outcomes-heading"]']] },
          { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } },
        );
        return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map((n) => n.target) }));
      });
      expect.soft(violations, colorScheme + ' insights').toEqual([]);
    }
  } finally {
    await cleanup();
  }
});
