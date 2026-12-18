import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);
const id = 'G-TEST000000';
async function login(page: Page, role: string) {
  await page.goto('/auth/login?next=/admin');
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198/admin');
}

test('only site admins can connect or disconnect a GA4 stream, and a stale choice cannot disconnect it', async ({
  page,
  browser,
}) => {
  const db = getTestPool();
  const moderator = await browser.newPage();
  try {
    // Audience settings are on Insights, for site admins only.
    await login(moderator, 'moderator');
    await moderator.goto('/admin/insights');
    await expect(moderator.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible();
    await expect(moderator.getByRole('region', { name: 'Google Analytics 4' })).toHaveCount(0);
    await login(page, 'admin');
    await page.goto('/admin/insights');
    const settings = page.getByRole('region', { name: 'Google Analytics 4' });
    await settings.getByText('Set up Google Analytics').click();
    await settings.getByLabel('Measurement ID').fill('GTM-BAD');
    await settings.getByRole('checkbox').check();
    await settings.getByRole('button', { name: 'Connect Google Analytics' }).click();
    expect(await (await page.request.get('/api/audience')).json()).toBeNull();
    await settings.getByLabel('Measurement ID').fill(id);
    await settings.getByRole('button', { name: 'Connect Google Analytics' }).click();
    await expect(settings).toContainText('Configured for ' + id);
    const data = await (await page.request.get('/api/audience')).json();
    expect(data).toEqual({ stream: id, version: expect.any(Number) });
    await settings.getByText('Disconnect stream').click();
    await db.query('UPDATE "AudienceSettings" SET version=version+1');
    await settings.getByRole('checkbox').check();
    await settings.getByRole('button', { name: 'Disconnect Google Analytics' }).click();
    await expect(settings.getByRole('alert')).toBeVisible();
    await expect(settings).toContainText('Configured for ' + id);
    await settings.getByRole('checkbox').check();
    await settings.getByRole('button', { name: 'Disconnect Google Analytics' }).click();
    await expect(settings).toContainText('Google Analytics 4 · Off');
    expect(await (await page.request.get('/api/audience')).json()).toBeNull();
  } finally {
    await moderator.close();
    await db.query('UPDATE "AudienceSettings" SET stream=null,version=version+1');
  }
});

test('only an opt-in on public pages starts GA4 and only coarse events leave the tab', async ({
  page,
  context,
}) => {
  const db = getTestPool();
  const requests: string[] = [];
  const tags: string[] = [];
  const real = process.env.CAMPFIT_TEST_GOOGLE_TAG;
  // A downloaded, configured tag can start its own destination during initialization.
  // Use its matching ID only under the network interception below.
  const stream = (real && process.env.CAMPFIT_TEST_GOOGLE_ID) || id;
  await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { value: false }));
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname === 'www.googletagmanager.com' && url.pathname === '/gtag/js') {
      tags.push(url.href);
      return route.fulfill(
        real
          ? { path: real, contentType: 'text/javascript' }
          : { body: `document.cookie='cfstats_ga=fixture; Path=/'`, contentType: 'text/javascript' },
      );
    }
    if (url.hostname.endsWith('google-analytics.com') || url.hostname.endsWith('analytics.google.com')) {
      requests.push(decodeURIComponent(req.url() + ' ' + (req.postData() ?? '')));
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  const controls = page.getByRole('region', { name: 'Optional analytics' });
  try {
    await db.query('UPDATE "AudienceSettings" SET stream=$1,version=version+1', [stream]);
    await context.addCookies(
      ['_ga', '_ga_B2FZ10RW3Y', '_ga_UNRELATED'].map((name) => ({
        name,
        value: 'legacy',
        url: 'http://127.0.0.1:3198/',
      })),
    );
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/c/denver?search=PRIVATE&zip=80222#TOKEN');
    await expect(controls).toBeVisible();
    const gaCookies = async () =>
      (await context.cookies()).map((c) => c.name).filter((n) => n.startsWith('_ga'));
    expect(await gaCookies()).toEqual(['_ga_UNRELATED']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(tags).toEqual([]);
    await controls.getByRole('button', { name: 'Decline' }).click();
    await page.reload();
    await expect(controls).toHaveCount(0);
    expect(tags).toEqual([]);
    await page.goto('/privacy');
    await controls.getByText('Allow analytics').click();
    await expect(controls).toContainText('Google Analytics is on');
    expect(tags).toEqual([]);
    await page.goto('/c/denver?search=PRIVATE&zip=80222&utm_source=spring-flyer&utm_medium=cpc&gclid=click-1#TOKEN', {
      referer: 'https://example.org/groups/parents?token=secret',
    });
    await expect.poll(() => tags.length).toBe(1);
    const frame = page.frames().find((f) => f.url().endsWith('audience-frame.html'))!;
    await page.getByTitle('Toggle filters').click();
    const commands = await frame.evaluate(() =>
      Array.from((window as unknown as { dataLayer: IArguments[] }).dataLayer)
        .filter((item) => ['event', 'config', 'consent', 'js', 'set'].includes(item[0]))
        .map((item) => Array.from(item)),
    );
    expect(commands.slice(0, 4).map((c) => c[0])).toEqual(['consent', 'set', 'js', 'config']);
    expect(commands[1][1]).toEqual(commands[3][2]);
    expect(commands).toContainEqual([
      'consent',
      'default',
      expect.objectContaining({ ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }),
    ]);
    expect(commands).toContainEqual([
      'config',
      stream,
      expect.objectContaining({
        send_page_view: false,
        cookie_prefix: 'cfstats',
        cookie_domain: 'none',
        cookie_expires: 180 * 86400,
        cookie_update: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      }),
    ]);
    expect(commands.filter((c) => c[1] === 'page_view')).toHaveLength(1);
    expect(commands).toContainEqual([
      'event',
      'open_filters',
      expect.objectContaining({
        page_title: 'directory',
        content_group: 'directory',
        area: 'denver',
        page_location: 'http://127.0.0.1:3198/c/denver?utm_source=spring-flyer&utm_medium=cpc&gclid=click-1',
        page_referrer: expect.stringMatching(/^https:\/\/example\.org\/(groups\/parents)?$/),
      }),
    ]);
    expect(JSON.stringify(commands)).not.toMatch(/PRIVATE|TOKEN|80222|secret/);
    if (real) {
      await expect.poll(() => requests.join(' ')).toContain('en=page_view');
      await expect.poll(() => requests.join(' ')).toContain('en=open_filters');
      expect(requests.join(' ').match(/en=page_view\b/g)).toHaveLength(1);
      expect(requests.join(' ')).not.toMatch(/PRIVATE|TOKEN|80222|secret|audience-frame/);
      expect(requests.join(' ')).toContain('dl=http://127.0.0.1:3198/c/denver?utm_source=spring-flyer');
    }
    await expect
      .poll(async () => (await context.cookies()).some((cookie) => cookie.name.startsWith('cfstats_')))
      .toBe(true);
    expect(await gaCookies()).toEqual(['_ga_UNRELATED']);
    if (real) {
      const cookies = (await context.cookies()).filter((c) => c.name.startsWith('cfstats_'));
      for (const cookie of cookies) {
        expect(cookie.expires).toBeLessThanOrEqual(Date.now() / 1000 + 180 * 86400 + 1);
      }
      const client = requests.find((r) => r.includes('en=page_view'))?.match(/[?&]cid=([^& ]+)/)?.[1];
      expect(client).toBeTruthy();
      await page.goto('/c/denver/calendar');
      await expect.poll(() => requests.filter((r) => r.includes('en=page_view')).length).toBe(2);
      expect(requests.find((r) => r.includes('/calendar') && r.includes('en=page_view'))).toContain(
        'cid=' + client,
      );
    }
    const beforePrivate = tags.length;
    await page.getByRole('link', { name: 'Privacy Policy' }).first().click();
    await expect(controls).toBeVisible();
    await expect(page.locator('iframe[src="/audience-frame.html"]')).toHaveCount(0);
    await page.goto('/provider');
    await expect(page.locator('iframe[src="/audience-frame.html"]')).toHaveCount(0);
    await page.goto('/privacy');
    await controls.getByText('Turn off').click();
    await expect(controls).toContainText('Google Analytics is off');
    expect((await context.cookies()).filter((cookie) => cookie.name.startsWith('cfstats_'))).toEqual([]);
    await page.goto('/c/denver');
    await expect(controls).toHaveCount(0);
    expect(tags).toHaveLength(beforePrivate);
    await context.clearCookies();
    await page.evaluate(() => localStorage.clear());
    await context.addInitScript(() =>
      Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }),
    );
    await page.goto('/c/denver');
    await expect(controls).toHaveCount(0);
    expect(tags).toHaveLength(beforePrivate);
    expect(await (await page.request.get('/api/audience', { headers: { DNT: '1' } })).json()).toBeNull();
  } finally {
    await db.query('UPDATE "AudienceSettings" SET stream=null,version=version+1');
  }
});
