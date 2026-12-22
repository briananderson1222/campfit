import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);
const slot = '1234567890';
const reset = () => getTestPool().query('UPDATE "AdSettings" SET enabled=false,slot=NULL,version=version+1');

async function login(page: Page, role: string, next: string) {
  await page.goto('/auth/login?next=' + next);
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + next);
}

/** Stands in for Google. `status` is how it answers each ad request. */
async function google(context: BrowserContext, status: 'filled' | 'unfilled' | 'blocked') {
  const calls: string[] = [];
  await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { value: false }));
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1')
      return route.continue({ headers: { ...route.request().headers(), 'x-vercel-ip-country': 'US' } });
    if (!url.hostname.endsWith('googlesyndication.com')) return route.abort();
    calls.push(url.href);
    if (status === 'blocked') return route.abort();
    return route.fulfill({ contentType: 'text/javascript', body: `
      const fill = () => document.querySelectorAll('ins.adsbygoogle:not([data-ad-status])').forEach((i) => i.dataset.adStatus = '${status}');
      window.adNpa = window.adsbygoogle.requestNonPersonalizedAds; fill(); window.adsbygoogle.push = fill;` });
  });
  return calls;
}
const ad = (page: Page) => page.getByRole('complementary', { name: 'Advertisements' });
const bottom = (page: Page) => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

test('an admin turns ads on and off, and only signed-out visitors see the ad', async ({ page, context, browser }) => {
  try {
    await login(page, 'admin', '/admin');
    await page.goto('/admin/insights#ads');
    const panel = page.getByRole('region', { name: /^Ads · / });
    await expect(panel).toContainText('Ads · Off');
    await panel.getByLabel('Ad unit ID').fill(slot);
    await panel.getByRole('button', { name: 'Turn ads on' }).click();
    await expect(panel).toContainText('Ads · On');

    const guest = await browser.newContext({ baseURL: 'http://127.0.0.1:3198', viewport: { width: 320, height: 740 } });
    const calls = await google(guest, 'filled');
    const visit = await guest.newPage();
    await visit.goto('/c/denver');
    await expect(visit.getByRole('heading', { level: 1 })).toBeVisible();
    expect(calls).toEqual([]);
    await bottom(visit);
    await expect(ad(visit)).toBeVisible();
    await expect(ad(visit).getByRole('link', { name: 'Free accounts don’t see ads' })).toHaveAttribute('href', '/auth/login?next=%2Fc%2Fdenver');
    expect(calls).toHaveLength(1);
    expect(await visit.evaluate(() => (window as unknown as { adNpa: number }).adNpa)).toBe(1);
    expect(await visit.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    if (process.env.CAMPFIT_AD_SHOT) {
      await visit.setViewportSize({ width: 1280, height: 800 });
      await bottom(visit);
      await visit.screenshot({ path: process.env.CAMPFIT_AD_SHOT });
    }
    // The same visitor with a free account.
    await login(visit, 'parent', '/dashboard');
    calls.length = 0;
    await visit.goto('/c/denver');
    const answer = visit.waitForResponse('**/api/ads');
    await bottom(visit);
    expect(await (await answer).json()).toBeNull();
    await expect(ad(visit)).toHaveCount(0);
    expect(calls).toEqual([]);
    await guest.close();

    await panel.getByRole('button', { name: 'Turn ads off' }).click();
    await expect(panel).toContainText('Ads · Off');
    await expect(panel.getByLabel('Ad unit ID')).toHaveValue(slot);
  } finally {
    await reset();
  }
});

test('an unfilled or blocked ad leaves no gap, and declining analytics loads nothing', async ({ browser }) => {
  try {
    await getTestPool().query('UPDATE "AdSettings" SET enabled=true,slot=$1,version=version+1', [slot]);
    for (const status of ['unfilled', 'blocked'] as const) {
      const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3198' });
      const calls = await google(context, status);
      const page = await context.newPage();
      await page.goto('/c/denver');
      await bottom(page);
      await expect.poll(() => calls.length).toBe(1);
      await expect(page.locator('aside:has(ins.adsbygoogle)')).toBeHidden();
      await context.close();
    }
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3198' });
    const calls = await google(context, 'filled');
    await context.addInitScript(() => localStorage.setItem('cf:analytics:v2', JSON.stringify({ allow: false })));
    const page = await context.newPage();
    const asked: string[] = [];
    page.on('request', (r) => r.url().endsWith('/api/ads') && asked.push(r.url()));
    await page.goto('/c/denver');
    await bottom(page);
    await page.waitForTimeout(1500);
    expect([asked, calls]).toEqual([[], []]);
    await context.close();
  } finally {
    await reset();
  }
});
