import { alternative, capture, changes, current, snapshotRef, suggestion } from '../fixtures/kiln-club';
import { crawlsStart, inLine } from './crawl-queue';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// Survey decisions inside Ask CampFit. The chat shows the page's own decision
// card (moved, never copied or remounted); the review, its persistence and its
// guards are the real ones. No model is called.

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

const ORIGIN = 'http://127.0.0.1:3198';


async function login(page: Page, role = 'admin') {
  await page.goto('/admin');
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL(ORIGIN + '/admin');
}

async function cleanup() {
  await getTestPool().query(`
    DELETE FROM "SurveyReviewEvent" WHERE "proposalId" LIKE 'chatrev-%';
    DELETE FROM "SurveyReviewSession" WHERE "proposalId" LIKE 'chatrev-%';
    DELETE FROM "CampChangeProposal" WHERE id LIKE 'chatrev-%';
    DELETE FROM "CrawlRun" WHERE id LIKE 'chatrev-run-%';
    DELETE FROM "Camp" WHERE id LIKE 'chatrev-%';`);
}

async function seed() {
  // Applied evidence is immutable. Each review needs a fresh identity even on a retry.
  const id = crypto.randomUUID();
  const CAMP = 'chatrev-camp-' + id;
  const PROPOSAL = 'chatrev-review-' + id;
  await cleanup();
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,description) VALUES
      ('${CAMP}','${CAMP}','Kiln Club','denver','SUMMER_DAY','ARTS','https://kiln.example/club','Denver','Old description');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority,"rawExtraction") VALUES
      ('${PROPOSAL}','${CAMP}','https://kiln.example/club',
        '{"description":{"old":"Old description","new":"Wheel throwing for ages 9 to 13.","excerpt":"Wheel throwing for ages 9 to 13.","confidence":0.9},
          "city":{"old":"Denver","new":"Englewood","excerpt":"Our studio is in Englewood.","confidence":0.8}}',
        0.85,'fixture',0,'{}');`);
  return { CAMP, PROPOSAL };
}

function launcher(page: Page) {
  return page.getByRole('button', { name: 'Ask CampFit', exact: true }).locator('xpath=self::*[not(ancestor::nav)]');
}
function panel(page: Page) {
  return page.getByRole('dialog', { name: 'Ask CampFit' });
}
async function openAsk(page: Page) {
  await launcher(page).click();
  await expect(panel(page)).toBeVisible();
  return panel(page);
}
async function requestReview(page: Page) {
  const ask = panel(page);
  const review = ask.getByRole('button', { name: /^Review changes/ });
  await expect(review).toHaveCount(0);
  await ask.getByRole('textbox', { name: 'Ask CampFit about this camp' }).fill('Show me the proposed changes');
  await ask.getByRole('button', { name: 'Ask', exact: true }).click();
  await expectInChat(page);
  return review;
}
async function closeAsk(page: Page) {
  await panel(page).getByRole('button', { name: /^Close/ }).click();
  await expect(panel(page)).toBeHidden();
}
function field(scope: Page | Locator, name: string) {
  return scope.locator(`[data-testid="review-field"][data-field="${name}"]`);
}

/** The one decision card, wherever it is. */
function card(page: Page) {
  return page.getByTestId('review-decision-card');
}
/** A marker on the card's DOM node. It only survives if the card is moved, not rebuilt. */
async function markCard(page: Page) {
  await card(page).evaluate((element) => {
    (element as HTMLElement & { __chatReviewMark?: string }).__chatReviewMark = 'same-node';
  });
}
async function expectSameCard(page: Page) {
  expect(await card(page).evaluate((element) => (element as HTMLElement & { __chatReviewMark?: string }).__chatReviewMark))
    .toBe('same-node');
}
async function expectOnPage(page: Page) {
  await expect(card(page)).toHaveAttribute('data-placement', 'page');
  await expect(card(page)).toBeVisible();
  await expect(panel(page).getByTestId('review-decision-card')).toHaveCount(0);
  await expect(page.getByTestId('chat-review-away')).toHaveCount(0);
}
async function expectInChat(page: Page) {
  await expect(card(page)).toHaveAttribute('data-placement', 'chat');
  await expect(panel(page).getByTestId('review-decision-card')).toBeVisible();
}

test('staff decide, correct and apply a review inside Ask CampFit without losing work between chat and page', async ({ page }) => {
  const { CAMP, PROPOSAL } = await seed();
  const modelCalls: string[] = [];
  try {
    await page.route('**/api/admin/chat', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { available: true, standard: 'crawler-std' } })
        : route.fallback());
    await page.route('**/api/admin/chat/investigate', (route) => {
      if (route.request().postDataJSON().message !== 'Show me the proposed changes') modelCalls.push(route.request().url());
      return route.fulfill({ json: { reply: 'Here are the changes.', action: { name: 'review_changes' }, source: 'history', facts: [] } });
    });
    await login(page);
    await page.goto(`/admin/changes/${PROPOSAL}`);

    // The review starts on the page, as always.
    await expect(page.getByText(/^Review created on /)).toBeVisible();
    await expect(page.getByText(/^Crawl from /)).toHaveCount(0);
    await expect(page.getByTestId('real-proposal-survey-workbench')).toHaveCount(1);
    await expectOnPage(page);
    await markCard(page);

    // Open the chat on this review and bring the card in.
    const ask = await openAsk(page);
    await expect(ask.getByRole('group', { name: 'Chat about' }).getByRole('button', { name: 'This review' }))
      .toHaveAttribute('aria-pressed', 'true');
    const reviewChanges = await requestReview(page);
    await expect(ask).toContainText('0 of 2 decisions saved');
    await expect(ask.getByRole('heading', { name: /^Review changes/ })).toBeFocused();
    // The page says where the card went and offers it back. Still one card, the same node.
    await expect(page.getByTestId('chat-review-away')).toBeVisible();
    await expect(page.getByTestId('real-proposal-survey-workbench')).toHaveCount(1);
    await expectSameCard(page);
    // Other chat actions stay available beside the card.
    await expect(ask.getByRole('button', { name: 'Operations' })).toBeVisible();

    // An inline decision, saved by Survey from inside the chat.
    await field(ask, 'description').getByTestId('use-proposed').click();
    await expect(ask).toContainText('1 of 2 decisions saved');
    // An unsaved correction in progress.
    await field(ask, 'city').getByRole('button', { name: 'Edit suggestion' }).click();
    await ask.getByLabel('Proposed City').fill('Littleton');

    // Back to the page: same card, same unsaved correction, same saved decision.
    await ask.getByRole('button', { name: 'Show on page' }).click();
    await expectOnPage(page);
    await expectSameCard(page);
    await expect(page.getByLabel('Proposed City')).toHaveValue('Littleton');
    await expect(page.getByTestId('real-proposal-survey-workbench')).toContainText('1 of 2 decisions saved');
    await expect(reviewChanges).toContainText('1 of 2 decisions saved');

    // Closing and reopening the chat leaves it on the page until staff ask again.
    await closeAsk(page);
    await expectOnPage(page);
    await openAsk(page);
    await expectOnPage(page);

    // ...and back into the chat.
    await reviewChanges.click();
    await expectInChat(page);
    await expectSameCard(page);
    await expect(ask.getByLabel('Proposed City')).toHaveValue('Littleton');

    // Closing the chat puts the card back on the page; reopening brings it back.
    await closeAsk(page);
    await expectOnPage(page);
    await expect(page.getByLabel('Proposed City')).toHaveValue('Littleton');
    await openAsk(page);
    await expectInChat(page);
    // Away from this review (Operations), the page has it again.
    await ask.getByRole('group', { name: 'Chat about' }).getByRole('button', { name: 'Operations' }).click();
    await expectOnPage(page);
    await ask.getByRole('group', { name: 'Chat about' }).getByRole('button', { name: 'This review' }).click();
    await expectInChat(page);
    await expectSameCard(page);
    await expect(ask.getByLabel('Proposed City')).toHaveValue('Littleton');

    // On a phone the chat covers the page; the card fits it.
    await page.setViewportSize({ width: 375, height: 760 });
    await expectInChat(page);
    expect(await ask.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(await ask.getByTestId('chat-review-card').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectInChat(page);

    // Nothing applies until staff choose. Use the correction, then apply from the chat.
    await expect(ask.getByRole('button', { name: 'Apply & Resolve' })).toBeDisabled();
    await expect(ask.getByRole('button', { name: 'Reject All' })).toBeEnabled();
    await field(ask, 'city').getByRole('button', { name: 'Use correction' }).click();
    await expect(ask).toContainText('2 of 2 decisions saved');
    expect((await getTestPool().query(`SELECT city, description FROM "Camp" WHERE id=$1`, [CAMP])).rows)
      .toEqual([{ city: 'Denver', description: 'Old description' }]);
    await ask.getByRole('button', { name: 'Apply & Resolve' }).click();
    await expect(page).toHaveURL(/\/admin\/changes$/);

    const db = getTestPool();
    expect((await db.query(`SELECT city, description FROM "Camp" WHERE id=$1`, [CAMP])).rows)
      .toEqual([{ city: 'Littleton', description: 'Wheel throwing for ages 9 to 13.' }]);
    expect((await db.query(`SELECT status FROM "CampChangeProposal" WHERE id=$1`, [PROPOSAL])).rows[0].status)
      .not.toBe('PENDING');
    expect((await db.query(`SELECT 1 FROM "SurveyReviewEvent" WHERE "proposalId"=$1`, [PROPOSAL])).rowCount)
      .toBeGreaterThanOrEqual(2);
    expect(modelCalls).toEqual([]);
  } finally {
    await cleanup();
  }
});

async function shortlistDescription(page: Page) {
  const ask = await openAsk(page);
  await requestReview(page);
  const description = field(ask, 'description');
  const openDraft = description.getByRole('button', { name: 'Draft for families' });
  await openDraft.press('Enter');
  const draft = description.getByRole('region', { name: 'Draft description' });
  await expect(draft.getByRole('heading', { name: '1 Compare' })).toBeFocused();
  await expect(draft.locator('blockquote')).toHaveText('“Wheel throwing for ages 9 to 13.”');
  await expect(draft.getByRole('heading', { name: '2 Preview' })).toBeVisible();
  await expect(draft.getByRole('heading', { name: '3 Review' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(draft.getByRole('button', { name: 'Discard drafts' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(openDraft).toBeFocused();
  await expect(description.getByRole('button', { name: 'Edit suggestion' })).toBeVisible();
  await openDraft.press('Enter');
  await expect(description).toContainText('Unclear from the quote');
  await expect(description.getByRole('button', { name: 'Suggest rewrite' })).toHaveCount(0);
  const wording = description.getByLabel('Family description');
  const reason = description.getByLabel('Reason or rewrite request');
  const rewrite = description.getByRole('button', { name: 'Request rewrite' });
  await expect(rewrite).toBeDisabled();
  await reason.fill('Start with who can attend.');
  await rewrite.click();
  await expect(description).toContainText('Rewrite requested');
  await wording.fill('Campers ages 9 to 13 try wheel throwing in July.');
  await expect(description).toContainText('Leave out dates');
  const text = 'Campers ages 9 to 13 try wheel throwing.';
  await wording.fill(text);
  await reason.fill('Put ages first for families.');
  await description.getByRole('button', { name: 'Save version' }).click();
  const preview = draft.getByRole('region', { name: 'Family preview' });
  await expect(preview).toContainText(text);
  await expect(preview.getByRole('status')).toHaveText('V2 selected');
  const checked = description.getByRole('checkbox', { name: /I checked/ });
  await expect(description.getByRole('button', { name: 'Use correction' })).toHaveCount(0);
  await checked.check();
  const handoff = description.getByRole('button', { name: 'Use correction' });
  await expect(handoff).toBeVisible();
  await expect(preview.getByRole('status')).toHaveText('V2 shortlisted');
  await wording.fill(text + ' More.');
  await expect(preview.getByRole('status')).toHaveText('Editing V2');
  await expect(handoff).toHaveCount(0);
  await description.getByRole('button', { name: 'Undo typing' }).click();
  await expect(checked).not.toBeChecked();
  await checked.check();
  return { ask, description, handoff, text };
}

test('a family draft stays local until one correction goes to the existing review', async ({ page }) => {
  const { CAMP, PROPOSAL } = await seed();
  const db = getTestPool();
  try {
    await login(page);
    await page.goto('/admin/changes/' + PROPOSAL);
    await expect(page.getByRole('button', { name: 'Draft for families' })).toHaveCount(0);
    const requests: string[] = [];
    page.on('request', req => {
      if (req.method() === 'POST' && req.url().includes('/api/admin/chat/investigate')) requests.push(req.postDataJSON().message);
    });
    const { ask, description, handoff, text } = await shortlistDescription(page);
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(handoff).toBeVisible();
    expect(await description.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect((await db.query('SELECT FROM "SurveyReviewEvent" WHERE "proposalId"=$1', [PROPOSAL])).rowCount).toBe(0);
    await handoff.click();
    await expect(ask).toContainText('1 of 2 decisions saved');
    await expect(description).toContainText('Pending application');
    expect((await db.query('SELECT description FROM "Camp" WHERE id=$1', [CAMP])).rows[0].description).toBe('Old description');
    await ask.getByRole('button', { name: 'Show on page' }).click();
    await expectOnPage(page);
    await expect(field(page, 'description')).toContainText(text);
    await expect(field(page, 'description')).toContainText('Put ages first for families.');
    await field(page, 'city').getByTestId('keep-current').click();
    await page.getByRole('button', { name: 'Apply & Resolve' }).click();
    await expect(page).toHaveURL(/\/admin\/changes$/);
    expect((await db.query('SELECT description FROM "Camp" WHERE id=$1', [CAMP])).rows[0].description).toBe(text);
    expect(requests).toEqual(['Show me the proposed changes']);
  } finally {
    await cleanup();
  }
});

test('a moderator cannot hand off a draft after losing access to the camp', async ({ page }) => {
  const { CAMP, PROPOSAL } = await seed();
  const db = getTestPool();
  try {
    await login(page, 'moderator');
    await page.goto('/admin/changes/' + PROPOSAL);
    const { handoff } = await shortlistDescription(page);
    await db.query(`UPDATE "Camp" SET "communitySlug"='boulder' WHERE id=$1`, [CAMP]);
    const response = page.waitForResponse(res => res.url().endsWith('/survey-events') && res.request().method() === 'PUT');
    await handoff.click();
    expect((await response).status()).toBe(403);
    expect((await db.query('SELECT FROM "SurveyReviewEvent" WHERE "proposalId"=$1', [PROPOSAL])).rowCount).toBe(0);
  } finally {
    await cleanup();
  }
});

test('the sandboxed Survey card only requests a decision and the signed-in reviewer confirms it', async ({ page }) => {
  const { CAMP, PROPOSAL } = await seed();
  const db = getTestPool();
  const actors = async () =>
    (await db.query('SELECT actor FROM "SurveyReviewEvent" WHERE "proposalId"=$1 ORDER BY sequence', [PROPOSAL]))
      .rows.map((row) => row.actor);
  const guestRequests: string[] = [];
  const saves: number[] = [];
  try {
    await login(page);
    await page.goto(`/admin/changes/${PROPOSAL}`);
    await expect(field(page, 'city').getByTestId('use-proposed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Survey card' })).toHaveCount(0);
    const ask = await openAsk(page);
    await requestReview(page);
    await page.setViewportSize({ width: 320, height: 740 });
    page.on('request', (request) => {
      if (request.frame() !== page.mainFrame()) guestRequests.push(request.url());
    });
    page.on('response', (response) => {
      if (response.url().endsWith('/survey-events') && response.request().method() === 'PUT') saves.push(response.status());
    });
    const city = field(ask, 'city');
    const confirmation = ask.getByTestId('hosted-review-confirmation');
    const openCard = async (name: string) => {
      const row = field(ask, name);
      await row.getByRole('button', { name: 'Open Survey card' }).click();
      const iframe = row.getByTestId('hosted-review-frame');
      await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
      await expect(iframe).not.toHaveAttribute('inert');
      return iframe.contentFrame();
    };
    const frame = await openCard('city');
    const accept = frame.getByRole('button', { name: 'Accept proposed value' });
    await expect(accept).toBeVisible();
    await expect(frame.locator('body')).toContainText('Englewood');
    expect(await frame.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await ask.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

    // Even a well-shaped request cannot come from the parent, and the real
    // frame cannot ask for a decision with a different binding.
    const message = await frame.locator('main').evaluate((el) => ({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'survey_review_request_decision', arguments: {
        binding: el.dataset.binding, itemName: el.dataset.itemName, decision: 'accept',
      } },
    }));
    await accept.focus();
    await page.evaluate((msg) => window.postMessage(msg, '*'), message);
    await accept.evaluate((_, msg) => {
      msg.params.arguments.binding = 'wrong-binding';
      window.parent.postMessage(msg, '*');
    }, message);
    await expect(accept).toBeVisible();
    await accept.click();
    await expect(confirmation).toContainText('Kiln Club');
    await expect(confirmation.getByTestId('hosted-review-current')).toHaveText('Denver');
    await expect(confirmation.getByTestId('hosted-review-proposed')).toHaveText('Englewood');
    await expect(ask.locator('iframe')).toHaveCount(0);
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    expect(await actors()).toEqual([]);
    expect(saves).toEqual([]);

    // An unconfirmed request cannot follow a reviewer between contexts.
    await (await openCard('city')).getByRole('button', { name: 'Accept proposed value' }).click();
    await expect(confirmation).toBeVisible();
    await ask.getByRole('button', { name: 'Operations' }).click();
    await expectOnPage(page);
    await ask.getByRole('button', { name: 'This review' }).click();
    await expectInChat(page);
    await expect(confirmation).toHaveCount(0);
    expect(await actors()).toEqual([]);

    await (await openCard('city')).getByRole('button', { name: 'Accept proposed value' }).click();
    await confirmation.getByRole('button', { name: 'Confirm · Use suggestion' }).click();
    await expect(ask).toContainText('1 of 2 decisions saved');
    await expect(city.getByTestId('field-chip')).toHaveText('Use suggestion');
    await expect(ask.getByRole('button', { name: 'Apply & Resolve' })).toBeDisabled();
    expect(await actors()).toEqual(['admin@campfit.test']);

    await (await openCard('description')).getByRole('button', { name: 'Keep current value' }).click();
    await confirmation.getByRole('button', { name: 'Confirm · Keep current' }).click();
    await expect(ask).toContainText('2 of 2 decisions saved');
    expect(await actors()).toEqual(['admin@campfit.test', 'admin@campfit.test']);
    expect(saves).toEqual([200, 200]);
    expect(guestRequests).toEqual([]);
    const listing = async () => (await db.query('SELECT city, description FROM "Camp" WHERE id=$1', [CAMP])).rows[0];
    expect(await listing()).toEqual({ city: 'Denver', description: 'Old description' });
    await ask.getByRole('button', { name: 'Apply & Resolve' }).click();
    await expect(page).toHaveURL(/\/admin\/changes$/);
    expect(await listing()).toEqual({ city: 'Englewood', description: 'Old description' });
  } finally {
    await cleanup();
  }
});

test('asking for another crawl prepares only this review, waits for confirmation and reports the job', async ({ page }) => {
  const { CAMP, PROPOSAL } = await seed();
  const starts: unknown[] = [];
  const tools: string[] = [];
  try {
    // The run predates the log search window. The proposal itself still
    // proves a crawl happened, even without any retained log entries.
    const runId = 'chatrev-run-' + crypto.randomUUID();
    await getTestPool().query(
      `INSERT INTO "CrawlRun" (id,status,"startedAt","completedAt",trigger)
       VALUES ($1,'COMPLETED','2026-03-12T17:00:00Z','2026-03-12T18:00:00Z','SCHEDULED')`,
      [runId],
    );
    await getTestPool().query(
      `UPDATE "CampChangeProposal" SET "crawlRunId"=$1, "createdAt"='2026-03-12T18:00:00Z' WHERE id=$2`,
      [runId, PROPOSAL],
    );
    await login(page);
    await page.goto(`/admin/changes/${PROPOSAL}`);
    await expect(page.getByText(/^Crawl from Mar 12, 2026/)).toBeVisible();
    await crawlsStart(page);
    await page.route(`**/api/admin/camps/*/crawl`, (route) => {
      starts.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
      return route.fulfill(inLine('chat-test-run'));
    });
    await page.route('**/api/admin/crawl/chat-test-run/status-json', (route) => route.fulfill({
      json: { status: 'COMPLETED', processedCamps: 1, totalCamps: 1, newProposals: 1, errorCount: 0 },
    }));
    page.on('request', (request) => {
      if (request.url().endsWith('/api/admin/chat/mcp')) tools.push(request.postDataJSON().params.name);
    });
    const ask = await openAsk(page);
    await page.setViewportSize({ width: 320, height: 700 });
    const question = ask.getByRole('textbox', { name: 'Ask CampFit about this camp' });
    const request = async () => {
      await question.fill('So no record of a crawl.. yet the proposal came from a crawl? can we do another crawl?');
      await ask.getByRole('button', { name: 'Ask', exact: true }).click();
      await expect(ask.getByRole('heading', { name: 'Recrawl Kiln Club?' })).toBeVisible();
    };
    await expect(ask.getByRole('button', { name: /^Review changes/ })).toHaveCount(0);
    await request();
    await expect(ask.getByRole('log')).toContainText('The open review from Mar 12, 2026 came from a crawl run');
    await expect(ask.getByRole('button', { name: 'Start recrawl' })).toBeInViewport();
    expect(tools).toEqual(['prepare_recrawl']);
    expect(starts).toEqual([]);
    await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(ask.getByRole('log')).toContainText('No job was started');
    expect(starts).toEqual([]);
    await request();
    await ask.getByRole('button', { name: 'Start recrawl' }).click();
    await expect(ask.getByRole('log')).toContainText('Checking the website for Kiln Club');
    await expect(ask.getByRole('link', { name: 'Open new suggestions' })).toHaveAttribute('href', '/admin/changes?runId=chat-test-run');
    expect(starts).toEqual([{ path: `/api/admin/camps/${CAMP}/crawl`, body: { replaceReview: {
      id: PROPOSAL, reviewSessionId: expect.any(String), expectedEventCount: 0, appliedFields: [],
    } } }]);
    expect(tools).toEqual(['prepare_recrawl', 'prepare_recrawl']);
  } finally {
    await cleanup();
  }
});

test('a suggested rewrite is optional, compared with its parent and never selected automatically', async ({ page }) => {
  const { CAMP, PROPOSAL } = await seed();
  const db = getTestPool();
  try {
    await db.query('UPDATE "Camp" SET description=$1 WHERE id=$2', [current, CAMP]);
    await db.query(`UPDATE "CampChangeProposal" SET "proposedChanges"=$1, "snapshotRef"=$2,
      "snapshotBodyHash"=$3 WHERE id=$4`, [changes, snapshotRef, capture.bodyHash, PROPOSAL]);
    const requests: string[] = [];
    let release!: () => void;
    const paused = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/admin/review/*/rewrite', async route => {
      requests.push(route.request().postData()!);
      if (requests.length === 1) await paused;
      await route.fulfill({ json: { text: alternative } });
    });
    await login(page);
    await page.goto('/admin/changes/' + PROPOSAL);
    const ask = await openAsk(page);
    await requestReview(page);
    const desc = field(ask, 'description');
    await desc.getByRole('button', { name: 'Draft for families' }).click();
    const editor = desc.getByLabel('Family description');
    const reason = desc.getByLabel('Reason or rewrite request');
    const suggest = desc.getByRole('button', { name: 'Suggest rewrite' });
    await expect(suggest).toBeVisible();
    expect(requests).toEqual([]);
    await reason.fill('A private note');
    await suggest.click();
    await expect.poll(() => requests.length).toBe(1);
    await editor.fill('Manual edit');
    release();
    await expect(editor).toHaveValue('Manual edit');
    await desc.getByRole('button', { name: 'Undo typing' }).click();
    await expect(desc.getByRole('button', { name: /V2 from/ })).toHaveCount(0);
    await desc.getByLabel('AI rewrite focus').selectOption({ index: 2 });
    await suggest.click();
    await page.setViewportSize({ width: 320, height: 740 });
    const v2 = desc.getByRole('button', { name: /V2 from V1 · AI/ });
    await expect(v2).toHaveAttribute('aria-pressed', 'false');
    expect(await desc.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests.join('')).not.toContain('private note');
    await expect(editor).toHaveValue(suggestion);
    await expect(desc.locator('del').first()).toBeVisible();
    await expect(desc.locator('ins').first()).toBeVisible();
    await expect(desc.getByRole('button', { name: 'Use correction' })).toHaveCount(0);
    const preview = desc.getByRole('region', { name: 'Family preview' });
    await expect(preview.getByRole('status')).toHaveText('V1 selected');
    await v2.press('Enter');
    await expect(preview.getByRole('heading', { name: 'About' })).toBeVisible();
    await expect(preview).toContainText(alternative);
    await expect(preview.getByRole('status')).toHaveText('V2 selected');
    await desc.getByRole('checkbox', { name: /I checked/ }).press('Space');
    await page.keyboard.press('Tab');
    await expect(desc.getByRole('button', { name: 'Use correction' })).toBeFocused();
    expect((await db.query('SELECT FROM "SurveyReviewEvent" WHERE "proposalId"=$1', [PROPOSAL])).rowCount).toBe(0);
    await page.keyboard.press('Enter');
    await expect(ask).toContainText('1 of 1 decisions saved');
    await expect(desc.getByTestId('decided-chip')).toHaveText('Pending application');
    await expect(preview).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await ask.getByRole('button', { name: 'Show on page' }).click();
    await expect(field(page, 'description')).toContainText(alternative);
    await expect(page.getByRole('button', { name: 'Apply & Resolve' })).toBeEnabled();
    expect((await db.query('SELECT description FROM "Camp" WHERE id=$1', [CAMP])).rows[0].description).toBe(current);
  } finally {
    await cleanup();
  }
});
