import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { SUMMER_WEEKS } from '../../lib/types';
import { areas } from '../../lib/communities';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('Albuquerque and Austin open once published and never mix with Colorado', async ({ page }) => {
  const db = getTestPool();
  const clean = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'pilot-fixture-%'`);
  await clean();
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    // Staff can assign an empty pilot area, but families see no directory yet.
    for (const slug of ['albuquerque', 'austin']) expect((await page.request.get('/c/' + slug)).status()).toBe(404);
    await page.goto('/');
    const search = page.getByLabel('Search your city');
    await search.fill('87102');
    await expect(page.getByText('Albuquerque camps are coming soon.')).toBeVisible();
    await expect(page.locator('a[href^="/c/colorado"]')).toHaveCount(0);

    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,state,address,"campType",category,"directoryStatus")
      VALUES ('pilot-fixture-abq','pilot-fixture-abq','Sandia Explorers','albuquerque','Rio Rancho',null,'1 Main St','SUMMER_DAY','ARTS','PUBLISHED'),
        ('pilot-fixture-atx','pilot-fixture-atx','Barton Creek Club','austin','Austin','TX','2 Main St','SUMMER_DAY','ARTS','PUBLISHED'),
        ('pilot-fixture-draft','pilot-fixture-draft','Draft Mesa Camp','albuquerque','Albuquerque',null,'','SUMMER_DAY','ARTS','DRAFT')`);
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
      SELECT id, 'Summer session', $1, $2 FROM "Camp" WHERE id LIKE 'pilot-fixture-%'`, [SUMMER_WEEKS[1].start, SUMMER_WEEKS[1].end]);

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('your area');
    await expect(page.locator('a.city-picker-card[href="/c/albuquerque"]')).toContainText('Albuquerque, NM');
    await expect(page.locator('a.city-picker-card[href="/c/austin"]')).toContainText('Austin, TX');
    for (const [term, href] of [['abq', '/c/albuquerque'], ['ATX', '/c/austin']]) {
      await search.fill(term);
      await expect(page.locator('a.city-picker-card')).toHaveAttribute('href', href);
      await expect(page.getByRole('link', { name: 'Explore all Colorado' })).toHaveCount(0);
    }
    await search.fill('Rio Rancho');
    await expect(page.getByRole('link', { name: 'All camps in Rio Rancho' })).toHaveAttribute('href', '/c/albuquerque?city=Rio+Rancho');
    await search.fill('78701');
    await page.getByRole('link', { name: 'Camps within 10 miles of 78701' }).click();
    await expect(page).toHaveURL(/\/c\/austin$/);
    await expect(page.getByRole('heading', { name: 'Austin camps', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Multiple cities' })).toHaveCount(0);

    await page.goto('/c/albuquerque');
    await expect(page.locator('.camp-card')).toHaveCount(1);
    await page.locator('.camp-card').getByRole('heading').click();
    await expect(page).toHaveURL(/\/c\/albuquerque\/camps\/pilot-fixture-abq/);
    await expect(page.getByRole('link', { name: /Check drive time/ })).toHaveAttribute('href', /Rio%20Rancho%2C%20NM$/);

    // Colorado's list, calendar and comparisons keep pilot listings out.
    for (const path of ['/c/colorado', '/c/colorado/calendar']) {
      await page.goto(path + '?city=Rio+Rancho');
      await expect(page.getByText('One of these places is unavailable')).toBeVisible();
    }
    await page.goto('/c/colorado');
    const camps = page.getByLabel('Search camps', { exact: true });
    for (const name of ['Sandia Explorers', 'Barton Creek Club']) {
      await camps.fill(name);
      await expect(page.getByText('No camps found')).toBeVisible();
    }
    await page.goto('/c/colorado/compare?camps=pilot-fixture-abq,pilot-fixture-atx');
    await expect(page.getByText(/Sandia Explorers|Barton Creek Club/)).toHaveCount(0);
  } finally {
    await clean();
  }
});

test('a phone finds all three states at launch scale and searches across them', async ({ page }) => {
  const db = getTestPool();
  const clean = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'market-fixture-%'`);
  await clean();
  try {
    // Two camps in each of the ten Colorado areas, three in Albuquerque and four in Austin.
    const rows = [
      ...areas.flatMap((a) => [1, 2].map((n) => [a.slug, a.cities[0], `${a.name} Camp ${n}`])),
      ...['Albuquerque', 'Rio Rancho', 'Corrales'].map((city) => ['albuquerque', city, `${city} Explorers`]),
      ...['Austin', 'Austin', 'Round Rock', 'Cedar Park'].map((city, n) => ['austin', city, `${city} Club ${n}`]),
    ];
    for (const [i, [community, city, name]] of rows.entries()) {
      await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,"campType",category)
        VALUES ($1,$1,$2,$3,$4,'SUMMER_DAY','ARTS')`, ['market-fixture-' + i, name, community, city]);
    }
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
      SELECT id, 'Summer session', $1, $2 FROM "Camp" WHERE id LIKE 'market-fixture-%'`, [SUMMER_WEEKS[1].start, SUMMER_WEEKS[1].end]);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    const tiles = page.getByRole('navigation', { name: 'States' }).getByRole('link');
    await expect(tiles).toHaveCount(3);
    for (const [i, [code, name, href]] of [['CO', 'Colorado', '/c/colorado'], ['NM', 'Albuquerque', '/c/albuquerque'], ['TX', 'Austin', '/c/austin']].entries()) {
      await expect(tiles.nth(i)).toContainText(code);
      await expect(tiles.nth(i)).toContainText(name);
      await expect(tiles.nth(i)).toHaveAttribute('href', href);
      await expect(tiles.nth(i)).toBeInViewport();
    }
    await expect(page.getByRole('heading', { level: 2 })).toHaveText([/^Colorado/, /^New Mexico/, /^Texas/]);
    await expect(page.locator('#state-co a.city-picker-card')).toHaveCount(areas.length);
    await expect(page.getByRole('link', { name: /^All Colorado/ })).toHaveAttribute('href', '/c/colorado');
    await expect(page.getByText(/All (New Mexico|Texas)/)).toHaveCount(0);

    const search = page.getByLabel('Search your city');
    for (const term of ['tx', 'Texas']) {
      await search.fill(term);
      await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Texas']);
      await expect(page.locator('a.city-picker-card')).toHaveAttribute('href', '/c/austin');
      await expect(page.getByRole('link', { name: 'Explore all Colorado' })).toHaveCount(0);
    }
    for (const term of ['NM', 'new mexico', 'abq']) {
      await search.fill(term);
      await expect(page.locator('a.city-picker-card')).toHaveAttribute('href', '/c/albuquerque');
    }
    for (const [term, href] of [['Austin, TX', '/c/austin'], ['Albuquerque, NM', '/c/albuquerque']]) {
      await search.fill(term);
      await expect(page.locator('a.city-picker-card')).toHaveAttribute('href', href);
      await expect(page.getByRole('link', { name: /^All camps in/ }).first()).toHaveAttribute('href', href + '?city=' + term.split(',')[0]);
    }
    await search.fill('round');
    await expect(page.getByRole('link', { name: /All camps in Round Rock/ })).toHaveAttribute('href', '/c/austin?city=Round+Rock');
    await expect(page.getByRole('link', { name: /All camps in Round Rock/ })).toContainText('TX');
    await search.fill('colorado');
    await expect(page.locator('#state-co a.city-picker-card')).toHaveCount(areas.length);
    await expect(page.getByRole('link', { name: 'Explore all Colorado' })).toHaveAttribute('href', '/c/colorado');
    await search.fill('87102');
    await expect(page.getByRole('link', { name: 'Camps within 10 miles of 87102' })).toHaveAttribute('href', '/c/albuquerque');

    // Every state name stays whole on the narrowest phone, without sideways scrolling.
    await search.fill('');
    await page.setViewportSize({ width: 320, height: 640 });
    for (const i of [0, 1, 2]) {
      await expect(tiles.nth(i)).toBeInViewport();
      expect(await tiles.nth(i).evaluate((tile) => [...tile.children].every((c) => c.scrollWidth <= tile.clientWidth))).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const tops = await tiles.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
    expect(new Set(tops).size, 'all three states on one line').toBe(1);
    await page.setViewportSize({ width: 375, height: 812 });

    // A chosen place and Back keep the search.
    await search.fill('abq');
    await page.locator('a.city-picker-card').click();
    await expect(page.getByRole('heading', { name: 'Albuquerque camps', exact: true })).toBeVisible();
    await page.goBack();
    await expect(search).toHaveValue('abq');
    await search.fill('');
    await tiles.nth(2).click();
    await expect(page).toHaveURL(/\/c\/austin$/);
    await expect(page.locator('.camp-card')).toHaveCount(4);
  } finally {
    await clean();
  }
});
