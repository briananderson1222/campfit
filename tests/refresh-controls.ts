import { expect, type Page } from '@playwright/test';

export async function expectMovedPrograms(page: Page) {
  await expect(page.getByRole('heading', { name: 'Moved sites', exact: true })).toBeVisible();
  const rows = page.getByRole('main').locator('li > details[open]');
  await expect(rows.first()).toBeVisible();
  const programs = rows.filter({ hasText: 'Source moved ·' });
  for (const program of await programs.all()) {
    const target = await program.getByRole('link', { name: /^Monitored program/ }).getAttribute('href');
    expect(target).toMatch(/^https:\/\//);
    await expect(program.getByRole('link', { name: /^Check .*↗/ })).toHaveAttribute('href', target!);
    await expect(program.getByText(/The public link is unchanged/)).toBeVisible();
  }
  console.log('Moved sites', JSON.stringify({
    monitored: await programs.count(),
    ageDifferences: await programs.filter({ hasText: 'Ages on CampFit' }).count(),
    olderSeasons: await programs.filter({ hasText: /still lists a \d{4} schedule/ }).count(),
  }));
}

export async function openFindings(page: Page) {
  const menu = page.getByRole('navigation', { name: 'Refresh filters' }).locator('details');
  if (!(await menu.evaluate(node => node.hasAttribute('open')))) await menu.locator('summary').click();
  await expect(menu).toHaveAttribute('open', '');
}

// Queue contents change throughout the day. Exercise the controls even
// when there are no imminent openings or shared pages left to review.
export async function expectRefreshFilters(page: Page, expectUnreadable = false) {
  const filters = page.getByRole('navigation', { name: 'Refresh filters' });
  await openFindings(page);
  await expect(filters.getByRole('link', { name: /^Registration this week \(\d+\)$/ }))
    .toHaveAttribute('href', '/admin/crawls/coverage?view=openings');
  await filters.getByRole('link', { name: /^Public without dates/ }).click();
  await expect(page.getByRole('heading', { name: 'Public without dates', exact: true })).toBeVisible();
  await openFindings(page);
  const moves = filters.getByRole('link', { name: /^Moved sites \([1-9]/ });
  if (await moves.count()) {
    await moves.click();
    await expectMovedPrograms(page);
    await openFindings(page);
    await filters.getByRole('link', { name: /^Public without dates/ }).click();
    await expect(page.getByRole('heading', { name: 'Public without dates', exact: true })).toBeVisible();
  }
  if (await filters.locator('details[open]').count()) await filters.locator('summary').click();
  const sources=page.getByRole('link',{name:/^Review \d+ unreadable date sources?$/});
  if (expectUnreadable) await expect(sources).toBeVisible();
  if (await sources.count()) {
    await sources.click();
    await expect(page.getByRole('heading',{name:'Unreadable date sources',exact:true})).toBeVisible();
    await expect(page.locator('summary').filter({hasText:/Source (unreadable|moved)/}).first()).toBeVisible();
  }
  const partial=page.getByRole('link',{name:/^\d+ listings? (?:has|have) unreadable linked pages$/});
  if(await partial.count()) {
    await partial.click();
    await expect(page.getByRole('heading',{name:'Unreadable linked pages',exact:true})).toBeVisible();
    await expect(page.locator('summary').filter({hasText:/links? failed/}).first()).toBeVisible();
  }
  await openFindings(page);
  await filters.getByRole('link',{name:/^Rechecks \(/}).click();
  await expect(page.getByRole('heading',{name:'Rechecks',exact:true})).toBeVisible();
  await expect(page.getByText(/one-time schedule checks/)).toBeVisible();
  await openFindings(page);
  await filters.getByRole('link',{name:/^Date leads/}).click();
  await expect(page.getByRole('heading',{name:'Date leads',exact:true})).toBeVisible();
  await openFindings(page);
  await filters.getByRole('link', { name: /^Limited checks \(\d+\)$/ }).click();
  await expect(page.getByRole('heading', { name: 'Limited checks', exact: true })).toBeVisible();
  await openFindings(page);
  await expect(filters.getByRole('link', { name: /^Limited checks/ })).toHaveAttribute('aria-current', 'page');
}

export async function expectCrawlFollowUp(page: Page) {
  const filters = page.getByRole('group', { name: 'Filter crawl results' });
  await expect(filters.getByRole('combobox', { name: 'Crawl result' })).toBeEnabled();
  const results = filters.getByRole('combobox', { name: 'Crawl result' });
  if (await results.locator('option[value="DATES"]').count()) {
    const original = await results.inputValue();
    await results.selectOption('DATES');
    await expect(page.getByRole('button', { name: 'Retry', exact:true })).toHaveCount(0);
    await results.selectOption(original);
  }
  const shared = page.getByRole('button', { name: 'Show only this page' });
  if (await shared.count()) {
    await shared.first().click();
    await expect(shared).toHaveCount(0);
    await filters.getByRole('button', { name: 'Clear shared page filter' }).click();
    await expect(shared.first()).toBeVisible();
  }
}
