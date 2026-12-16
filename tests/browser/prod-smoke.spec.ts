import { expectCrawlFollowUp, expectRefreshFilters } from '../refresh-controls';
import { expectMailPanel } from '../mail-panel';
import { expect, test, type Page, type Request } from '@playwright/test';

const appOrigin = new URL(requiredEnv('PROD_SMOKE_BASE_URL')).origin;
const mutatingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

test('production smoke keeps public, auth, and admin review surfaces healthy', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectBrowserErrors(page);
  const adminReviewPath = requiredEnv('PROD_SMOKE_ADMIN_REVIEW_PATH');

  // Exercise the deployed request adapter without adding a synthetic view.
  const activity = await page.request.post('/api/activity', {
    headers: { Origin: appOrigin, 'X-CampFit-Action': 'home', 'Sec-GPC': '1', DNT: '1' },
  });
  expect(activity.status()).toBe(204);

  for (const name of ['insights','speed-insights']) {
    const script = await page.request.get('/_vercel/'+name+'/script.js');
    expect(script.ok()).toBe(true);
    expect(script.headers()['content-type']).toContain('javascript');
  }
  await expectOkNavigation(page, '/');
  await expect(page.getByRole('heading', { name: /find camps in/i })).toBeVisible();

  const directory = await expectOkNavigation(page, '/c/denver');
  if (process.env.EXPECTED_RELEASE_SHA) {
    expect(directory?.headers()['x-campfit-revision'], 'Live release').toBe(process.env.EXPECTED_RELEASE_SHA);
  }
  await expect(page.getByRole('heading').first()).toBeVisible();
  await expect(page.getByLabel('Sort camps')).toBeEnabled();
  await page.getByLabel('Sort camps').selectOption('price');
  await expect(page.getByText(/Camps without a weekly rate appear last/)).toBeVisible();

  await expectOkNavigation(page, '/c/denver/calendar');
  await expect(page.getByLabel('Find a camp on the calendar')).toBeEnabled();
  await expectOkNavigation(page, '/c/boulder');
  await expect(page.getByRole('button', { name: 'Follow Boulder' })).toBeVisible();
  await expectOkNavigation(page, '/bot');
  await expect(page.getByRole('heading', { name: 'About CampFitBot' })).toBeVisible();
  await expectOkNavigation(page, '/contact');
  await expect(page.getByRole('link', { name: 'Sign in to send a message' })).toBeVisible();

  await expectOkNavigation(page, '/invite');
  await expect(page.getByRole('button', { name: 'Create Account' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();

  await expectOkNavigation(page, '/auth/forgot-password');
  await expect(page.getByRole('heading', { name: /reset your password/i })).toBeVisible();

  await signIn(page);
  const blockedMutations = await blockFirstPartyMutations(page);
  await expect(page.getByRole('region', { name: 'Following', exact: true })).toBeVisible();
  await expect(page.locator('#weekly')).toContainText('Weekly email');
  await expect(page.getByRole('button', { name: 'Invite a friend' })).toBeVisible();
  await expectOkNavigation(page, '/plan');
  await expect(page.getByRole('button', { name: 'Create private plan' })).toBeVisible();
  await expectOkNavigation(page, '/contact');
  await expect(page.getByRole('button', { name: 'Send private message' })).toBeDisabled();

  await expectOkNavigation(page, '/admin');
  await expectMailPanel(page);
  const history = page.getByRole('region', { name: 'Operations history' });
  const day = history.getByLabel('Inspect a day');
  await expect(day).toBeEnabled();
  await expect(day.locator('option')).toHaveCount(15);
  await day.selectOption('13');
  await expect(day).toHaveValue('13');
  for (const name of ['Discovery', 'Reviews', 'AI usage', 'Crawls']) {
    const metric = history.getByRole('button', { name, exact: true });
    await metric.click();
    await expect(metric).toHaveAttribute('aria-pressed', 'true');
    await expect(day).toHaveValue('');
  }
  await expectOutcomes(page);
  await expectWorkLanes(page);
  await expectOkNavigation(page, '/admin/camps');
  const records = page.getByRole('list', { name: 'Camp records' });
  await expect(records).toBeVisible();
  const details = records.getByRole('button', { name: /^Details for / }).first();
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await details.click();
  await expect(details).toHaveAttribute('aria-expanded', 'true');
  await details.click();
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  console.log('Active camp records', await records.getByRole('listitem').count());
  await expectOkNavigation(page, '/admin/trust');
  await expect(page.getByRole('region', { name: 'Review flags' })).toBeVisible();
  const adminMenu = page.getByRole('navigation', { name: 'Admin navigation' });
  await expect(adminMenu.getByRole('link', { name: 'Staff flags' })).toHaveAttribute('aria-current', 'page');

  const flagStatus = page.getByRole('navigation', { name: 'Flag status' });
  await expect(flagStatus).toBeVisible();
  const open = flagStatus.getByRole('link', { name: /^Open · / });
  await expect(open).toHaveAttribute('aria-current', 'page');
  const openCount = Number((await open.innerText()).split('·')[1]);
  expect(Number.isInteger(openCount)).toBe(true);
  await expect(page.getByRole('region', { name: 'Review flags' }).getByRole('article')).toHaveCount(Math.min(openCount, 25));
  console.log('Open staff flags', openCount);
  await expect(page.getByRole('searchbox', { name: 'Search staff flags' })).toBeVisible();
  await expectOkNavigation(page, '/admin/trust?view=history');
  await expect(page.getByRole('heading', { name: 'Verification history' })).toBeVisible();

  // Check queue availability without opening a live report or starting a crawl.
  await expectOkNavigation(page, '/admin/review?tab=reports');
  await expect(page.getByRole('heading', { name: 'Camp changes' })).toBeVisible();
  await expect(page.getByText('No pending listing corrections', { exact: true })
    .or(page.getByRole('article').getByRole('button', { name: 'Mark reviewed' })).first()).toBeVisible();
  await expectOkNavigation(page, '/admin/directory?filter=hours');
  await expect(page.getByText(/(?:sessions have|session has) no start or end time/)).toBeVisible();
  await expectOkNavigation(page, '/admin/directory?filter=sources');
  await expect(page.getByText(/session dates checked by AI in the \d{4} season/)).toBeVisible();
  await expectOkNavigation(page, '/admin/directory?community=boulder');
  await expect(page.locator('select[name=community]')).toHaveValue('boulder');
  await expectOkNavigation(page, '/admin/crawls');
  await expect(page.getByRole('region', { name: 'Directory coverage' })).toContainText(/\d+ eligible for manual refresh/, { timeout: 15_000 });

  // Resolve the deployed role and private snapshot store without sending a prompt.
  const setup = await page.request.get('/api/admin/crawl/models');
  expect(setup.ok()).toBe(true);
  const { readiness } = await setup.json();
  expect(readiness?.ready, readiness?.reason ?? 'Missing crawl readiness').toBe(true);

  await expectOkNavigation(page, '/admin/crawls/coverage');
  await expect(page.getByRole('region', { name: 'Public listings' })).toContainText('crawled successfully in 30 days');
  await expectRefreshFilters(page);
  await expectOkNavigation(page, '/admin/crawl-failures');
  await expect(page.getByRole('heading', { name: 'Listing checks', exact: true })).toBeVisible();
  await expect(adminMenu.getByRole('link', { name: 'Listing checks' })).toHaveAttribute('aria-current', 'page');
  const checks = page.getByRole('region', { name: 'Camps to check' });
  const total = await checks.getByRole('listitem').count();
  if (total > 0) {
    await expect(checks.getByRole('heading')).toHaveText(total + (total === 1 ? ' camp' : ' camps') + ' to check');
    await expect(checks.getByRole('link')).toHaveCount(total);
  } else {
    await expect(page.getByRole('heading', { name: 'No listing checks due' })).toBeVisible();
  }
  console.log('Listing checks due', total);
  await page.getByRole('navigation', { name: 'Related queues' }).getByRole('link', { name: 'Crawler diagnostics' }).click();
  await expect(page.getByRole('heading', { name: 'Crawler diagnostics', exact: true })).toBeVisible();
  await expect(adminMenu.getByRole('link', { name: 'Crawler diagnostics' })).toHaveAttribute('aria-current', 'page');
  await expectCrawlFollowUp(page);
  await expectOkNavigation(page, adminReviewPath);

  await expect(page.getByRole('heading', { name: 'Survey review workbench' })).toBeVisible();
  await expect(page.getByText('Browser fixture')).toBeVisible();
  await expect(page.locator('.survey-workbench-embed .workbench-shell')).toBeVisible();
  await expect(page.getByTestId('survey-review-trail')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Saved Survey decisions' })).toBeVisible();

  await page.waitForTimeout(3_000);
  expect(errors.consoleErrors, 'console.error output').toEqual([]);
  expect(errors.pageErrors, 'page errors').toEqual([]);
  expect(errors.requestFailures, 'unexpected request failures').toEqual([]);
  expect(blockedMutations, 'blocked first-party mutating requests').toEqual([]);
});

// Outcome metrics on the dashboard already loaded. Values change daily, so
// only check that each always-present metric rendered a value.
async function expectOutcomes(page: Page) {
  const outcomes = page.getByRole('region', { name: 'Outcomes', exact: true });
  await expect(outcomes).toBeVisible();
  for (const id of ['metric-recovery', 'metric-repeat', 'metric-age', 'metric-corrections']) {
    await expect(outcomes.getByTestId(id).getByRole('heading')).toBeVisible();
    await expect(outcomes.getByTestId(id).locator('strong').first()).toHaveText(/\S/);
  }
}

// Switch lanes with the board's own links (client navigations, read-only
// GETs). Never follow a row's action link, which would open a real proposal
// or record. Every lane may be empty.
async function expectWorkLanes(page: Page) {
  const work = page.getByRole('region', { name: 'Work', exact: true });
  const lanes = work.getByRole('navigation', { name: 'Work status' });
  const lanesShown = [
    { key: 'needs', title: 'Needs you', empty: 'Nothing needs a decision right now.' },
    { key: 'handled', title: 'Being handled', empty: 'No listings are waiting on automatic checks.' },
    { key: 'resolved', title: 'Resolved', empty: 'No decisions or automatic fixes were recorded in the last 14 days.' },
  ];
  await expect(lanes.getByRole('link')).toHaveCount(lanesShown.length);
  for (const [index, lane] of lanesShown.entries()) {
    const link = lanes.getByRole('link', { name: new RegExp(lane.title + '$') });
    if (index > 0) {
      await link.click();
      await expect(page).toHaveURL(new RegExp('[?&]work=' + lane.key + '(?:[&#]|$)'));
    }
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(work.getByRole('heading', { level: 3, name: lane.title, exact: true })).toBeVisible();
    const filled = lane.key === 'resolved'
      ? work.getByText(/ by staff · \d+ automatic$/)
      : work.getByRole('link', { name: 'Open queue', exact: true });
    await expect(work.getByText(lane.empty, { exact: true }).or(filled).first()).toBeVisible();
  }
}

async function signIn(page: Page) {
  const email = process.env.PLAYWRIGHT_ADMIN_EMAIL;
  const password = process.env.PLAYWRIGHT_ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error('PLAYWRIGHT_ADMIN_EMAIL and PLAYWRIGHT_ADMIN_PASSWORD are required for production smoke.');
  }

  await expectOkNavigation(page, '/auth/login');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
}

async function expectOkNavigation(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
  expect(response, `navigation response for ${path}`).not.toBeNull();
  expect(response?.ok(), `navigation status for ${path}: ${response?.status()}`).toBe(true);
  return response;
}

function collectBrowserErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const requestFailures: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error' && !isIgnorableConsoleError(message.text())) {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
  page.on('requestfailed', (request) => {
    if (!isIgnorableRequestFailure(request)) {
      requestFailures.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText ?? 'unknown failure'}`);
    }
  });

  return { consoleErrors, pageErrors, requestFailures };
}

async function blockFirstPartyMutations(page: Page) {
  const blocked: string[] = [];
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (isFirstPartyRequest(request) && mutatingMethods.has(request.method().toUpperCase())) {
      blocked.push(`${request.method()} ${request.url()}`);
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return blocked;
}

function isIgnorableRequestFailure(request: Request) {
  const failure = request.failure()?.errorText ?? '';
  const url = request.url();
  if (!isFirstPartyRequest(request)) return true;
  if (failure.includes('ERR_ABORTED') && url.includes('/_next/static/')) return true;
  // A fast cross-page navigation can cancel a deferred analytics download.
  // The exact script endpoints are checked independently before navigation.
  if (failure.includes('ERR_ABORTED') && request.resourceType() === 'script' &&
    /^\/_vercel\/(speed-)?insights\/script\.js$/.test(new URL(url).pathname)) return true;
  return failure.includes('ERR_ABORTED') && (url.includes('_rsc=') || request.resourceType() === 'fetch');
}

function isIgnorableConsoleError(text: string) {
  return text.includes('net::ERR_ABORTED') && text.includes('_rsc=');
}

function isFirstPartyRequest(request: Request) {
  return new URL(request.url()).origin === appOrigin;
}

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for production smoke.`);
  return value;
}
