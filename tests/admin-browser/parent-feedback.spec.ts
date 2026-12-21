import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { denverDate } from '../../lib/types';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('parent feedback protects small groups, returns from login and supports edits and removal', async ({ page, request }) => {
  const db = getTestPool();
  const year = Number(denverDate().slice(0, 4)) - 1;
  const path = '/c/denver/camps/pf-browser';
  const api = '/api/camps/pf-browser/feedback';
  const publicState = async () => {
    const res = await request.get(api);
    expect(res.headers()['cache-control']).toContain('no-store');
    return res.json();
  };
  try {
    await db.query(`
      INSERT INTO "Camp" (id,slug,name,"campType",category,"websiteUrl","communitySlug","directoryStatus")
      VALUES ('pf-browser','pf-browser','Fixture Art','SUMMER_DAY','ARTS','https://example.org','denver','PUBLISHED');
      INSERT INTO "User"(id,email,name) SELECT 'pf-voter-'||n, 'pf-voter-'||n||'@example.org','Test' FROM generate_series(1,4) n;
      INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('pf-save','parent','pf-browser');
      INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
        VALUES ('pf-week','pf-browser','Art','${year}-07-10','${year}-07-14');
      INSERT INTO "SavedSession"(save,session) VALUES ('pf-save','pf-week');
    `);
    await db.query(`INSERT INTO "ParentFeedback" ("userId","campId",year,answer,tags)
      SELECT id,'pf-browser',$1,'yes','{pickup}' FROM "User" WHERE id LIKE 'pf-voter-%'`, [year]);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(path);
    const panel = page.getByTestId('parent-feedback');
    // Sign-in can remount the lazy panel during hydration. Hover scrolls the
    // heading into view and resolves it again if the original node detaches.
    const heading = panel.getByRole('heading', { name: 'Parent feedback', exact: true });
    await heading.hover();
    await expect(panel).toContainText('Results appear after 5');
    await panel.getByRole('link', { name: /Sign in to answer/ }).click();
    await page.getByPlaceholder('you@example.com').fill('parent@campfit.test');
    await page.getByPlaceholder('••••••••').fill('fixture-only');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    const form = panel.getByRole('form', { name: 'Your feedback' });
    await expect(form).toBeVisible();
    await expect(form.locator('input:checked')).toHaveCount(0);
    await page.addScriptTag({ content: axe.source });
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
      const violations = await page.evaluate(async () => {
        const result = await (window as typeof window & { axe: typeof axe }).axe.run('#parent-feedback', {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map(n => n.target) }));
      });
      expect.soft(violations, colorScheme).toEqual([]);
    }
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await form.getByText(String(year), { exact: true }).click();
    await form.getByText('Maybe', { exact: true }).click();
    await form.getByText('Pickup', { exact: true }).click();
    const save = form.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await form.getByLabel(/My child attended/).check();
    await save.click();
    await expect(panel).toContainText('80%');
    expect(await publicState()).toMatchObject({ signedIn: false, mine: [], summary: { count: 5, yesPercent: 80, tags: ['pickup'] } });
    await panel.getByLabel('Edit your ' + year + ' answer').click();
    await form.getByText('Yes', { exact: true }).click();
    await form.getByLabel(/My child attended/).check();
    await save.click();
    await expect(panel).toContainText('100%');
    await page.goto('/dashboard');
    const invite = page.getByRole('link', { name: 'Went here? Share feedback' });
    await expect(page.getByText('Fixture Art', { exact: true }).first()).toBeVisible();
    await expect(invite).toHaveCount(0);
    await page.goto(path);
    await heading.hover();
    await panel.getByLabel('Remove your ' + year + ' answer').click();
    await expect(panel).toContainText('Results appear after 5');
    expect((await publicState()).summary).toBeNull();
    await page.goto('/dashboard');
    await expect(invite).toHaveAttribute('href', path + '#parent-feedback');
    await invite.click();
    await expect(form).toBeVisible();
  } finally {
    await db.query(`DELETE FROM "SavedCamp" WHERE id='pf-save';
      DELETE FROM "Camp" WHERE id='pf-browser';
      DELETE FROM "User" WHERE id LIKE 'pf-voter-%'`);
  }
});
