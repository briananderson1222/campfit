import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type locationBatches from '../../data/venue-repairs/locations-2027.json';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

const locations2027 = JSON.parse(readFileSync('data/venue-repairs/locations-2027.json', 'utf8')) as typeof locationBatches;

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

async function openCatalogFromWork(page: Page) {
  await page.goto('/admin');
  await page.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198/admin');
  await page.getByRole('link', { name: 'Review catalog findings' }).click();
  await expect(page).toHaveURL(/\/admin\/source-checks#catalog$/);
  const panel = page.locator('details#catalog');
  await expect(panel).toHaveAttribute('open', '');
  return panel;
}

// A calendar year that has fully ended.
const today = new Date();
const past = today.getFullYear() - 2;

async function cleanup() {
  await getTestPool().query(`DELETE FROM "Camp" WHERE id LIKE 'cf-%'; DELETE FROM "Provider" WHERE id LIKE 'cf-%'`);
}

test('a moderator approves a suggested catalog fix from Work with its evidence, on a phone', async ({ page }) => {
  await cleanup();
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Provider"(id,name,slug,"communitySlug","websiteUrl") VALUES
      ('cf-river','Fixture River Arts','cf-river','denver','https://riverarts-fixture.org'),
      ('cf-river-austin','Fixture River Arts','cf-river-austin','austin','https://riverarts-fixture.org');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","applicationUrl","organizationName","providerId","campType",category) VALUES
      ('cf-unlinked','cf-unlinked','Fixture Pottery','denver','https://riverarts-fixture.org/pottery',NULL,'Fixture River Arts',NULL,'SUMMER_DAY','ARTS'),
      ('cf-manual','cf-manual','Fixture Needs Provider','denver','https://other-fixture.org/',NULL,NULL,NULL,'SUMMER_DAY','ARTS'),
      ('cf-austin','cf-austin','Fixture Austin Paint','austin','https://riverarts-fixture.org/paint',NULL,'Fixture River Arts',NULL,'SUMMER_DAY','ARTS'),
      ('cf-booking','cf-booking','Fixture Dance','denver','https://reg-fixture.org/dance','https://reg-fixture.org/book?season=${past}',NULL,'cf-river','SUMMER_DAY','ARTS')`);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = await openCatalogFromWork(page);
    await expect(panel.locator('summary')).toContainText('ready to fix');
    await panel.getByRole('button', { name: /^Ready to fix · \d+$/ }).click();
    const rows = panel.getByRole('list', { name: 'Catalog findings' });
    await expect(rows).not.toContainText('Fixture Austin Paint');

    const fix = panel.getByRole('group', { name: 'Suggested fix for Fixture Pottery' });
    await expect(fix).toContainText('Link to Fixture River Arts');
    await expect(fix.getByRole('list', { name: 'Evidence' })).toContainText('riverarts-fixture.org');
    await expect(fix.getByRole('list', { name: 'Evidence' })).toContainText('Organization “Fixture River Arts”');
    const booking = panel.getByRole('group', { name: 'Suggested fix for Fixture Dance' });
    await expect(booking).toContainText(`Remove the ${past} registration link`);
    // A manual correction goes straight to the field in the editor.
    await expect(
      rows.locator('li').filter({ hasText: 'Fixture Dance' }).getByRole('link', { name: 'Edit Fixture Dance' }),
    ).toHaveAttribute('href', '/admin/camps/cf-booking#camp-applicationUrl');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await fix.getByRole('button', { name: 'Apply: Link to Fixture River Arts' }).click();
    await expect(panel.getByRole('group', { name: 'Suggested fix for Fixture Pottery' })).toHaveCount(0);
    const saved = await db.query(`SELECT "providerId" FROM "Camp" WHERE id='cf-unlinked'`);
    expect(saved.rows[0].providerId).toBe('cf-river');
    const log = await db.query(`SELECT "changedBy" FROM "CampChangeLog" WHERE "campId"='cf-unlinked'`);
    expect(log.rows).toEqual([{ changedBy: 'moderator@campfit.test' }]);
    // The other community's listing was never offered and is unchanged.
    const austin = await db.query(`SELECT "providerId" FROM "Camp" WHERE id='cf-austin'`);
    expect(austin.rows[0].providerId).toBeNull();

    // The manual provider shortcut must focus the field without nesting its term and description in an extra wrapper.
    await panel.getByRole('button', { name: /^Providers ·/ }).click();
    await rows.getByRole('link', { name: 'Edit Fixture Needs Provider' }).click();
    const field = page.locator('dl > #camp-provider');
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport();
    await expect(field.locator(':scope > dt')).toHaveText('Organization');
    await expect(field.getByRole('button', { name: 'Edit organization' })).toBeVisible();
  } finally {
    await cleanup();
  }
});

test('a moderator reviews grouped upcoming catalog venues and fills approved blanks on a phone', async ({ page }) => {
  await cleanup();
  const db = getTestPool();
  try {
    await db.query(`INSERT INTO "Provider"(id,name,slug,"communitySlug") VALUES ('cf-venue','Fixture Studio','cf-venue','denver');
      INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","providerId","campType",category,city,address,"registrationOpenDate","fieldSources") VALUES
      ('cf-clay','cf-clay','Fixture Clay','denver','https://studio.example/clay','cf-venue','SUMMER_DAY','ARTS','Denver','',current_date+3,
       jsonb_build_object('address',jsonb_build_object('approvedAt',now()-interval '1 day','sourceUrl','https://studio.example/clay',
         'excerpt','Camp meets at 2020 Clay St, Denver, CO 80211.'))),
      ('cf-draw','cf-draw','Fixture Draw','denver','https://studio.example/draw','cf-venue','SUMMER_DAY','ARTS','Denver','',current_date+5,NULL)`);
    await page.setViewportSize({ width: 375, height: 812 });
    const panel = await openCatalogFromWork(page);
    await panel.getByRole('button', { name: /^Upcoming ·/ }).click();
    const group = panel.getByRole('list', { name: 'Findings for Fixture Studio' });
    await expect(group.getByRole('link', { name: /^Edit / }).first()).toHaveAccessibleName('Edit Fixture Clay');
    await expect(group.getByRole('group', { name: 'Venue hint for Fixture Clay' })).toContainText('2020 Clay St, CO 80211');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await group.getByRole('button', { name: 'Apply: Fill from the provider page' }).click();
    await expect(panel.getByRole('link', { name: 'Edit Fixture Clay' })).toHaveCount(0);
    await expect(panel.getByRole('link', { name: 'Edit Fixture Draw' })).toBeVisible();
    const rows = await db.query(`SELECT address,state,zip FROM "Camp" WHERE "providerId"='cf-venue' ORDER BY id`);
    expect(rows.rows).toEqual([{ address: '2020 Clay St', state: 'CO', zip: '80211' }, { address: '', state: null, zip: null }]);
  } finally {
    await cleanup();
  }
});

test('a flag about fees stays visible while its reviewed street is approved, on a phone', async ({ page }) => {
  await cleanup();
  const db = getTestPool();
  const r = locations2027.flatMap((b) => b.repairs).find((x) => x.slug === 'altitude-all-sports-football')!;
  await db.query(
    `INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl",city,address,"campType",category)
     VALUES ('cf-flagged',$1,'Fixture Flagged Football','denver',$2,$3,$4,'SUMMER_DAY','SPORTS')`,
    [r.slug, r.url, r.city, r.expectedAddress],
  );
  await db.query(`INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy")
    VALUES ('cf-flag','CAMP','cf-flagged','Two pages show different fees','staff-fixture')`);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, 'moderator', '/admin');
    const panel = page.locator('details#catalog');
    await panel.locator('summary').click();
    await panel.getByRole('button', { name: /^Reviewed venues · \d+$/ }).click();
    const context = panel.getByRole('list', { name: 'Context for Fixture Flagged Football' });
    await expect(context.getByRole('link', { name: /Two pages show different fees/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const fix = panel.getByRole('group', { name: 'Suggested fix for Fixture Flagged Football' });
    await fix.getByRole('button', { name: 'Apply: Fill missing venue details' }).click();
    await expect(fix).toHaveCount(0);
    const { rows } = await db.query(`SELECT address, state, zip FROM "Camp" WHERE id='cf-flagged'`);
    expect(rows[0]).toEqual({ address: r.address, state: r.state, zip: r.zip });
    const flag = await db.query(`SELECT status FROM "ReviewFlag" WHERE id='cf-flag'`);
    expect(flag.rows[0].status).toBe('OPEN');
  } finally {
    await db.query(`DELETE FROM "ReviewFlag" WHERE id='cf-flag'`);
    await cleanup();
  }
});
