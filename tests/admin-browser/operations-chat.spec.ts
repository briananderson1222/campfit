import axe from 'axe-core';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

async function login(page: Page, role: string, path = '/admin') {
  await page.goto(path);
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

// ---------------------------------------------------------------------------
// Floating Ask CampFit contract. Selectors and request shape live here only.

/** The fixed bottom-right bubble. The sidebar entry has the same name, so skip anything in a nav. */
function launcher(page: Page) {
  return page.getByRole('button', { name: 'Ask CampFit', exact: true }).locator('xpath=self::*[not(ancestor::nav)]');
}
/** The panel the bubble opens: non-modal beside the page, a covering modal under 40rem. */
function panel(page: Page) {
  return page.getByRole('dialog', { name: 'Ask CampFit' });
}
function closeButton(ask: Locator) {
  return ask.getByRole('button', { name: /^Close/ });
}
/** The sidebar entry, on desktop or inside the phone drawer. */
function sidebarAsk(nav: Locator) {
  return nav.getByRole('link', { name: 'Ask CampFit' }).or(nav.getByRole('button', { name: 'Ask CampFit' }));
}
/** Request field naming the current page (lib/admin/chat-page). A fixed key, never a URL, ID or query. */
const PAGE_FIELD = 'page';
/** A private admin page that deliberately has no page key. */
const UNMAPPED_PAGE = '/admin/users';
const REQUEST_FIELDS = new Set(['message', 'history', 'model', 'tool', 'query', PAGE_FIELD]);

async function openAsk(page: Page) {
  await launcher(page).click();
  const ask = panel(page);
  await expect(ask).toBeVisible();
  // The panel opens where the bubble sits, so the bubble steps out of the way.
  await expect(launcher(page)).toBeHidden();
  return ask;
}

/** Fixed, small and in the bottom-right corner of the viewport. */
async function expectCornerLauncher(page: Page) {
  const bubble = launcher(page);
  await expect(bubble).toBeVisible();
  expect(await bubble.evaluate((el) => getComputedStyle(el).position)).toBe('fixed');
  const box = (await bubble.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThan(view.width / 2);
  expect(view.width - (box.x + box.width)).toBeLessThanOrEqual(40);
  expect(view.height - (box.y + box.height)).toBeLessThanOrEqual(40);
  expect(view.width - (box.x + box.width)).toBeGreaterThanOrEqual(0);
  expect(view.height - (box.y + box.height)).toBeGreaterThanOrEqual(0);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

/** A page key is a bare slug, and nothing in the request echoes the address. */
function expectPageAware(body: Record<string, unknown>, leaks: string[]) {
  expect(Object.keys(body).filter((key) => !REQUEST_FIELDS.has(key))).toEqual([]);
  expect(body[PAGE_FIELD]).toMatch(/^[a-z][a-z0-9-]{0,39}$/);
  // Beyond the person's own words and earlier replies, everything here is added by the panel.
  const raw = JSON.stringify(Object.entries(body).filter(([key]) => key !== 'message' && key !== 'history'));
  for (const text of ['/admin', '127.0.0.1', 'http', '?', '#', '=', ...leaks]) expect(raw).not.toContain(text);
}

type Body = {
  message: string;
  history?: { role: string; content: string }[];
  model?: string;
  tool?: string;
  query?: string;
} & Record<string, unknown>;

// Only the model provider is simulated. Status and replies come back in the real contract.
async function mockChat(
  page: Page,
  status: { available: boolean; standard: string; retry?: string },
  answer: (body: Body, count: number, route: Route) => Promise<void>,
) {
  const bodies: Body[] = [];
  await page.route('**/api/admin/chat', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: status });
    const body = route.request().postDataJSON() as Body;
    bodies.push(body);
    await answer(body, bodies.length, route);
  });
  return bodies;
}

const LONG = ' Supporting detail.'.repeat(60);
const card = {
  title: 'Listings to check',
  metrics: [{ label: 'Need dates', value: '2' }],
  rows: [
    { title: 'Printmaking', detail: 'Closing date unclear', href: '/admin/camps/print', campId: 'print' },
    { title: 'Elsewhere', detail: 'Off-site link', href: 'https://evil.example/x' },
  ],
  link: { label: 'Open source checks', href: '/admin/source-checks' },
};

test('one corner launcher opens Ask CampFit over the dashboard and answers a live report without AI', async ({ page }) => {
  await login(page, 'admin');
  const work = page.getByRole('region', { name: 'Work', exact: true });
  await expect(work).toBeVisible();
  await expectCornerLauncher(page);
  await expect(launcher(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page)).toBeHidden();

  const ask = await openAsk(page);
  await expect(ask.getByRole('textbox', { name: 'Ask CampFit' })).toBeFocused();
  // A floating panel: the dashboard stays where it was, under and beside it.
  await expect(work).toBeVisible();
  expect((await ask.boundingBox())!.width).toBeLessThanOrEqual(640);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(ask).toContainText('Report buttons read live CampFit data with no AI cost.');
  await expect(ask).toContainText('Don’t include family names, emails or other personal details.');

  const sent = page.waitForRequest((r) => r.url().endsWith('/api/admin/chat') && r.method() === 'POST');
  await ask.getByRole('button', { name: 'Site health', exact: true }).click();
  const body = (await sent).postDataJSON() as Body;
  expect(body).toMatchObject({ message: 'Site health', tool: 'health', history: [] });
  expect(body.model).toBeUndefined();
  // The dashboard has no page key.
  expect(body).not.toHaveProperty(PAGE_FIELD);

  const conversation = ask.getByRole('list', { name: 'Conversation' });
  const answer = conversation.getByRole('article', { name: 'Answer: System health' });
  await expect(answer).toBeVisible();
  await expect(answer).toContainText('Live report · no AI');
  await expect(answer).not.toContainText('AI summary');
  await expect(answer.getByText('Public listings', { exact: true })).toBeVisible();
  await expect(answer.getByRole('link', { name: 'Open insights' })).toHaveAttribute('href', '/admin/insights');
  await expect(answer.getByRole('button', { name: 'Recent failures' })).toBeVisible();
  // The answer does not replace the dashboard.
  await expect(work).toBeVisible();

  // Close hands focus back to the launcher. The conversation is still there on reopen.
  await closeButton(ask).click();
  await expect(ask).toBeHidden();
  await expect(launcher(page)).toBeFocused();
  await expect(launcher(page)).toHaveAttribute('aria-expanded', 'false');
  await openAsk(page);
  await expect(answer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toBeHidden();
  await expect(launcher(page)).toBeFocused();

  // Off the dashboard the same launcher opens in place, on top of that page.
  const nav = page.getByRole('navigation', { name: 'Admin navigation' });
  await nav.getByRole('link', { name: /^Changes/ }).click();
  await expect(page).toHaveURL(/\/admin\/changes$/);
  const heading = page.getByRole('heading', { name: 'Camp changes' }).first();
  await expect(heading).toBeVisible();
  await expectCornerLauncher(page);
  await openAsk(page);
  await expect(page).toHaveURL(/\/admin\/changes$/);
  await expect(heading).toBeVisible();
  // The conversation came along from the dashboard.
  await expect(answer).toBeVisible();
  await closeButton(ask).click();
  await expect(launcher(page)).toBeFocused();

  // The sidebar entry opens it in place and focuses the composer.
  await sidebarAsk(nav).click();
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('textbox', { name: 'Ask CampFit' })).toBeFocused();
  await expect(page).toHaveURL(/\/admin\/changes(?:#ask)?$/);
  await expect(heading).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toBeHidden();

  // The sidebar's fallback link, /admin#ask, opens it over the Work page.
  await page.goto('/admin#ask');
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole('textbox', { name: 'Ask CampFit' })).toBeFocused();
  await expect(work).toBeVisible();
});

test('a help question answers without AI and requests name the page by key only', async ({ page }) => {
  // Real server, no mock: help is deterministic and costs no model call.
  await login(page, 'admin', '/admin/crawls/diagnostics?show=failed');
  const ask = await openAsk(page);
  const field = ask.getByRole('textbox', { name: 'Ask CampFit' });
  await field.fill('What can you help with?');
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/admin/chat') && r.method() === 'POST');
  const replied = page.waitForResponse((r) => r.url().endsWith('/api/admin/chat') && r.request().method() === 'POST');
  await field.press('Enter');
  const body = (await sent).postDataJSON() as Body;
  expect(body).toMatchObject({ message: 'What can you help with?', history: [] });
  expect(body.tool).toBeUndefined();
  expect(body.model).toBeUndefined();
  expectPageAware(body, ['crawls', 'failed', 'show=']);
  expect(body[PAGE_FIELD]).toBe('crawler-diagnostics');

  const response = await replied;
  expect(response.status()).toBe(200);
  const help = (await response.json()) as { reply: string; mode: string; model?: string };
  expect(help.mode).not.toBe('model');
  expect(help.model).toBeUndefined();
  expect(help.reply).toMatch(/site health/i);
  expect(help.reply).toMatch(/listing/i);
  const answer = ask.getByRole('list', { name: 'Conversation' }).getByRole('article', {
    name: 'Answer: Ask CampFit on Crawler diagnostics',
  });
  await expect(answer).toContainText(/site health/i);
  await expect(answer).toContainText('Crawler diagnostics');
  await expect(answer).not.toContainText('AI summary');
  // The page behind the panel is unchanged.
  await expect(page).toHaveURL(/\/admin\/crawls\/diagnostics\?show=failed$/);
  await expect(page.getByRole('heading', { name: 'Crawler diagnostics', exact: true })).toBeVisible();

  // A page without a key sends none.
  await page.goto(UNMAPPED_PAGE + '?q=admin%40campfit.test');
  const unmapped = await openAsk(page);
  const report = page.waitForRequest((r) => r.url().endsWith('/api/admin/chat') && r.method() === 'POST');
  await unmapped.getByRole('button', { name: 'Site health', exact: true }).click();
  const plain = (await report).postDataJSON() as Body;
  expect(plain).toMatchObject({ message: 'Site health', tool: 'health' });
  expect(plain).not.toHaveProperty(PAGE_FIELD);
  const extra = JSON.stringify(Object.entries(plain).filter(([key]) => key !== 'message' && key !== 'history'));
  for (const text of ['/admin', 'users', 'campfit.test', '?']) expect(extra).not.toContain(text);
  await expect(unmapped.getByRole('article', { name: 'Answer: System health' })).toBeVisible();
});

test('typed questions carry short history, show the model and never render model links', async ({ page }) => {
  const comment = 'Closing date looks wrong on the source page ' + Date.now();
  const bodies = await mockChat(
    page,
    { available: true, standard: 'crawler-standard', retry: 'crawler-retry' },
    (body, _, route) =>
      route.fulfill({
        json: {
          reply:
            'Printmaking needs a look.\n\n- First [click here](https://evil.example) <b>now</b>\n- Second **item**' +
            LONG,
          mode: 'model',
          model: body.model === 'retry' ? 'crawler-retry' : 'crawler-standard',
          tool: 'listing',
          card,
        },
      }),
  );
  try {
    await login(page, 'admin');
    const ask = await openAsk(page);
    await expect(ask).toContainText('Typed questions are answered by crawler-standard, the crawler model');
    const field = ask.getByRole('textbox', { name: 'Ask CampFit' });
    await expect(field).toHaveAttribute('maxlength', '4000');
    await field.fill('Which camps need dates?');
    await field.press('Enter');

    const conversation = ask.getByRole('list', { name: 'Conversation' });
    const answers = conversation.getByRole('article', { name: 'Answer: Listings to check' });
    await expect(answers).toHaveCount(1);
    const first = answers.first();
    await expect(first).toContainText('AI summary · crawler-standard');
    await expect(first).toContainText('First click here now');
    await expect(first.getByRole('link', { name: 'click here' })).toHaveCount(0);
    await expect(first.locator('b')).toHaveCount(0);
    await expect(first.getByRole('link', { name: 'Printmaking' })).toHaveAttribute('href', '/admin/camps/print#investigate');
    await expect(first.getByText('Elsewhere', { exact: true })).toBeVisible();
    await expect(first.getByRole('link', { name: 'Elsewhere' })).toHaveCount(0);
    await expect(first.getByRole('link', { name: /Open source checks/ })).toHaveAttribute(
      'href',
      '/admin/source-checks',
    );
    await expect(first.getByText('Need dates')).toBeVisible();
    expect(bodies[0]).toMatchObject({ message: 'Which camps need dates?', history: [] });
    expect(bodies[0].tool).toBeUndefined();

    // Follow-ups send the last six messages, each trimmed to 800 characters.
    for (const [i, question] of ['And Boulder?', 'Which one first?', 'Anything else?'].entries()) {
      await field.fill(question);
      await ask.getByRole('button', { name: 'Ask', exact: true }).click();
      await expect(answers).toHaveCount(i + 2);
    }
    expect(bodies[1].history).toHaveLength(2);
    expect(bodies[1].history![0]).toEqual({ role: 'user', content: 'Which camps need dates?' });
    expect(bodies[3].history).toHaveLength(6);
    expect(bodies[3].history![0].role).toBe('user');
    for (const entry of bodies[3].history!) expect(entry.content.length).toBeLessThanOrEqual(800);
    expect(bodies[3].history!.some((entry) => entry.content.length === 800)).toBe(true);

    // The stronger model is offered only because it differs from the standard one.
    await answers.last().getByRole('button', { name: 'Ask again with crawler-retry' }).click();
    await expect(answers).toHaveCount(5);
    await expect(answers.last()).toContainText('AI summary · crawler-retry');
    expect(bodies[4]).toMatchObject({ message: 'Anything else?', model: 'retry' });
    await expect(answers.last().getByRole('button', { name: /^Ask again with/ })).toHaveCount(0);

    // Staff flags need the person's own reason and an explicit confirmation of the listing.
    const row = answers.last().getByRole('listitem').filter({ hasText: 'Printmaking' });
    await expect(answers.last().getByRole('listitem').filter({ hasText: 'Elsewhere' }).getByRole('button')).toHaveCount(0);
    await row.getByRole('button', { name: 'Flag Printmaking for staff' }).click();
    const form = row.getByRole('form', { name: 'Staff flag for Printmaking' });
    const create = form.getByRole('button', { name: 'Create staff flag' });
    await expect(form.getByRole('textbox', { name: 'Reason for staff' })).toBeFocused();
    await expect(create).toBeDisabled();
    await form.getByRole('textbox', { name: 'Reason for staff' }).fill(comment);
    await expect(create).toBeDisabled();
    await form.getByRole('checkbox', { name: 'I confirm this staff flag is for Printmaking.' }).check();
    const flagged = page.waitForRequest((r) => r.url().endsWith('/api/admin/chat/flag'));
    await create.click();
    expect((await flagged).postDataJSON()).toEqual({ campId: 'print', comment, confirmed: true });
    await expect(row.getByRole('status')).toContainText('Staff flag created for Printmaking.');
    await expect(row.getByRole('link', { name: 'Open staff flags' })).toHaveAttribute('href', '/admin/flags');
    const { rows } = await getTestPool().query(
      `SELECT 1 FROM "ReviewFlag" WHERE "entityType"='CAMP' AND "entityId"='print' AND comment=$1`,
      [comment],
    );
    expect(rows).toHaveLength(1);

    await ask.getByRole('button', { name: 'New chat' }).click();
    await expect(answers).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(conversation).toContainText('Report buttons read live CampFit data with no AI cost.');
  } finally {
    await getTestPool().query(`DELETE FROM "ReviewFlag" WHERE "entityId"='print' AND comment=$1`, [comment]);
  }
});

test('a slow answer can be cancelled, a failed one retried, with no second model to choose', async ({ page }) => {
  const bodies = await mockChat(page, { available: true, standard: 'crawler-standard' }, async (_, count, route) => {
    if (count === 1) {
      // Held until the person cancels. The browser drops the request, so this reply goes nowhere.
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      return route.fulfill({ json: {} }).catch(() => {});
    }
    if (count === 2)
      return route.fulfill({ status: 503, json: { error: 'The crawler model is busy. Try again soon.' } });
    return route.fulfill({
      json: { reply: 'Two listings failed today.', mode: 'model', model: 'crawler-standard', tool: 'failures', card },
    });
  });
  try {
    await login(page, 'admin');
    const ask = await openAsk(page);
    const field = ask.getByRole('textbox', { name: 'Ask CampFit' });
    await field.fill('Why did crawls fail?');
    await field.press('Enter');
    const answer = ask.getByRole('list', { name: 'Conversation' }).getByRole('article').last();
    await expect(answer).toContainText('Asking crawler-standard…');
    await field.fill('One more thing');
    await expect(ask.getByRole('button', { name: 'Ask', exact: true })).toBeDisabled();
    await answer.getByRole('button', { name: 'Cancel' }).click();
    await expect(answer).toContainText('Cancelled before CampFit answered.');
    await expect(answer.getByRole('button', { name: /^Retry with/ })).toHaveCount(0);
    await expect(field).toHaveValue('One more thing');

    await answer.getByRole('button', { name: 'Retry' }).click();
    await expect(answer).toContainText('The crawler model is busy. Try again soon.');
    await answer.getByRole('button', { name: 'Retry' }).click();
    await expect(answer).toContainText('Two listings failed today.');
    await expect(answer).toContainText('AI summary · crawler-standard');
    await expect(ask.getByRole('button', { name: /^Ask again with/ })).toHaveCount(0);
    expect(bodies.map((body) => body.message)).toEqual([
      'Why did crawls fail?',
      'Why did crawls fail?',
      'Why did crawls fail?',
    ]);
    expect(bodies.every((body) => body.model === undefined)).toBe(true);
    // Every report stays one control away while a conversation is open.
    await ask.getByRole('button', { name: 'More reports' }).click();
    await expect(ask.getByRole('group', { name: 'More reports' }).getByRole('button', { name: 'Site health' })).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('moderators get reports without flags or usage, at 320 pixels in both themes', async ({ page }) => {
  await mockChat(page, { available: false, standard: 'crawler-standard' }, (body, _, route) =>
    route.fulfill({
      json: {
        reply: 'Two listings in Denver need a check before registration opens.',
        mode: 'tools',
        tool: body.tool ?? 'work',
        card,
      },
    }),
  );
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, 'moderator');
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/admin');
    await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
    await expectCornerLauncher(page);

    // On a phone the drawer's entry closes the menu and opens the panel in place.
    await page.getByRole('button', { name: 'Open admin menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Admin menu' });
    await sidebarAsk(drawer.getByRole('navigation', { name: 'Admin navigation' })).click();
    await expect(drawer).toBeHidden();
    const ask = panel(page);
    await expect(ask).toBeVisible();
    await expect(page).toHaveURL(/\/admin(?:#ask)?$/);

    await expect(ask).toContainText('AI answers are off right now');
    await ask.getByRole('button', { name: 'More reports' }).click();
    await expect(ask.getByRole('button', { name: 'Review queue' })).toBeVisible();
    await expect(ask.getByRole('button', { name: 'Model usage' })).toHaveCount(0);
    await ask.getByRole('searchbox', { name: 'Camp name' }).fill('Printmaking');
    await ask.getByRole('button', { name: 'Look up listing' }).click();
    const answer = ask.getByRole('article', { name: 'Answer: Listings to check' });
    await expect(answer).toContainText('Live report · no AI');
    await expect(answer.getByRole('button', { name: /^Flag/ })).toHaveCount(0);
    await expect(ask.getByRole('textbox', { name: 'Ask CampFit' })).toBeInViewport();
    await expect(closeButton(ask)).toBeInViewport();

    // The panel fits the phone and nothing scrolls sideways.
    const box = (await ask.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), colorScheme).toBe(true);
    const overflow = await page.locator('main').last().evaluate((main) => main.scrollWidth - main.clientWidth);
    expect(overflow, colorScheme).toBeLessThanOrEqual(2);
    const small = await ask
      .locator('a:visible, button:visible')
      .evaluateAll((items) => items.filter((a) => a.getBoundingClientRect().height < 44).map((a) => a.textContent));
    expect.soft(small, colorScheme + ' touch targets').toEqual([]);
    await ask.evaluate((el) => el.setAttribute('data-axe-target', ''));
    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(async () => {
      const result = await (window as typeof window & { axe: typeof axe }).axe.run(
        { include: [['[data-axe-target]']] },
        { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } },
      );
      return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map((n) => n.target) }));
    });
    expect.soft(violations, colorScheme).toEqual([]);

    await closeButton(ask).click();
    await expect(ask).toBeHidden();
    // The drawer closed before chat opened, restoring focus to its menu trigger.
    await expect(page.getByRole('button', { name: 'Open admin menu' })).toBeFocused();
    await expect(page.getByRole('region', { name: 'Work', exact: true })).toBeVisible();
  }
});
