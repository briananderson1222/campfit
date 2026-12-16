import axe from 'axe-core';
import { expect, test, type Page, type Route } from '@playwright/test';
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

function panel(page: Page) {
  return page.getByRole('region', { name: 'Ask CampFit' });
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
    await page.goto('/admin/review/inv-discovery');

    // The real review is still here, under the conversation, with its queue controls.
    const surface = page.getByTestId('camp-investigation-surface');
    await expect(surface.getByTestId('investigation-review-card').getByTestId('real-proposal-survey-workbench')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to queue' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record tools' })).toHaveCount(0);
    const ask = panel(page);
    await expect(ask).toContainText('Only Name found');
    await expect(ask.getByRole('button', { name: 'Open' })).toHaveAttribute('aria-expanded', 'false');
    expect(sent).toHaveLength(0);

    // Diagnose straight from the collapsed bar.
    await ask.getByRole('button', { name: 'Why only these fields?' }).click();
    const log = ask.getByRole('log', { name: 'Ask CampFit conversation' });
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
    await ask.getByRole('button', { name: 'Screenshot or paste' }).click();

    // Confirmed staging hands off to the new review's real Survey.
    await latest.getByRole('checkbox', { name: /Description:/ }).check();
    await latest.getByRole('button', { name: 'Review 1 selected' }).click();
    await latest.getByRole('group', { name: 'Confirm new review' }).getByRole('button', { name: 'Create review' }).click();
    await page.waitForURL(ORIGIN + '/admin/review/inv-staged?from=inv-discovery#investigate');
    expect(sent.at(-1)).toEqual({
      action: 'stage', campId: 'inv-lab', proposalId: 'inv-discovery', ticket: 't-1', fields: ['description'], confirmed: true,
    });
    const staged = panel(page);
    await expect(staged.getByRole('log')).toContainText('Created a separate review with 1 fact.');
    await expect(staged.getByRole('log')).toContainText('Classes meet at our Denver studio.');
    await expect(staged.getByRole('link', { name: 'Back to original proposal' })).toHaveAttribute('href', '/admin/review/inv-discovery');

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
    await expect(staged.getByRole('log')).not.toContainText('Created a separate review');
    await expect(staged.getByTestId('investigation-reply')).toHaveCount(0);
    await staged.getByRole('link', { name: 'Back to original proposal' }).click();
    await page.waitForURL(ORIGIN + '/admin/review/inv-discovery');

    // Leaving cleared it: the original review starts a fresh thread.
    const original = panel(page);
    await original.getByRole('button', { name: 'Open' }).click();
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

test('a moderator can diagnose and ask but not read, attach or stage', async ({ page }) => {
  await seed();
  try {
    await login(page, 'moderator');
    const sent = await mockInvestigation(page, () => ({ json: { ...FACTS, source: 'history', model: undefined } }));
    await page.goto('/admin/review/inv-discovery#investigate');
    const ask = panel(page);
    await expect(ask.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-expanded', 'true');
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
    await page.goto('/admin/review/inv-shot?from=inv-discovery#investigate');
    await expect(page.getByTestId('staff-suggestion-origin')).toContainText('Suggested in Ask CampFit from a staff screenshot or pasted text');
    const notice = page.getByTestId('staff-suggestion-notice');
    await expect(notice).toContainText('Staff suggestion, not a crawl.');
    await expect(notice).toContainText('They can’t verify the listing.');
    await expect(notice).toContainText('The screenshot itself was never uploaded or kept.');
    await expect(page.getByRole('link', { name: /Listing website/ })).toHaveAttribute('href', 'https://arts.example/lab');
    const shown = await visibleText(page);
    expect(shown).not.toMatch(/Crawl from|crawler confidence|staff-investigation/);
    const ask = panel(page);
    await expect(ask.getByRole('link', { name: /Back to/ })).toHaveCount(0);
    await expect(ask.getByTestId('investigation-retention')).toContainText('Quoted facts are kept in the admin audit log and can become a review for 30 minutes.');
    await expect(page.getByTestId('real-proposal-survey-workbench')).toBeVisible();

    // A crawl review only says which review linked to it, and only for the same camp.
    await page.goto('/admin/review/inv-discovery?from=inv-shot#investigate');
    await expect(ask).toContainText('Opened from another review for this camp.');
    await expect(ask.getByRole('link', { name: 'Back to that proposal' })).toHaveAttribute('href', '/admin/review/inv-shot');
    await expect(ask).not.toContainText('Created from another review');
    await expect(page.getByTestId('staff-suggestion-notice')).toHaveCount(0);
    await page.goto('/admin/review/inv-discovery?from=inv-unknown#investigate');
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
      const ask = panel(page);
      await ask.getByRole('button', { name: 'What is missing here?' }).click();
      await expect(ask.getByRole('log')).toContainText('Sessions, prices and ages are missing.');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.addScriptTag({ content: axe.source });
      const violations = await page.evaluate(async () => {
        const result = await (window as typeof window & { axe: typeof axe }).axe.run('#investigate', {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map((n) => n.target) }));
      });
      expect.soft(violations, colorScheme).toEqual([]);
      await ask.getByRole('button', { name: 'Clear conversation' }).click();
    }
    expect(sent[0]).toEqual({ campId: 'inv-lab', action: 'diagnose' });
  } finally {
    await cleanup();
  }
});
