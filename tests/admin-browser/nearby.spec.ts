import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { SUMMER_WEEKS } from '../../lib/types';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

test('nearby search stays local from the home page through both lists and calendars', async ({ page, context }) => {
  const db = getTestPool();
  const clean = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'nearby-fixture-%'`);
  await clean();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,zip,address,"campType",category)
      VALUES ('nearby-fixture-a','nearby-fixture-a','Nearby Studio','denver','Denver',null,'1100 Fillmore St','SUMMER_DAY','ARTS'),
        ('nearby-fixture-b','nearby-fixture-b','Nearby Mountain','denver','Golden','80401','','SUMMER_DAY','ARTS'),
        ('nearby-fixture-c','nearby-fixture-c','Nearby Mystery','denver','Denver',null,'','SUMMER_DAY','ARTS')`);
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
      SELECT id, 'Summer session', $1, $2 FROM "Camp" WHERE id LIKE 'nearby-fixture-%'`,
    [SUMMER_WEEKS[1].start,SUMMER_WEEKS[1].end]);
    const leaks: string[] = [];
    page.on('request', request => {
      if (/80206|39\.73037/.test(request.url() + request.postData())) leaks.push(request.resourceType());
    });
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/');
    await page.getByLabel('Search your city').fill('80206');
    await page.getByRole('link', { name: 'Camps within 10 miles of 80206' }).click();
    await expect(page).toHaveURL(/\/c\/colorado$/);
    const search = page.getByLabel('Search camps', { exact: true });
    await search.fill('Nearby');
    const cards = page.locator('.camp-card');
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('Nearby Studio');
    await expect(cards).toContainText('About 0.2 mi');
    await expect(page.getByText(/1 camp hidden/)).toBeVisible();
    const near = page.getByRole('button', { name: /Within .* mi of/ });
    await near.click();
    await page.getByLabel('Colorado ZIP').fill('99999');
    await page.getByRole('button', { name: 'Apply distance' }).click();
    await expect(page.getByText(/Enter a five-digit/)).toBeVisible();
    await page.getByLabel('Colorado ZIP').fill('80206');
    await page.getByRole('combobox', {name: 'Distance'}).selectOption('25');
    await page.getByRole('button', { name: 'Apply distance' }).click();
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText('Nearby Studio');
    await expect(cards.last()).toContainText('Camp ZIP estimate');
    await cards.first().getByRole('heading').click();
    await expect(page).toHaveURL(/camps\/nearby-fixture-a/);
    await page.goBack();
    await expect(near).toHaveText(/25 mi/);
    await expect(search).toHaveValue('Nearby');
    await page.getByRole('link',{name:'Summer calendar'}).click();
    await expect(near).toHaveText(/25 mi/);
    await expect(page.locator('.calendar-row').first()).toContainText('Nearby Studio');
    await expect(page.locator('body')).not.toContainText('Nearby Mystery');
    expect(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage,history.state]))).not.toMatch(/80206|39\.73037/);
    expect(leaks).toEqual([]);
    await page.getByRole('button', { name: 'Clear distance' }).click();
    await expect(page.getByText('Nearby Mystery', {exact:true})).toBeVisible();

    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({latitude:39.73037,longitude:-104.95251});
    for (const path of ['/c/denver','/c/denver/calendar']) {
      await page.goto(path);
      await page.getByRole('button',{name:'Near me',exact:true}).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole('button',{name:'Use my location'}).click();
      await expect(near).toHaveText(/my location/);
      await expect(page.getByText('Nearby Studio',{exact:true}).first()).toBeVisible();
      await expect(page.getByText('Nearby Mountain',{exact:true})).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole('button',{name:'Near me',exact:true})).toBeEnabled();
      await expect(page.getByText('Nearby Mountain',{exact:true}).first()).toBeVisible();
    }
    expect(leaks).toEqual([]);
  } finally {
    await clean();
  }
});
