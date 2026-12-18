import { expectCrawlFollowUp, expectRefreshFilters } from '../refresh-controls';
import { expectMailPanel } from '../mail-panel';
import { expect, test, type Page, type Request } from '@playwright/test';

const appOrigin = new URL(requiredEnv('PROD_SMOKE_BASE_URL')).origin;
const mutatingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

test('production smoke keeps public, auth, and admin review surfaces healthy', async ({ page }) => {
  test.setTimeout(150_000);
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
  // Leaving the directory cancels icons still downloading, so those aborts
  // are ignored below. Check here that an icon is really served.
  const icon = await page.locator('img[src^="/provider-icon/"]').first().getAttribute('src');
  const served = await page.request.get(icon!);
  expect(served.ok(), 'provider icon status ' + served.status()).toBe(true);
  expect(served.headers()['content-type']).toMatch(/^image\//);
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
  await expect(page.getByRole('heading', { level: 1, name: 'Work', exact: true })).toBeVisible();
  await expectOperationsChat(page);
  await expectWorkLanes(page);
  // Charts, outcome figures and mail status are on Insights.
  await expectOkNavigation(page, '/admin/insights');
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
  await expect(askLauncher(page)).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Corrections', exact: true })).toBeVisible();
  await expect(page.getByText('No open corrections', { exact: true })
    .or(page.getByRole('article').getByRole('button', { name: 'Mark reviewed' })).first()).toBeVisible();
  await expectOkNavigation(page, '/admin/camps?view=hours');
  await expect(page.getByText(/(?:sessions have|session has) no start or end time/)).toBeVisible();
  await expectOkNavigation(page, '/admin/camps?view=sources');
  await expect(page.getByText(/session dates checked by AI in the \d{4} season/)).toBeVisible();
  await expectOkNavigation(page, '/admin/camps?view=public&community=boulder');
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
  await expect(page.getByRole('heading', { name: 'Source checks', exact: true })).toBeVisible();
  await expect(adminMenu.getByRole('link', { name: 'Source checks' })).toHaveAttribute('aria-current', 'page');
  const checks = page.getByRole('region', { name: 'Camps to check' });
  const total = await checks.getByRole('listitem').count();
  if (total > 0) {
    await expect(checks.getByRole('heading')).toHaveText(total + (total === 1 ? ' camp' : ' camps') + ' to check');
    await expect(checks.getByRole('link')).toHaveCount(total);
  } else {
    await expect(page.getByRole('heading', { name: 'No source checks due' })).toBeVisible();
  }
  console.log('Source checks due', total);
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
  // The launcher is here too, but stays closed: no investigation of a live proposal.
  await expect(askLauncher(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('dialog', { name: 'Ask CampFit', exact: true })).toBeHidden();

  await page.waitForTimeout(3_000);
  expect(errors.consoleErrors, 'console.error output').toEqual([]);
  expect(errors.pageErrors, 'page errors').toEqual([]);
  expect(errors.requestFailures, 'unexpected request failures').toEqual([]);
  expect(blockedMutations, 'blocked first-party mutating requests').toEqual([]);
});

// One paid question on manual opt-in, with up to two model calls and no retries.
// Failures name the check and omit the answer.
test.describe('opt-in chat model probe', () => {
  test.describe.configure({ retries: 0 });
  test.skip(process.env.PROD_SMOKE_CHECK_CHAT_MODEL !== 'true', 'Paid chat model probe runs only on manual opt-in.');

  test('operations chat answers one typed question with the live model', async ({ page }, testInfo) => {
    check(testInfo.retry === 0, 'Paid chat model probe must not retry');
    test.setTimeout(150_000);

    await signIn(page);
    const blockedMutations = await blockFirstPartyMutations(page);

    const status = await chatAvailability(page);
    check(status.available, 'Chat model is available');

    const answer = await chatPost(page, { message: 'Is daily refresh running? Give a brief site health summary.' }, 90_000);
    // Distinguish the two common failures without printing a live reply.
    if (answer.mode === 'tools') {
      check(!answer.reply.startsWith('Model unavailable (the request failed or timed out)'),
        'Model request completed without a transport error or timeout');
      check(!answer.reply.startsWith('Model unavailable (it returned an unusable answer)'),
        'Model returned usable output');
    }
    check(answer.mode === 'model', 'Typed question answered by the model');
    check(answer.model === status.standard, 'Answer names the configured standard model');
    check(answer.reply.trim().length >= 40, 'Model reply has substance');
    check(answer.reply.trim().split(/\s+/).length >= 8, 'Model reply has several words');
    check(!/^Model (?:unavailable|limit)/.test(answer.reply.trim()), 'Model reply is not a fallback note');
    check(hasNumericMetric(answer.card), 'Answer card shows a numeric aggregate');

    check(blockedMutations.length === 0, 'No browser mutations during the model probe');
  });
});

// Outcome metrics on Insights, already loaded. Values change daily, so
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

/** The fixed Ask CampFit bubble, not the sidebar entry of the same name. */
function askLauncher(page: Page) {
  return page.getByRole('button', { name: 'Ask CampFit', exact: true }).locator('xpath=self::*[not(ancestor::nav)]');
}

// Operations chat: the corner launcher opens the panel over the dashboard,
// where the composer and report control render. Opening is client-only; the
// mutation block above would record any POST. Then the signed-in API is checked
// directly. Never click a chip or Ask: that would POST from the browser, which
// stays blocked. The explicit report makes no model call.
async function expectOperationsChat(page: Page) {
  const work = page.getByRole('region', { name: 'Work', exact: true });
  const launcher = askLauncher(page);
  await expect(launcher).toBeVisible();
  await expect(launcher).toHaveAttribute('aria-expanded', 'false');
  await expect(launcher).toBeEnabled({ timeout: 15_000 });
  await launcher.click();
  const ask = page.getByRole('dialog', { name: 'Ask CampFit', exact: true });
  await expect(ask).toBeVisible();
  // The panel opens where the bubble sits, so the bubble steps out of the way.
  await expect(launcher).toBeHidden();
  await expect(work).toBeVisible();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(ask.getByRole('combobox', { name: 'Chat model' })).toHaveValue('standard');
  await expect(ask.getByRole('textbox', { name: 'Ask CampFit', exact: true })).toBeEditable();
  await expect(ask.getByRole('group', { name: 'Live reports' })
    .getByRole('button', { name: 'Site health', exact: true })).toBeEnabled();
  await ask.getByRole('button', { name: /^Close/ }).click();
  await expect(ask).toBeHidden();
  await expect(launcher).toBeFocused();

  const status = await chatAvailability(page);
  const catalog = await chatRequest(page, 'GET', undefined, 30_000, '/models');
  check(isPlainObject(catalog) && Object.keys(catalog).length === 1 && Array.isArray(catalog.models)
    && (!status.available || catalog.models.length > 0)
    && catalog.models.every((entry: unknown) => isPlainObject(entry) && Object.keys(entry).length === 3
      && isText(entry.label) && isText(entry.provider) && entry.id === `${entry.label}@${entry.provider}`),
    'Configured chat choices contain only model and provider labels');
  const guide = await chatPost(page, { message: 'What can you help with?' }, 30_000);
  check(guide.mode === 'tools' && !guide.model && guide.card.title === 'What Ask CampFit can do'
    && guide.reply.includes('preview a change') && guide.reply.includes('recrawl'), 'Chat explains available admin actions without inference');
  const health = await chatPost(page, { tool: 'health', message: 'Site health' }, 30_000);
  check(health.mode === 'tools', 'Site health report answers from live tools');
  check(health.model === undefined, 'Site health report names no model');
  check(health.tool === 'health', 'Site health report is the health tool');
  check(health.reply.trim().length > 0, 'Site health report has a summary');
  check(health.card.title === 'System health', 'Site health card title');
  const labels = new Set((health.card.metrics ?? []).map((metric) => metric.label));
  check(['Daily refresh', 'Public listings', 'Failing', 'Incidents'].every((label) => labels.has(label)),
    'Site health card shows its core metrics');
  check(hasNumericMetric(health.card), 'Site health card shows a numeric aggregate');
}

type ChatCardShape = {
  title: string;
  metrics?: { label: string; value: string }[];
  rows?: { title: string; detail: string; href?: string }[];
  link?: { label: string; href: string };
};
type ChatAnswerShape = { reply: string; mode: string; model?: string; tool: string; card: ChatCardShape };
type ChatStatusShape = { available: boolean; standard: string; retry?: string };

const chatTools = new Set(['health', 'work', 'failures', 'reviews', 'coverage', 'usage', 'listing']);

/** GET model labels. No model call. */
async function chatAvailability(page: Page): Promise<ChatStatusShape> {
  const body = await chatRequest(page, 'GET', undefined, 30_000);
  const status = body as Partial<ChatStatusShape> | null;
  check(isPlainObject(status), 'Chat availability is an object');
  check(Object.keys(status!).every((key) => ['available', 'standard', 'retry'].includes(key)),
    'Chat availability has only model labels');
  check(typeof status!.available === 'boolean', 'Chat availability flag is boolean');
  check(isText(status!.standard), 'Chat availability names the standard model');
  check(status!.retry === undefined || (isText(status!.retry) && status!.retry !== status!.standard),
    'Chat availability retry label is distinct when present');
  return status as ChatStatusShape;
}

async function chatPost(page: Page, data: Record<string, string>, timeout: number): Promise<ChatAnswerShape> {
  const answer = await chatRequest(page, 'POST', data, timeout) as Partial<ChatAnswerShape> | null;
  check(isPlainObject(answer), 'Chat answer is an object');
  check(Object.keys(answer!).every((key) => ['reply', 'mode', 'model', 'tool', 'card'].includes(key)),
    'Chat answer has only contract fields');
  check(typeof answer!.reply === 'string', 'Chat answer has a reply');
  check(answer!.mode === 'tools' || answer!.mode === 'model', 'Chat answer mode is known');
  check(answer!.model === undefined || isText(answer!.model), 'Chat answer model label is text');
  check(typeof answer!.tool === 'string' && chatTools.has(answer!.tool), 'Chat answer tool is allowlisted');
  check(isCard(answer!.card), 'Chat answer card matches the contract');
  return answer as ChatAnswerShape;
}

/**
 * Signed-in, same-origin request outside the browser's mutation block. No
 * redirects are followed. Errors are constant so no answer, data, or URL is
 * printed.
 */
async function chatRequest(page: Page, method: 'GET' | 'POST', data: Record<string, string> | undefined, timeout: number, suffix: '' | '/models' = '') {
  let status = 0;
  let type = '';
  let cache = '';
  let text = '';
  try {
    const response = await page.request.fetch('/api/admin/chat' + suffix, {
      method,
      maxRedirects: 0,
      failOnStatusCode: false,
      timeout,
      ...(method === 'POST'
        ? { headers: { Origin: appOrigin, 'Content-Type': 'application/json' }, data: JSON.stringify(data) }
        : {}),
    });
    status = response.status();
    type = response.headers()['content-type'] ?? '';
    cache = response.headers()['cache-control'] ?? '';
    text = await response.text();
    await response.dispose();
  } catch {
    throw new Error(`Operations chat ${method} did not complete.`);
  }
  check(status === 200, `Operations chat ${method} returned OK without a redirect`);
  check(type.includes('application/json'), `Operations chat ${method} returned JSON`);
  check(cache.includes('no-store'), `Operations chat ${method} is not cached`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Operations chat ${method} returned unreadable JSON.`);
  }
}

function isCard(card: unknown): card is ChatCardShape {
  if (!isPlainObject(card)) return false;
  const { title, metrics, rows, link } = card as Record<string, unknown>;
  if (!isText(title)) return false;
  if (metrics !== undefined && !(Array.isArray(metrics) && metrics.every((metric) =>
    isPlainObject(metric) && typeof metric.label === 'string' && typeof metric.value === 'string'))) return false;
  if (rows !== undefined && !(Array.isArray(rows) && rows.every((row) =>
    isPlainObject(row) && typeof row.title === 'string' && typeof row.detail === 'string' &&
    (row.href === undefined || isInternalHref(row.href))))) return false;
  return link === undefined || (isPlainObject(link) && typeof link.label === 'string' && isInternalHref(link.href));
}

function hasNumericMetric(card: ChatCardShape) {
  return (card.metrics ?? []).some((metric) => /^\d[\d,]*(?:\.\d+)?%?$/.test(metric.value.trim()));
}

function isInternalHref(value: unknown) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//');
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Boolean assertion with a constant message: never prints received data. */
function check(condition: boolean, message: string) {
  expect(condition, message).toBe(true);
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
  // A navigation cancels provider icons that are still downloading. The
  // directory check above fetches one icon and requires an image.
  if (failure.includes('ERR_ABORTED') && request.resourceType() === 'image' &&
    new URL(url).pathname.startsWith('/provider-icon/')) return true;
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
