import { expect, test } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';
import { SUMMER_WEEKS } from '../../lib/types';

// A timestamp, request ID or history key can contain the ZIP by chance.
// Check the raw value and decode ASCII escapes even in mixed form/JSON data.
function containsLocation(value: string) {
  const location = /(?<!\d)80206(?!\d)|39\.73037|104\.95251/;
  return location.test(value) || location.test(value.replace(/%([\da-f]{2})/gi,
    (_, hex) => String.fromCharCode(parseInt(hex, 16))));
}

test('location check distinguishes ZIPs and coordinates from timestamps', () => {
  expect(containsLocation('?dt=1797475580206')).toBe(false);
  for (const value of ['?zip=80206', '/80206/', 'Denver%2080206', 'zip=%38%30%32%30%36',
    '{"lat":39.73037}', 'lng=-104%2E95251']) {
    expect(containsLocation(value), value).toBe(true);
  }
});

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
      const parts = { url: request.url(), body: request.postData(), headers: JSON.stringify(request.headers()) };
      for (const [part, value] of Object.entries(parts)) {
        if (value && containsLocation(value)) {
          leaks.push(`${request.method()} ${new URL(request.url()).origin} ${request.resourceType()} ${part}`);
        }
      }
    });
    // Observe even blocked requests, without loading third-party scripts on the test origin.
    await page.route(url => url.hostname !== '127.0.0.1', route => route.abort());
    const assertLocal = async () => {
      const state = await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage, history.state]));
      expect(containsLocation(state)).toBe(false);
      expect(leaks).toEqual([]);
    };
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
    // The compact chip opens the distance fields inside Filters.
    const near = page.getByRole('button', { name: /Change distance$/ });
    await near.click();
    await expect(page.getByRole('button', { name: 'Toggle filters' })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByLabel('ZIP code', { exact: true })).toBeFocused();
    // Another market's ZIP gets a hint instead of an empty list.
    await page.getByLabel('ZIP code', { exact: true }).fill('78701');
    await page.getByRole('button', { name: 'Apply distance' }).click();
    await expect(page.getByText(/78701 is in Austin. Enter a Colorado ZIP such as 80206/)).toBeVisible();
    await page.getByLabel('ZIP code', { exact: true }).fill('99999');
    await page.getByRole('button', { name: 'Apply distance' }).click();
    await expect(page.getByText(/Enter a five-digit/)).toBeVisible();
    await page.getByLabel('ZIP code', { exact: true }).fill('80206');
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
    await assertLocal();
    await page.getByRole('button', { name: 'Clear distance' }).click();
    await expect(page.getByText('Nearby Mystery', {exact:true})).toBeVisible();

    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({latitude:39.73037,longitude:-104.95251});
    for (const path of ['/c/denver','/c/denver/calendar']) {
      await page.goto(path);
      // One tap beside Filters, without opening them.
      await page.getByRole('button',{name:'Camps near my location'}).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(near).toHaveText(/my location/);
      await expect(page.getByText('Nearby Studio',{exact:true}).first()).toBeVisible();
      await expect(page.getByText('Nearby Mountain',{exact:true})).toHaveCount(0);
      await assertLocal();
      await page.reload();
      await expect(page.getByRole('button',{name:'Camps near my location'})).toBeEnabled();
      await expect(page.getByText('Nearby Mountain',{exact:true}).first()).toBeVisible();
    }
    await assertLocal();
  } finally {
    await clean();
  }
});

test('one tap on the home page opens camps near the device, or falls back to a ZIP', async ({ page, context }) => {
  const db = getTestPool();
  const clean = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'locate-fixture-%'`);
  await clean();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,address,"campType",category)
      VALUES ('locate-fixture-a','locate-fixture-a','Locate Studio','denver','Denver','1100 Fillmore St','SUMMER_DAY','ARTS')`);
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate") VALUES ('locate-fixture-a','Summer session',$1,$2)`,
      [SUMMER_WEEKS[1].start, SUMMER_WEEKS[1].end]);
    await page.addInitScript(() => {
      const original = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...args) => {
        (window as unknown as { prompts: number }).prompts = ((window as unknown as { prompts?: number }).prompts ?? 0) + 1;
        return original(...args);
      };
    });
    const count = () => page.evaluate(() => (window as unknown as { prompts?: number }).prompts ?? 0);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/');
    const search = page.getByLabel('Search your city');
    const locate = page.getByRole('button', { name: 'Camps near my location' });
    // Visiting, focusing and typing never ask for the location.
    await search.click();
    await search.fill('Denv');
    expect(await count()).toBe(0);

    // Denied: a friendly message, and the ZIP search stays focused.
    await locate.click();
    await expect(page.locator('#home-locate-error')).toHaveText(/Location is off for CampFit. Enter a ZIP code instead./);
    await expect(search).toBeFocused();
    await expect(page).toHaveURL(/\/$/);
    // On a list, the same message offers the ZIP field in Filters.
    await page.goto('/c/colorado');
    await page.getByRole('button', { name: 'Camps near my location' }).click();
    await expect(page.getByText('Location is off for CampFit. Enter a ZIP code instead.')).toBeVisible();
    await page.getByRole('button', { name: 'Enter a ZIP' }).click();
    await expect(page.getByLabel('ZIP code', { exact: true })).toBeFocused();
    await expect(page.getByLabel('ZIP code', { exact: true })).toHaveAttribute('placeholder', '80206');
    await page.goto('/');

    // A browser without location sharing gets the same ZIP fallback.
    const bare = await context.newPage();
    await bare.addInitScript(() => Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true }));
    await bare.goto('/');
    await bare.getByRole('button', { name: 'Camps near my location' }).click();
    await expect(bare.locator('#home-locate-error')).toHaveText('This browser can’t share your location. Enter a ZIP code instead.');
    await expect(bare.getByLabel('Search your city')).toBeFocused();
    await bare.close();

    await context.grantPermissions(['geolocation']);
    // Repeated taps each use the current position, never a cached earlier one.
    // Far from every supported area: no other market is chosen.
    await context.setGeolocation({ latitude: 35.687, longitude: -105.938 });
    await locate.click();
    await expect(page.locator('#home-locate-error')).toHaveText(/doesn’t cover your location yet/);
    // A supported area without published camps.
    await context.setGeolocation({ latitude: 30.2672, longitude: -97.7431 });
    await locate.click();
    await expect(page.locator('#home-locate-error')).toHaveText('Austin camps are coming soon. Enter a ZIP code to check another area.');

    await context.setGeolocation({ latitude: 39.73037, longitude: -104.95251 });
    await locate.click();
    await expect(page).toHaveURL(/\/c\/colorado$/);
    await expect(page.getByRole('button', { name: /Change distance$/ })).toContainText('Within 10 mi of my location');
    await page.getByLabel('Search camps', { exact: true }).fill('Locate Studio');
    await expect(page.locator('.camp-card')).toContainText('Locate Studio');
    expect(await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage, history.state]))).not.toMatch(/39\.73|104\.95/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await clean();
  }
});
