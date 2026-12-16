import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertTestDatabase, closeTestPool, getTestPool } from '../integration/test-db';

// Survey decisions inside Ask CampFit. The chat shows the page's own decision
// card (moved, never copied or remounted); the review, its persistence and its
// guards are the real ones. No model is called.

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

const ORIGIN = 'http://127.0.0.1:3198';
const CAMP = 'chatrev-camp';
const PROPOSAL = 'chatrev-review';

async function login(page: Page) {
  await page.goto('/admin');
  await page.getByPlaceholder('you@example.com').fill('admin@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL(ORIGIN + '/admin');
}

async function cleanup() {
  await getTestPool().query(`
    DELETE FROM "SurveyReviewEvent" WHERE "proposalId" LIKE 'chatrev-%';
    DELETE FROM "SurveyReviewSession" WHERE "proposalId" LIKE 'chatrev-%';
    DELETE FROM "CampChangeProposal" WHERE id LIKE 'chatrev-%';
    DELETE FROM "Camp" WHERE id LIKE 'chatrev-%';`);
}

async function seed() {
  await cleanup();
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,description) VALUES
      ('${CAMP}','${CAMP}','Kiln Club','denver','SUMMER_DAY','ARTS','https://kiln.example/club','Denver','Old description');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority,"rawExtraction") VALUES
      ('${PROPOSAL}','${CAMP}','https://kiln.example/club',
        '{"description":{"old":"Old description","new":"Wheel throwing for ages 9 to 13.","excerpt":"Wheel throwing for ages 9 to 13.","confidence":0.9},
          "city":{"old":"Denver","new":"Englewood","excerpt":"Our studio is in Englewood.","confidence":0.8}}',
        0.85,'fixture',0,'{}');`);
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
  await seed();
  const modelCalls: string[] = [];
  try {
    await page.route('**/api/admin/chat', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { available: true, standard: 'crawler-std' } })
        : route.fallback());
    await page.route('**/api/admin/chat/investigate', (route) => {
      modelCalls.push(route.request().url());
      return route.fulfill({ status: 500, json: { error: 'Not expected in this test' } });
    });
    await login(page);
    await page.goto(`/admin/review/${PROPOSAL}`);

    // The review starts on the page, as always.
    await expect(page.getByTestId('real-proposal-survey-workbench')).toHaveCount(1);
    await expectOnPage(page);
    await markCard(page);

    // Open the chat on this review and bring the card in.
    const ask = await openAsk(page);
    await expect(ask.getByRole('group', { name: 'Chat about' }).getByRole('button', { name: 'This review' }))
      .toHaveAttribute('aria-pressed', 'true');
    const reviewChanges = ask.getByRole('button', { name: /^Review changes/ });
    await expect(reviewChanges).toContainText('0 of 2 decisions saved');
    await reviewChanges.click();
    await expectInChat(page);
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
    await expect(page).toHaveURL(/\/admin\/review$/);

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
