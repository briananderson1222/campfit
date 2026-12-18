import axe from 'axe-core';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// Ask CampFit on camp proposals and camp records. The model-backed API is
// mocked at the network edge; the pages, access checks and Survey are real.

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

const ORIGIN = 'http://127.0.0.1:3198';

async function login(page: Page, role: 'admin' | 'moderator') {
  await page.goto('/admin');
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL(ORIGIN + '/admin');
}

async function cleanup() {
  await getTestPool().query(`
    DELETE FROM "SurveyReviewEvent" WHERE "proposalId" LIKE 'inv-%';
    DELETE FROM "SurveyReviewSession" WHERE "proposalId" LIKE 'inv-%';
    DELETE FROM "CampChangeProposal" WHERE id LIKE 'inv-%';
    DELETE FROM "Camp" WHERE id LIKE 'inv-%';`);
}

async function seed() {
  await cleanup();
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl") VALUES
      ('inv-lab','inv-lab','Pottery Lab','denver','SUMMER_DAY','ARTS','https://arts.example/lab');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority,"rawExtraction") VALUES
      ('inv-discovery','inv-lab','https://arts.example/lab',
        '{"name":{"old":null,"new":"Pottery Lab","mode":"populate","confidence":0.9,"excerpt":"Pottery Lab"}}',0.4,'fixture',9,'{}'),
      -- Shaped like a review staged in Ask CampFit from inv-discovery.
      ('inv-staged','inv-lab','https://arts.example/lab',
        '{"description":{"old":null,"new":"Wheel and hand building for ages 8 to 12.","mode":"populate","excerpt":"Wheel and hand building for ages 8 to 12.","sourceUrl":"https://arts.example/lab"}}',0,'staff-investigation:website',0,
        '{"via":"staff-investigation","source":"website","unverified":true,"stagedBy":"admin@campfit.test","model":"crawler-std","fromProposalId":"inv-discovery"}'),
      -- Staged from the camp page with pasted or screenshot text.
      ('inv-shot','inv-lab','staff-investigation:screenshot',
        '{"city":{"old":null,"new":"Denver","mode":"populate","excerpt":"Classes meet at our Denver studio.","sourceUrl":"staff-investigation:screenshot"}}',0,'staff-investigation:screenshot',0,
        '{"via":"staff-investigation","source":"screenshot","unverified":true,"stagedBy":"admin@campfit.test"}');`);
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
/** Camp and proposal pages offer their own investigation ("This review", "This camp") or site-wide Operations. */
const RECORD_SCOPE = /^This (?:camp|review)$/;
const SITE_SCOPE = /^Operations$/;
function scope(ask: Locator, name: RegExp) {
  return ask.getByRole('group', { name: 'Chat about' }).getByRole('button', { name });
}
async function expectChosen(option: Locator) {
  await expect(option).toHaveAttribute('aria-pressed', 'true');
}
/** Request field naming the current page (lib/admin/chat-page). A fixed key, never a URL, ID or query. */
const PAGE_FIELD = 'page';

async function openAsk(page: Page) {
  await launcher(page).click();
  await expect(panel(page)).toBeVisible();
  // The panel opens where the bubble sits, so the bubble steps out of the way.
  await expect(launcher(page)).toBeHidden();
  return panel(page);
}

type Sent = Record<string, unknown>;

const FACTS = {
  reply: 'The saved page lists a description and a city.',
  source: 'website',
  model: 'crawler-std',
  facts: [
    { field: 'city', value: 'Denver', quote: 'Classes meet at our Denver studio.' },
    { field: 'description', value: 'Wheel and hand building for ages 8 to 12.', quote: 'Wheel and hand building for ages 8 to 12.' },
  ],
  ticket: 't-1',
};

async function mockInvestigation(page: Page, respond: (body: Sent) => { status?: number; json: unknown }) {
  const sent: Sent[] = [];
  await page.route('**/api/admin/chat', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { available: true, standard: 'crawler-std', retry: 'crawler-big' } })
      : route.fallback());
  await page.route('**/api/admin/chat/investigate', async (route: Route) => {
    const body = route.request().postDataJSON() as Sent;
    sent.push(body);
    const { status = 200, json } = respond(body);
    await route.fulfill({ status, json });
  });
  return sent;
}

/** Everything this tab keeps in web storage, as one string. */
async function webStorage(page: Page) {
  return page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));
}

/** Rendered text only; Next.js inlines page data in script tags. */
async function visibleText(page: Page) {
  return page.locator('body').innerText();
}

test('a name-only discovery explains itself, previews quoted facts and only stages after confirmation', async ({ page }) => {
  await seed();
  try {
    await login(page, 'admin');
    const sent = await mockInvestigation(page, (body) => {
      if (body.action === 'diagnose') return { json: {
        reply: 'The crawl found only the camp name. The program page loads its sessions with a script.',
        source: 'history',
        facts: [],
        details: ['Snapshot has 1 heading and no session table', 'Next: read the saved website or add a screenshot'],
      } };
      if (body.action === 'read') return { json: { ...FACTS, model: body.model === 'retry' ? 'crawler-big' : 'crawler-std' } };
      if (body.action === 'ask') return { status: 503, json: { error: 'The model is busy. Try again.' } };
      if (body.action === 'stage') return { json: { ok: true, proposalId: 'inv-staged' } };
      return { status: 400, json: { error: 'Unexpected' } };
    });
    await page.goto('/admin/changes/inv-discovery');

    // The real review fills the page, with its queue controls. Ask CampFit waits in its launcher.
    const workbench = page.getByTestId('real-proposal-survey-workbench');
    await expect(workbench).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to queue' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record tools' })).toHaveCount(0);
    await expect(panel(page)).toBeHidden();
    await expect(launcher(page)).toHaveAttribute('aria-expanded', 'false');

    // The page keeps a short bar that says what the discovery is missing.
    const bar = page.getByRole('region', { name: 'Ask CampFit' });
    await expect(bar).toContainText('Only Name found');
    await expect(bar.getByRole('button', { name: 'Open chat' })).toHaveAttribute('aria-expanded', 'false');

    // Opening defaults to this proposal's own investigation, beside the review, and calls nothing.
    const ask = await openAsk(page);
    await expectChosen(scope(ask, RECORD_SCOPE));
    await expect(workbench).toBeVisible();
    const log = ask.getByRole('log', { name: 'Ask CampFit conversation' });
    await expect(log).toContainText('This discovery only found Name.');
    expect(sent).toHaveLength(0);
    await closeButton(ask).click();
    await expect(ask).toBeHidden();

    // Diagnose straight from the page's bar: it opens the panel on this proposal.
    await bar.getByRole('button', { name: 'Why only these fields?' }).click();
    await expect(ask).toBeVisible();
    await expectChosen(scope(ask, RECORD_SCOPE));
    await expect(log).toContainText('This discovery only found Name.');
    await expect(log).toContainText('loads its sessions with a script');
    await expect(log).toContainText('Snapshot has 1 heading and no session table');
    await expect(log.getByTestId('investigation-reply').first()).toContainText('Review history');
    expect(sent[0]).toEqual({ campId: 'inv-lab', proposalId: 'inv-discovery', action: 'diagnose' });

    // Reading the saved website says it uses the crawler model.
    await expect(ask).toContainText('Reading uses the crawler model (crawler-std).');
    await ask.getByRole('button', { name: 'Read saved website' }).click();
    const facts = log.getByTestId('investigation-facts').last();
    await expect(facts).toContainText('Quoted from the saved website, read by crawler-std.');
    await expect(facts.getByRole('checkbox')).toHaveCount(2);
    for (const box of await facts.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
    await expect(facts.getByRole('button', { name: 'Select facts to review' })).toBeDisabled();
    expect(sent[1]).toMatchObject({ action: 'read', model: 'standard', campId: 'inv-lab', proposalId: 'inv-discovery' });

    // Retry with the stronger model is a direct follow-up.
    await ask.getByRole('button', { name: 'Retry with crawler-big' }).click();
    await expect(log.getByTestId('investigation-facts').last()).toContainText('read by crawler-big');
    expect(sent[2]).toMatchObject({ action: 'read', model: 'retry' });
    const latest = log.getByTestId('investigation-facts').last();

    // Declining stages nothing and clears the choice.
    await latest.getByRole('checkbox', { name: /City: Denver/ }).check();
    await latest.getByRole('button', { name: 'Review 1 selected' }).click();
    const confirm = latest.getByRole('group', { name: 'Confirm new review' });
    await expect(confirm).toContainText('This proposal stays open as it is.');
    await confirm.getByRole('button', { name: 'Don’t create' }).click();
    await expect(log).toContainText('No review created. Nothing changed.');
    await expect(latest.getByRole('checkbox', { name: /City: Denver/ })).not.toBeChecked();
    expect(sent.some((body) => body.action === 'stage')).toBe(false);

    // A failed question is shown in the thread and the text is kept.
    const question = ask.getByRole('textbox', { name: 'Ask CampFit about this camp' });
    await question.fill('Why are there no sessions?');
    await ask.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(log.getByRole('alert')).toHaveText('The model is busy. Try again.');
    await expect(question).toHaveValue('Why are there no sessions?');
    expect(sent.at(-1)).toMatchObject({ action: 'ask', message: 'Why are there no sessions?', context: { reply: FACTS.reply } });
    expect(sent.at(-1)?.context).not.toHaveProperty('facts');
    expect(sent.at(-1)?.context).not.toHaveProperty('ticket');

    // Evidence entry is offered on request only.
    await expect(ask.getByTestId('investigation-evidence')).toHaveCount(0);
    await ask.getByRole('button', { name: 'Screenshot or paste' }).click();
    await expect(ask.getByTestId('investigation-evidence')).toBeVisible();
    await ask.getByRole('button', { name: 'Close evidence' }).click();

    // Confirmed staging hands off to the new review's real Survey.
    await latest.getByRole('checkbox', { name: /Description:/ }).check();
    await latest.getByRole('button', { name: 'Review 1 selected' }).click();
    await latest.getByRole('group', { name: 'Confirm new review' }).getByRole('button', { name: 'Create review' }).click();
    await page.waitForURL(ORIGIN + '/admin/changes/inv-staged?from=inv-discovery#investigate');
    const staged = panel(page);
    await expect(staged).toBeVisible();
    await expectChosen(scope(staged, RECORD_SCOPE));
    await expect(staged.getByRole('log')).toContainText('Created a separate review with 1 fact.');
    await expect(staged.getByRole('log')).toContainText('Classes meet at our Denver studio.');
    await expect(staged.getByRole('link', { name: 'Back to original proposal' })).toHaveAttribute('href', '/admin/changes/inv-discovery');

    // The new review says why its evidence exists, not that a crawl found it.
    await expect(page.getByTestId('staff-suggestion-origin')).toContainText('Suggested in Ask CampFit from a staff re-read of the listing website');
    await expect(page.getByTestId('staff-suggestion-notice')).toContainText('They can’t verify the listing.');
    const shown = await visibleText(page);
    expect(shown).not.toMatch(/Crawl from|crawler confidence|staff-investigation/);
    expect(shown).toContain('Ask CampFit · crawler-std');

    // The thread was handed over in memory only. Nothing reached web storage.
    const stored = await webStorage(page);
    for (const text of ['Denver studio', 'Why are there no sessions', 't-1']) expect(stored).not.toContain(text);
    const description = page.locator('[data-testid="review-field"][data-field="description"]');
    await description.getByTestId('use-proposed').click();
    await expect(page.getByTestId('real-proposal-survey-workbench')).toContainText('1 of 1 decisions saved');
    await page.reload();
    await expect(description.getByTestId('decided-chip')).toBeVisible();

    // A reload drops the thread. The link back comes from the stored record.
    await expect(staged).toBeVisible();
    await expect(staged.getByRole('log')).not.toContainText('Created a separate review');
    await expect(staged.getByTestId('investigation-reply')).toHaveCount(0);
    await staged.getByRole('link', { name: 'Back to original proposal' }).click();
    await page.waitForURL(ORIGIN + '/admin/changes/inv-discovery');
    await expect(page.getByTestId('real-proposal-survey-workbench')).toBeVisible();

    // Leaving cleared it: the original review starts a fresh thread about itself.
    const original = panel(page);
    if (!(await original.isVisible())) await launcher(page).click();
    await expect(original).toBeVisible();
    await expectChosen(scope(original, RECORD_SCOPE));
    await expect(original.getByRole('log')).toContainText('This discovery only found Name.');
    await expect(original.getByTestId('investigation-reply')).toHaveCount(0);
    await expect(original.getByRole('log')).not.toContainText('Read the saved website');

    // Nothing was applied, and the original proposal is untouched.
    const { rows } = await getTestPool().query(
      `SELECT id,status FROM "CampChangeProposal" WHERE id IN ('inv-discovery','inv-staged') ORDER BY id`,
    );
    expect(rows).toEqual([{ id: 'inv-discovery', status: 'PENDING' }, { id: 'inv-staged', status: 'PENDING' }]);
    const camp = (await getTestPool().query(`SELECT description FROM "Camp" WHERE id='inv-lab'`)).rows[0];
    expect(camp.description).toBe('');
  } finally {
    await cleanup();
  }
});

test('proposal and camp pages switch to site chat, which names the page by key only', async ({ page }) => {
  await seed();
  try {
    await login(page, 'admin');
    const investigated = await mockInvestigation(page, () => ({ json: {
      reply: 'Sessions, prices and ages are missing.', source: 'history', facts: [], details: [],
    } }));
    // Site chat is the operations chat. Registered last, so it answers before the GET-only mock.
    const chats: Sent[] = [];
    await page.route('**/api/admin/chat', async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: { available: true, standard: 'crawler-std', retry: 'crawler-big' } });
      }
      const body = route.request().postDataJSON() as Sent;
      chats.push(body);
      await route.fulfill({ json: {
        reply: 'Two listings need dates.', mode: 'tools', tool: body.tool ?? 'work',
        card: { title: 'Top priorities', metrics: [{ label: 'Need dates', value: '2' }] },
      } });
    });
    const leaks = ['inv-discovery', 'inv-lab', 'inv-shot', 'Pottery', 'from=', '/admin', '?', '#', '=', 'http'];
    // What the panel adds, beyond the person's own words and earlier replies.
    const added = (body: Sent) =>
      JSON.stringify(Object.entries(body).filter(([key]) => key !== 'message' && key !== 'history'));

    await page.goto('/admin/changes/inv-discovery?from=inv-shot');
    const workbench = page.getByTestId('real-proposal-survey-workbench');
    const ask = await openAsk(page);
    await expectChosen(scope(ask, RECORD_SCOPE));
    await ask.getByRole('button', { name: 'Why only these fields?' }).click();
    const log = ask.getByRole('log', { name: 'Ask CampFit conversation' });
    await expect(log).toContainText('Sessions, prices and ages are missing.');

    await scope(ask, SITE_SCOPE).click();
    await expectChosen(scope(ask, SITE_SCOPE));
    await expect(log).toBeHidden();
    await expect(ask.getByRole('group', { name: 'Live reports' })).toBeVisible();
    const field = ask.getByRole('textbox', { name: 'Ask CampFit', exact: true });
    await field.fill('Which camps need dates?');
    await field.press('Enter');
    await expect(ask.getByRole('article', { name: 'Answer: Top priorities' })).toBeVisible();
    expect(chats[0]).toMatchObject({ message: 'Which camps need dates?' });
    expect(chats[0][PAGE_FIELD]).toBe('camp-change');
    for (const text of leaks) expect(added(chats[0])).not.toContain(text);
    await expect(workbench).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/changes\/inv-discovery\?from=inv-shot$/);

    // Back on this proposal, its thread is where it was. No site question reached it.
    await scope(ask, RECORD_SCOPE).click();
    await expectChosen(scope(ask, RECORD_SCOPE));
    await expect(log).toContainText('Sessions, prices and ages are missing.');
    expect(investigated.map((body) => body.action)).toEqual(['diagnose']);
    await closeButton(ask).click();
    await expect(ask).toBeHidden();
    await expect(launcher(page)).toBeFocused();

    // A camp record works the same way.
    await page.goto('/admin/camps/inv-lab');
    const camp = await openAsk(page);
    await expectChosen(scope(camp, RECORD_SCOPE));
    await expect(camp.getByRole('button', { name: 'What is missing here?' })).toBeVisible();
    await scope(camp, SITE_SCOPE).click();
    await camp.getByRole('button', { name: 'Site health', exact: true }).click();
    await expect(camp.getByRole('article', { name: 'Answer: Top priorities' })).toBeVisible();
    expect(chats[1]).toMatchObject({ message: 'Site health', tool: 'health' });
    expect(chats[1][PAGE_FIELD]).toBe('camp');
    for (const text of leaks) expect(added(chats[1])).not.toContain(text);
    await expect(page.getByRole('heading', { name: /Pottery Lab/ }).first()).toBeVisible();
  } finally {
    await cleanup();
  }
});

test('a moderator can diagnose and ask but not read, attach or stage', async ({ page }) => {
  await seed();
  try {
    await login(page, 'moderator');
    const sent = await mockInvestigation(page, () => ({ json: { ...FACTS, source: 'history', model: undefined } }));
    // Links to #investigate open the panel on this record.
    await page.goto('/admin/changes/inv-discovery#investigate');
    const ask = panel(page);
    await expect(ask).toBeVisible();
    await expect(launcher(page)).toBeHidden();
    await expectChosen(scope(ask, RECORD_SCOPE));
    await expect(ask).toContainText('Moderators can diagnose and ask.');
    await expect(ask.getByTestId('investigation-retention')).toHaveText('This thread isn’t saved. It clears when you leave.');
    await expect(ask.getByRole('button', { name: 'Read saved website' })).toHaveCount(0);
    await expect(ask.getByRole('button', { name: 'Screenshot or paste' })).toHaveCount(0);
    await ask.getByRole('button', { name: 'Why only these fields?' }).click();
    const facts = ask.getByTestId('investigation-facts');
    await expect(facts).toContainText('An admin can turn these facts into a review.');
    await expect(facts.getByRole('checkbox')).toHaveCount(0);
    expect(sent.map((body) => body.action)).toEqual(['diagnose']);
    await expect(page.getByTestId('real-proposal-survey-workbench')).toBeVisible();
  } finally {
    await cleanup();
  }
});

test('a staff suggestion says where its quotes came from and links back only from its stored record', async ({ page }) => {
  await seed();
  try {
    await login(page, 'admin');
    await mockInvestigation(page, () => ({ status: 400, json: { error: 'Unexpected' } }));

    // A ?from= link cannot attach an origin the record does not have.
    await page.goto('/admin/changes/inv-shot?from=inv-discovery#investigate');
    await expect(page.getByTestId('staff-suggestion-origin')).toContainText('Suggested in Ask CampFit from a staff screenshot or pasted text');
    const notice = page.getByTestId('staff-suggestion-notice');
    await expect(notice).toContainText('Staff suggestion, not a crawl.');
    await expect(notice).toContainText('They can’t verify the listing.');
    await expect(notice).toContainText('The screenshot itself was never uploaded or kept.');
    await expect(page.getByRole('link', { name: /Listing website/ })).toHaveAttribute('href', 'https://arts.example/lab');
    const shown = await visibleText(page);
    expect(shown).not.toMatch(/Crawl from|crawler confidence|staff-investigation/);
    const ask = panel(page);
    await expect(ask).toBeVisible();
    await expect(ask.getByRole('link', { name: /Back to/ })).toHaveCount(0);
    await expect(ask.getByTestId('investigation-retention')).toContainText('Quoted facts are kept in the admin audit log and can become a review for 30 minutes.');
    await expect(page.getByTestId('real-proposal-survey-workbench')).toBeVisible();

    // A crawl review only says which review linked to it, and only for the same camp.
    await page.goto('/admin/changes/inv-discovery?from=inv-shot#investigate');
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('Opened from another review for this camp.');
    await expect(ask.getByRole('link', { name: 'Back to that proposal' })).toHaveAttribute('href', '/admin/changes/inv-shot');
    await expect(ask).not.toContainText('Created from another review');
    await expect(page.getByTestId('staff-suggestion-notice')).toHaveCount(0);
    await page.goto('/admin/changes/inv-discovery?from=inv-unknown#investigate');
    await expect(ask).toBeVisible();
    await expect(ask.getByRole('link', { name: /Back to/ })).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test('camp records use Ask CampFit in both themes and at 320px', async ({ page }) => {
  await seed();
  try {
    await login(page, 'admin');
    const sent = await mockInvestigation(page, () => ({ json: {
      reply: 'Sessions, prices and ages are missing.', source: 'history', facts: [], details: ['No crawl has found a session table'],
    } }));
    await page.setViewportSize({ width: 320, height: 720 });
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto('/admin/camps/inv-lab');
      await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
      await expect(page.getByRole('button', { name: 'Record tools' })).toHaveCount(0);
      await expect(panel(page)).toBeHidden();
      const ask = await openAsk(page);
      await expectChosen(scope(ask, RECORD_SCOPE));
      await ask.getByRole('button', { name: 'What is missing here?' }).click();
      await expect(ask.getByRole('log')).toContainText('Sessions, prices and ages are missing.');
      await expect(ask.getByRole('textbox', { name: 'Ask CampFit about this camp' })).toBeInViewport();
      await expect(closeButton(ask)).toBeInViewport();
      const box = (await ask.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await ask.evaluate((el) => el.setAttribute('data-axe-target', ''));
      await page.addScriptTag({ content: axe.source });
      const violations = await page.evaluate(async () => {
        const result = await (window as typeof window & { axe: typeof axe }).axe.run('[data-axe-target]', {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map((n) => n.target) }));
      });
      expect.soft(violations, colorScheme).toEqual([]);
      await ask.getByRole('button', { name: 'Clear conversation' }).click();
      await closeButton(ask).click();
      await expect(ask).toBeHidden();
      await expect(launcher(page)).toBeFocused();
      await expect(page.getByRole('heading', { name: /Pottery Lab/ }).first()).toBeVisible();
    }
    expect(sent[0]).toEqual({ campId: 'inv-lab', action: 'diagnose' });
  } finally {
    await cleanup();
  }
});

test('typed changes need an explicit preview and confirmation, even with no model', async ({ page }) => {
  await seed();
  try {
    await login(page, 'admin');
    const writes: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/api/admin/chat')) {
        const data = req.postDataJSON();
        writes.push(data.action ?? data.params?.name ?? 'unexpected model request');
      }
    });
    await page.route('**/api/admin/chat', route => route.fulfill({ json: { available: false, standard: 'fixture' } }));
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/admin/camps/inv-lab');
    const ask = await openAsk(page);
    const city = async () => (await getTestPool().query(`SELECT city FROM "Camp" WHERE id='inv-lab'`)).rows[0].city;
    const input = ask.getByRole('textbox', { name: 'Ask CampFit about this camp' });
    await input.fill('Change the city to Boulder');
    const submit = ask.getByRole('button', { name: 'Ask', exact: true });
    await submit.click();
    const card = ask.getByTestId('chat-edit-card');
    await expect(card.getByLabel('New city')).toHaveValue('Boulder');
    expect(writes).toEqual(['edit_listing']);
    await card.getByRole('button', { name: 'Preview edit' }).click();
    await expect(card.getByTestId('chat-edit-current')).toHaveText('Denver');
    await expect(card.getByTestId('chat-edit-proposed')).toHaveText('Boulder');
    await expect(card.getByTestId('chat-edit-cautions')).toContainText('1 pending review');
    const save = card.getByRole('button', { name: 'Save city' });
    await expect(save).toBeDisabled();
    await card.getByRole('button', { name: 'Close edit' }).click();
    expect(await city()).toBe('Denver');
    await submit.click();
    await card.getByRole('button', { name: 'Preview edit' }).click();
    await card.getByRole('checkbox').check();
    expect(await city()).toBe('Denver');
    await save.click();
    await expect(ask.getByRole('log')).toContainText('Change saved');
    expect(await city()).toBe('Boulder');
    await expect(page.locator('#camp-city dd').first()).toContainText('Boulder');
    expect(writes).toEqual(['edit_listing', 'preview', 'edit_listing', 'preview', 'commit']);
  } finally {
    await getTestPool().query(`DELETE FROM "AiActionLog" WHERE "entityId"='inv-lab'`);
    await cleanup();
  }
});

test('pasting a flyer in chat reads it locally and sends only reviewed text with the chosen model', async ({ page }) => {
  await seed();
  try {
    await login(page, 'admin');
    const sent = await mockInvestigation(page, () => ({ json: { ...FACTS, source: 'screenshot', model: 'fixture' } }));
    await page.route('**/api/admin/chat/models', route => route.fulfill({
      json: { models: [{ id: 'fixture@local', label: 'fixture', provider: 'local' }] },
    }));
    await page.goto('/admin/changes/inv-discovery');
    const ask = await openAsk(page);
    await ask.getByLabel('Chat model').selectOption('fixture@local');
    const composer = ask.getByRole('textbox', { name: 'Ask CampFit about this camp' });
    const instruction = 'Can you grab the missing details?';
    await composer.fill(instruction);
    await composer.evaluate(async (el) => {
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 200;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 800, 200);
      ctx.fillStyle = 'black';
      ctx.font = '52px Arial';
      ctx.fillText('Pottery Lab', 40, 72);
      ctx.fillText('123 Pine Street', 40, 155);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((file) => resolve(file!)));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([blob], 'flyer.png', { type: 'image/png' }));
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    });
    const evidence = ask.getByTestId('investigation-evidence');
    await expect(evidence.getByLabel(/What should I look for/)).toHaveValue(instruction);
    const text = evidence.locator('textarea').last();
    await expect(text).toHaveValue(/Pine Street/, { timeout: 30_000 });
    expect(sent).toEqual([]);
    const reviewed = 'Pottery Lab, 123 Pine Street, Denver';
    await text.fill(reviewed);
    await evidence.getByRole('button', { name: /Extract/ }).click();
    await expect(ask.getByTestId('investigation-facts')).toBeVisible();
    expect(sent).toEqual([{
      action: 'extract', campId: 'inv-lab', proposalId: 'inv-discovery', model: 'fixture@local',
      text: reviewed, message: instruction,
    }]);
    await expect(ask.getByRole('checkbox').first()).not.toBeChecked();
  } finally {
    await cleanup();
  }
});
