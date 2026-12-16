import axe from 'axe-core';
import { expect, test, type Page, type Route } from '@playwright/test';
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

type Body = {
  message: string;
  history?: { role: string; content: string }[];
  model?: string;
  tool?: string;
  query?: string;
};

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
  link: { label: 'Open listing checks', href: '/admin/crawl-failures' },
};

test('Ask CampFit comes before Work and answers a live report without AI', async ({ page }) => {
  await login(page, 'admin');
  const ask = page.getByRole('region', { name: 'Ask CampFit' });
  const work = page.getByRole('region', { name: 'Work', exact: true });
  await expect(ask).toBeVisible();
  await expect(work).toBeVisible();
  expect((await ask.boundingBox())!.y).toBeLessThan((await work.boundingBox())!.y);
  await expect(ask).toContainText('Report buttons read live CampFit data with no AI cost.');
  await expect(ask).toContainText('Don’t include family names, emails or other personal details.');

  const sent = page.waitForRequest((r) => r.url().endsWith('/api/admin/chat') && r.method() === 'POST');
  await ask.getByRole('button', { name: 'Site health', exact: true }).click();
  const body = (await sent).postDataJSON() as Body;
  expect(body).toMatchObject({ message: 'Site health', tool: 'health', history: [] });
  expect(body.model).toBeUndefined();

  const conversation = ask.getByRole('list', { name: 'Conversation' });
  const answer = conversation.getByRole('article', { name: 'Answer: System health' });
  await expect(answer).toBeVisible();
  await expect(answer).toContainText('Live report · no AI');
  await expect(answer).not.toContainText('AI summary');
  await expect(answer.getByText('Public listings', { exact: true })).toBeVisible();
  await expect(answer.getByRole('link', { name: 'Open dashboard' })).toHaveAttribute('href', '/admin');
  // The dashboard waits, hidden, until staff go back to it.
  await expect(work).toBeHidden();
  await expect(answer.getByRole('button', { name: 'Recent failures' })).toBeVisible();

  await ask.getByRole('button', { name: 'Back to dashboard' }).click();
  await expect(work).toBeVisible();
  const resume = ask.getByRole('button', { name: /^Continue conversation/ });
  await expect(resume).toBeFocused();
  await resume.click();
  await expect(answer).toBeVisible();
  // The report's own dashboard link reveals the dashboard.
  await answer.getByRole('link', { name: 'Open dashboard' }).click();
  await expect(work).toBeVisible();

  // The sidebar shortcut focuses the composer from the dashboard and from other pages.
  const nav = page.getByRole('navigation', { name: 'Admin navigation' });
  await nav.getByRole('link', { name: 'Ask CampFit' }).click();
  await expect(page.getByRole('textbox', { name: 'Ask CampFit' })).toBeFocused();
  await page.goto('/admin/review');
  await nav.getByRole('link', { name: 'Ask CampFit' }).click();
  await expect(page).toHaveURL(/\/admin#ask$/);
  await expect(page.getByRole('textbox', { name: 'Ask CampFit' })).toBeFocused();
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
    const ask = page.getByRole('region', { name: 'Ask CampFit' });
    await expect(ask).toContainText('Typed questions are answered by crawler-standard, the crawler model');
    const field = ask.getByRole('textbox', { name: 'Ask CampFit' });
    await expect(field).toHaveAttribute('maxlength', '600');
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
    await expect(first.getByRole('link', { name: /Open listing checks/ })).toHaveAttribute(
      'href',
      '/admin/crawl-failures',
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
    await expect(row.getByRole('link', { name: 'Open staff flags' })).toHaveAttribute('href', '/admin/trust');
    const { rows } = await getTestPool().query(
      `SELECT 1 FROM "ReviewFlag" WHERE "entityType"='CAMP' AND "entityId"='print' AND comment=$1`,
      [comment],
    );
    expect(rows).toHaveLength(1);

    await ask.getByRole('button', { name: 'New chat' }).click();
    await expect(answers).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(conversation).toContainText('Ask a question or pick a report below');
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
    const ask = page.getByRole('region', { name: 'Ask CampFit' });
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
    // Reports stay one control away while a conversation is open.
    await ask.getByRole('button', { name: 'Reports' }).click();
    await expect(ask.getByRole('group', { name: 'Live reports' }).getByRole('button', { name: 'Site health' })).toBeVisible();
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
    const ask = page.getByRole('region', { name: 'Ask CampFit' });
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

    const overflow = await page.locator('main').last().evaluate((main) => main.scrollWidth - main.clientWidth);
    expect(overflow, colorScheme).toBeLessThanOrEqual(2);
    const small = await page
      .locator('#ask')
      .locator('a:visible, button:visible')
      .evaluateAll((items) => items.filter((a) => a.getBoundingClientRect().height < 44).map((a) => a.textContent));
    expect.soft(small, colorScheme + ' touch targets').toEqual([]);
    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(async () => {
      const result = await (window as typeof window & { axe: typeof axe }).axe.run(
        { include: [['#ask']] },
        { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } },
      );
      return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map((n) => n.target) }));
    });
    expect.soft(violations, colorScheme).toEqual([]);

    await ask.getByRole('button', { name: 'Back to dashboard' }).click();
    await expect(page.getByRole('region', { name: 'Work', exact: true })).toBeVisible();
  }
});
