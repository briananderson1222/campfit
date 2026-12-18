import { expect, test, type Page } from '@playwright/test';

// These specs drive a real pending proposal, so they need a live dev server + DB
// (.env.local). They WRITE to that database (a Survey decision on a real
// proposal, never cleaned up), so CI runs them only through the manual
// `survey_browser_proof` job (workflow_dispatch), never on PRs. The review surface is the single embedded
// Survey workbench (1.12.0 field-diff cards + per-card audit); the saved-decision
// trail remains as the audit ledger.

test('renders Survey workbench on a real pending proposal detail page', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page);

  await page.goto('/admin/changes');
  await expect(page.getByRole('heading', { name: 'Camp changes' })).toBeVisible();

  const firstProposal = page.locator('a[href^="/admin/changes/"]').first();
  if (await firstProposal.count() === 0) {
    test.skip(true, 'No pending proposals are available in this environment.');
  }

  await firstProposal.click();
  await expect(page).toHaveURL(/\/admin\/changes\/[^?]+/);

  const surveyPanel = page.getByTestId('real-proposal-survey-workbench');
  await expect(surveyPanel).toBeVisible();
  await expect(surveyPanel).toContainText('decisions saved');
  await expect(surveyPanel).toContainText('Choices save automatically');
  await surveyPanel.getByText('Decision history', { exact: true }).click();
  await expect(surveyPanel.getByTestId('survey-review-trail')).toBeVisible();
  await expect(surveyPanel.getByTestId('survey-review-trail')).toContainText('Saved Survey decisions');
  await expect(surveyPanel.getByTestId('survey-review-trail')).toContainText('Replay checked');
  await expect(surveyPanel.getByTestId('review-fields')).toBeVisible();
  await expect(surveyPanel.getByTestId('review-field').first()).toBeVisible();

  await page.getByRole('button', { name: 'Hide Survey' }).click();
  await expect(surveyPanel.getByTestId('review-fields')).toBeHidden();
  await page.getByRole('button', { name: 'Show Survey' }).click();
  await expect(surveyPanel.getByTestId('review-fields')).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test('persists Survey review decisions on a real pending proposal detail page', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium-desktop', 'single-project persistence check avoids racing on live proposal events');
  const consoleErrors = collectConsoleErrors(page);

  await page.goto('/admin/changes');
  await expect(page.getByRole('heading', { name: 'Camp changes' })).toBeVisible();

  const firstProposal = page.locator('a[href^="/admin/changes/"]').first();
  if (await firstProposal.count() === 0) {
    test.skip(true, 'No pending proposals are available in this environment.');
  }

  await firstProposal.click();
  await expect(page).toHaveURL(/\/admin\/changes\/[^?]+/);

  const surveyPanel = page.getByTestId('real-proposal-survey-workbench');
  await expect(surveyPanel.getByTestId('review-fields')).toBeVisible();

  // A live proposal may already carry persisted decisions, so target a field that
  // is still in the undecided "review" state — deciding an already-decided field
  // is idempotent and would persist no new event.
  const undecided = surveyPanel.locator('[data-testid="review-field"][data-state="review"]')
    .filter({has: page.locator('[data-testid="use-proposed"]:enabled')}).first();
  if (await undecided.count() === 0) {
    test.skip(true, 'Every field on this live proposal is already decided.');
  }

  // Pin the chosen field by its STABLE `data-field` before deciding it. A
  // `[data-state="review"]` locator is not stable: once we accept the field its
  // `data-state` flips to `accepted`, so re-resolving the review-state locator
  // would drift to a different still-undecided card and assert against the wrong
  // decided-chip.
  const fieldName = await undecided.getAttribute('data-field');
  const field = surveyPanel.locator(`[data-testid="review-field"][data-field="${fieldName}"]`);

  const surveyEventsPut = waitForSurveyEventsPut(page);
  await field.getByTestId('use-proposed').click();
  await expect(field.getByTestId('decided-chip')).toBeVisible();
  await surveyEventsPut;

  await surveyPanel.getByText('Decision history', { exact: true }).click();
  await expect(surveyPanel.getByTestId('survey-review-trail-result').first()).toBeVisible();
  await expect(surveyPanel.getByTestId('survey-review-trail')).toContainText(/Saved decision applies proposed value|Saved correction requires separate verification/);

  await page.reload();
  const reloadedSurveyPanel = page.getByTestId('real-proposal-survey-workbench');
  await reloadedSurveyPanel.getByText('Decision history', { exact: true }).click();
  await expect(reloadedSurveyPanel.getByTestId('survey-review-trail')).toContainText('Snapshot matched');
  await expect(reloadedSurveyPanel.getByTestId('survey-review-trail')).toContainText(/Saved decision applies proposed value|Saved correction requires separate verification/);

  expect(consoleErrors).toEqual([]);
});

async function waitForSurveyEventsPut(page: Page) {
  const response = await page.waitForResponse((candidate) =>
    candidate.url().includes('/survey-events') && candidate.request().method() === 'PUT',
  );
  const body = response.request().postDataJSON() as { reviewSessionId?: unknown } | null;
  expect(typeof body?.reviewSessionId).toBe('string');
  expect(response.ok(), await response.text()).toBe(true);
  return response;
}

function collectConsoleErrors(page: Page): string[] {
  const consoleErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    consoleErrors.push(error.message);
  });

  return consoleErrors;
}
