import { crawlsStart, inLine } from './crawl-queue';
import axe from 'axe-core';
import { expectCrawlFollowUp, expectMovedPrograms, expectRefreshFilters, openFindings } from '../refresh-controls';
import { expectMailPanel } from '../mail-panel';
import { SUMMER_WEEKS, SUMMER_YEAR } from '../../lib/types';
import { expect, test, type Page } from '@playwright/test';
import { assertTestDatabase, getTestPool, closeTestPool } from '../integration/test-db';

test.beforeAll(assertTestDatabase);
test.afterAll(closeTestPool);

async function login(page: Page, role = 'admin', path = '/admin') {
  await page.goto(path.startsWith('/admin') ? path : '/auth/login?next=' + encodeURIComponent(path));
  await page.getByPlaceholder('you@example.com').fill(role + '@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL('http://127.0.0.1:3198' + path);
}

/** The fixed Ask CampFit bubble, not the sidebar entry of the same name. */
function askLauncher(page: Page) {
  return page.getByRole('button', { name: 'Ask CampFit', exact: true }).locator('xpath=self::*[not(ancestor::nav)]');
}

test('trust review, editors and family pages meet accessibility checks in both themes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await login(page);
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of ['/admin','/admin/flags', '/admin/flags?view=history', '/admin/camps/clay', '/admin/providers/arts',
      '/admin/source-checks', '/c/denver', '/c/denver/camps/print', '/c/denver/calendar']) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
      await expect(page.locator('h1').first()).toBeVisible();
      if (path === '/admin/flags' || path === '/admin/source-checks') {
        // Axe cannot detect contrast over a gradient painted by a sibling.
        const sky = await page.locator('main h1').first().evaluate(el => getComputedStyle(el).getPropertyValue('--sky').trim());
        expect(sky).toBe(colorScheme === 'dark' ? '#21374d' : '#dfefed');
      }
      await page.addScriptTag({ content: axe.source });
      const violations = await page.evaluate(async () => {
        const result = await (window as typeof window & { axe: typeof axe }).axe.run({
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return result.violations.map(({ id, nodes }) => ({ id, selectors: nodes.map(n => n.target) }));
      });
      expect.soft(violations, colorScheme + ' ' + path).toEqual([]);
    }
  }
});

test('Staff flags identify records, update counts and reach older flags on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page, 'admin', '/admin/flags');
  const flags = page.getByRole('region', { name: 'Review flags' });
  const flag = flags.getByRole('article').filter({ hasText: 'Check closing date' });
  await expect(page.getByRole('heading', { name: 'Legacy attestations' })).toHaveCount(0);
  await expect(flag.getByRole('link', { name: 'Check site' })).toHaveAttribute('href', 'https://arts.example/print');
  await expect(flag.getByRole('link', { name: /Edit camp/ })).toHaveAttribute('target', '_blank');
  await expect(flag.getByRole('link', { name: /Printmaking/ })).toHaveAttribute('href', '/admin/camps/print');
  await flag.getByText('Close flag').click();
  await flag.getByRole('button', { name: 'Fixed' }).click();
  await expect(flags).toContainText('No open flags.');
  await flags.getByRole('link', { name: /Closed · 1/ }).click();
  await flag.getByRole('button', { name: 'Reopen' }).click();
  await expect(flags).toContainText('No closed flags.');
  await flags.getByRole('link', { name: /Open · 1/ }).click();
  await expect(flag).toBeVisible();
  const db = getTestPool();
  try {
    await db.query(`INSERT INTO "ReviewFlag" (id, "entityType", "entityId", comment, "createdBy", "createdAt")
      SELECT 'paging-' || n, 'PROVIDER', 'arts', 'More flags', 'admin', now() + interval '1 day'
      FROM generate_series(1,25) n`);
    await page.reload();
    await expect(flags).toContainText('Open · 26');
    await expect(flags.getByRole('link', { name: /Maple Arts/ }).first()).toHaveAttribute('href', '/admin/providers/arts');
    await flags.getByRole('link', { name: 'Next' }).click();
    await expect(flag).toBeVisible();
    await expect(flags).toContainText('Page 2 of 2');
    await flags.getByRole('link', { name: 'Previous' }).click();
    await expect(flags).toContainText('Page 1 of 2');
    await flags.getByLabel('Search staff flags').fill('closing date');
    await expect(page).toHaveURL(/q=closing\+date/);
    await expect(flags.getByLabel('Search staff flags')).toBeFocused();
    await expect(flag).toBeVisible();
    await expect(flags).toContainText('Open · 1');
  } finally {
    await db.query(`DELETE FROM "ReviewFlag" WHERE id LIKE 'paging-%'`);
  }
});

test('operations charts work on phones and restrict budget data to admins', async ({page,context})=>{
  const pool=getTestPool();
  await pool.query(`INSERT INTO "CrawlRun" (id,"startedAt",status,"campLog")
    SELECT 'ops-'||i,now()-i*interval '1 day','COMPLETED',
      (SELECT jsonb_agg(jsonb_build_object('campId','ops','status',CASE WHEN j%5=0 THEN 'error' ELSE 'no_changes' END,
        'budget',jsonb_build_object('calls',2,'cutoffs',1))) FROM generate_series(1,(i*7%13)+1) j)
      FROM generate_series(0,13) i`);
  try{
    await login(page, 'admin', '/admin/insights');
    const chart=page.getByRole('region',{name:'Operations history'});
    // Hold the client bundles on a fresh navigation. Server-rendered totals
    // remain readable, but clicks must never disappear before hydration.
    const cold = await context.newPage();
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    await cold.route('**/*', async (route) => {
      if (route.request().resourceType() === 'script') await ready;
      await route.continue();
    });
    const history = cold.getByRole('region', { name: 'Operations history' });
    const metric = history.getByRole('button', { name: 'Discovery', exact: true });
    const day = history.getByLabel('Inspect a day');
    const today = history.getByRole('group', { name: 'Choose a day to inspect' }).getByRole('button').last();
    try {
      await cold.goto('/admin/insights', { waitUntil: 'commit' });
      await expect(history.getByText(/crawl attempts/).first()).toBeVisible();
      await expect(metric).toBeDisabled({ timeout: 3000 });
      await expect(day).toBeDisabled();
      await expect(today).toBeDisabled();
    } finally {
      release();
    }
    await day.selectOption('13');
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await metric.click();
    await expect(metric).toHaveAttribute('aria-pressed', 'true');
    await expect(day).toHaveValue('');
    await cold.close();

    for(const width of [1280,390,320]){
      await page.setViewportSize({width,height:850});
      await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),width!==1280);
      await expect(chart.getByRole('button',{name:'Crawls'})).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const days=chart.getByRole('group',{name:'Choose a day to inspect'}).getByRole('button');
      await expect(days).toHaveCount(14);
      await days.last().click();
      await expect(days.last()).toHaveAttribute('aria-pressed','true');
      await expect(chart.getByLabel('Inspect a day')).toHaveValue('13');
      await chart.getByLabel('Inspect a day').selectOption('');
      for(const name of ['Discovery','Reviews','AI usage','Crawls']){
        await chart.getByRole('button',{name,exact:true}).click();
        await expect(chart.getByRole('button',{name,exact:true})).toHaveAttribute('aria-pressed','true');
      }
      await page.evaluate(()=>window.scrollTo(0,0));
      if(process.env.CAMPFIT_AUDIT_IMAGES)await page.screenshot({path:process.env.CAMPFIT_AUDIT_IMAGES+'/ops'+width+'.png'});
    }
    await page.getByRole('navigation',{name:'Refresh queue'}).getByRole('link',{name:/Due without AI/}).click();
    await expect(page.getByRole('heading',{name:'Due without AI',exact:true})).toBeVisible();
    await context.clearCookies();
    await login(page,'moderator','/admin/insights');
    await expect(chart).toBeVisible();
    await expect(chart.getByRole('button',{name:'AI usage'})).toHaveCount(0);
  }finally{await pool.query(`DELETE FROM "CrawlRun" WHERE id LIKE 'ops-%'`)}
});

test('model evaluations show runs by field, open a run, retire a case and stop a run, for site admins only', async ({ page, context }) => {
  const pool = getTestPool();
  const page64 = Buffer.alloc(64, 1);
  try {
    const cases = await pool.query<{ id: string }>(
      `INSERT INTO "EvalCase"(proposal, camp, listing, expected, page, "pageHash", origin, reviewed, "createdBy")
       SELECT 'eval-fixture-'||i, 'clay', jsonb_build_object('name', 'Evaluation fixture '||i, 'websiteUrl', 'https://www.fixture-camp.example.test/camps'),
         '{"schedules":{"value":[],"decision":"applied"},"pricing":{"value":[],"decision":"applied"},"name":{"value":"x","decision":"kept"}}',
         $1, 'hash', CASE WHEN i = 1 THEN 'review' ELSE 'rule-review' END, now() - i * interval '1 hour', 'admin@campfit.test'
       FROM generate_series(1, 2) i RETURNING id`, [page64]);
    const runs = await pool.query<{ id: string }>(
      `INSERT INTO "EvalRun"(model, "answerLimit", "caseLimit", "ruleReviews", status, "startedBy", created, started, finished, reason)
       VALUES ('small-model@fixture', 4096, 2, true, 'DONE', 'admin@campfit.test', now() - interval '2 hours', now() - interval '2 hours', now(), NULL),
              ('large-model@fixture', 8192, 2, true, 'RUNNING', 'admin@campfit.test', now(), now(), NULL, NULL) RETURNING id`);
    const [small, large] = runs.rows.map((row) => row.id);
    await pool.query(
      `INSERT INTO "EvalResult"(run, "case", outcome, fields, scored, matched, declined, repeated, tokens, calls, cutoffs, ms, reason) VALUES
        ($1,$3,'read','{"schedules":"match","pricing":"missing","name":"repeated"}',2,1,1,1,21000,1,0,9000,NULL),
        ($1,$4,'no-match','{"schedules":"missing","pricing":"missing","name":"quiet"}',2,0,1,0,18000,1,0,7000,'ambiguous-multi-item'),
        ($2,$3,'read','{"schedules":"match","pricing":"match","name":"quiet"}',2,2,1,0,30000,1,0,15000,NULL)`,
      [small, large, cases.rows[0]!.id, cases.rows[1]!.id]);

    await login(page, 'admin', '/admin/crawls');
    // The sidebar has the same destination. This is the crawl monitor's own link.
    await page.getByRole('main').getByRole('link', { name: 'Model evaluations' }).click();
    await expect(page.getByRole('heading', { name: 'Model evaluations', level: 1 })).toBeVisible();
    const runTable = page.getByRole('table', { name: 'Evaluation runs' });
    const smallRow = runTable.getByRole('row').filter({ hasText: 'small-model' });
    await expect(smallRow).toContainText('1 of 2');
    await expect(smallRow).toContainText('25%');
    await expect(smallRow).toContainText('1 of 4');
    // One page was read: its two values are the ones a model could have got right.
    await expect(smallRow).toContainText('50%');
    await expect(smallRow).toContainText('1 of 2');
    await expect(smallRow).toContainText('Finished');
    const byField = page.getByRole('table', { name: 'Values right by field' });
    await expect(byField.getByRole('row').filter({ hasText: 'Pricing' })).toContainText('0 of 2');
    await expect(byField.getByRole('row').filter({ hasText: 'Pricing' })).toContainText('1 of 1');
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'width ' + width).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 1280, height: 850 });

    await smallRow.getByRole('link', { name: 'small-model' }).click();
    const pages = page.getByRole('table', { name: 'Pages in this run' });
    await expect(pages.getByRole('row').nth(1)).toContainText('Could not pick the program');
    await expect(pages.getByRole('row').filter({ hasText: 'Evaluation fixture 1' })).toContainText('Name: suggested again · Pricing: missed');

    const library = page.getByRole('table', { name: 'Cases' });
    await library.getByRole('button', { name: 'Retire the case for Evaluation fixture 2' }).click();
    await expect(library.getByRole('button', { name: 'Bring back the case for Evaluation fixture 2' })).toBeVisible();
    expect((await pool.query(`SELECT "retiredBy" FROM "EvalCase" WHERE proposal = 'eval-fixture-2'`)).rows[0].retiredBy).toBe('admin@campfit.test');

    // No model key in this environment: the page says so instead of offering a run.
    await expect(page.getByText('No model is available. Check the model key in the crawl settings.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run evaluation' })).toHaveCount(0);
    // A run in progress can be stopped.
    await runTable.getByRole('button', { name: 'Stop this run' }).click();
    await expect(runTable.getByRole('row').filter({ hasText: 'large-model' })).toContainText('Stopped by an admin');
    await expect(runTable.getByRole('button', { name: 'Stop this run' })).toHaveCount(0);

    // Moderators see neither the link nor the page, and cannot start, stop or retire.
    await context.clearCookies();
    await login(page, 'moderator', '/admin/crawls');
    await expect(page.getByRole('link', { name: 'Model evaluations' })).toHaveCount(0);
    await page.goto('/admin/crawls/evals');
    await expect(page.getByRole('heading', { name: 'Model evaluations' })).toHaveCount(0);
    for (const [method, path, data] of [['POST', 'runs', { model: 'x', answerLimit: 4096, caseLimit: 1 }], ['PATCH', 'runs', { id: small }],
      ['POST', 'cases', {}], ['PATCH', 'cases', { id: cases.rows[0]!.id, retired: true }]] as const) {
      expect((await page.request.fetch('/api/admin/evals/' + path, { method, data })).status(), method + ' ' + path).toBe(403);
    }
  } finally {
    await pool.query(`DELETE FROM "EvalRun" WHERE model LIKE '%@fixture'`);
    await pool.query(`DELETE FROM "EvalCase" WHERE proposal LIKE 'eval-fixture-%'`);
  }
});

test('chat evaluations take starter and staff questions, show runs by report, and retire a question', async ({ page }) => {
  const pool = getTestPool();
  try {
    await login(page, 'admin', '/admin/crawls/evals');
    await page.getByRole('navigation', { name: 'What to evaluate' }).getByRole('link', { name: 'Admin chat' }).click();
    await expect(page.getByRole('link', { name: 'Admin chat' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('No questions yet. Add the starter questions above.')).toBeVisible();
    await page.getByRole('button', { name: /^Add \d+ starter questions$/ }).click();
    await expect(page.getByRole('status')).toHaveText(/^Added \d+ starter questions\.$/);
    await expect(page.getByRole('button', { name: /starter question/ })).toHaveCount(0);
    const library = page.getByRole('table', { name: 'Questions' });
    await expect(library.getByRole('row').filter({ hasText: 'Anything urgent here?' })).toContainText('Asked on Source checks');
    await expect(library.getByRole('row').filter({ hasText: 'What about its open flags?' })).toContainText('A follow-up question');

    // A question the model never sees is refused; a listing question needs its camp.
    await page.getByLabel('Add a question').fill('What can you do?');
    await page.getByRole('button', { name: 'Add question' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'fixed help text' })).toBeVisible();
    await page.getByLabel('Add a question').fill('Is Juniper Ridge Camp still open?');
    await page.getByLabel('Report that answers it').selectOption('listing');
    await page.getByLabel('Camp it names').fill('Juniper Ridge Camp');
    await page.getByRole('button', { name: 'Add question' }).click();
    const added = library.getByRole('row').filter({ hasText: 'Is Juniper Ridge Camp still open?' });
    await expect(added).toContainText('A named listing');
    await expect(added).toContainText('Staff');
    await expect(page.getByLabel('Add a question')).toHaveValue('');

    const cases = await pool.query<{ id: string; message: string }>(`SELECT id, message FROM "ChatEvalCase" ORDER BY created, id LIMIT 3`);
    const run = (await pool.query<{ id: string }>(
      `INSERT INTO "EvalRun"(kind, model, "answerLimit", "caseLimit", status, "startedBy", started, finished)
       VALUES ('chat', 'small-model@fixture', 1024, 3, 'DONE', 'admin@campfit.test', now(), now()) RETURNING id`)).rows[0]!.id;
    await pool.query(
      `INSERT INTO "ChatEvalResult"(run, "case", picked, routed, named, answered, grounded, tokens, ms, reply) VALUES
        ($1,$2,'health',true,NULL,true,true,640,2100,'87% of listings were read.'), ($1,$3,'work',false,NULL,true,true,600,1900,NULL),
        ($1,$4,'work',true,NULL,true,false,700,2300,'About 99 items need attention.')`,
      [run, ...cases.rows.map((row) => row.id)]);
    await page.reload();
    const runs = page.getByRole('table', { name: 'Chat evaluation runs' });
    const row = runs.getByRole('row').filter({ hasText: 'small-model' });
    await expect(row).toContainText('33%');
    await expect(row).toContainText('1 of 3');
    await expect(row).toContainText('2 of 3');
    await expect(page.getByRole('table', { name: 'Right report by topic' }).getByRole('row').filter({ hasText: 'Site health' })).toContainText('1 of 2');
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'width ' + width).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 1280, height: 850 });
    await row.getByRole('link', { name: 'small-model' }).click();
    const asked = page.getByRole('table', { name: 'Questions in this run' });
    await expect(asked.getByRole('row').nth(1)).toContainText('Chose Top priorities');
    await expect(asked.getByRole('row').nth(2)).toContainText('Answer has a figure that is not in the report or worked out from it');
    await expect(asked.getByRole('row').nth(2)).toContainText('About 99 items need attention.');
    await expect(asked.getByRole('row').nth(3)).toContainText('Right');
    // The crawler tab does not list a chat run.
    await page.getByRole('link', { name: 'Crawler', exact: true }).click();
    await expect(page.getByText('No evaluation has been run yet.')).toBeVisible();
    await page.goBack();

    await library.getByRole('button', { name: 'Retire the case for Is Juniper Ridge Camp still open?' }).click();
    await expect(library.getByRole('button', { name: 'Bring back the case for Is Juniper Ridge Camp still open?' })).toBeVisible();
    for (const [method, data] of [['POST', { starter: true }], ['PATCH', { id: cases.rows[0]!.id, retired: true }]] as const) {
      const context = await page.context().browser()!.newContext();
      expect((await context.request.fetch('http://127.0.0.1:3198/api/admin/evals/chat-cases', { method, data })).status(), method).toBe(401);
      await context.close();
    }
  } finally {
    await pool.query(`DELETE FROM "EvalRun" WHERE model LIKE '%@fixture'`);
    await pool.query(`DELETE FROM "ChatEvalCase"`);
  }
});

test('empty browser posts count once in public activity and honor opt-outs', async ({ page }) => {
  const db = getTestPool();
  await db.query('TRUNCATE "PublicActivity"');
  await page.goto('/auth/login');
  const status = await page.evaluate(async () => {
    const response = await fetch('/api/activity', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'X-CampFit-Action': 'provider_visit' },
    });
    return response.status;
  });
  expect(status).toBe(204);
  const headers = { Origin: new URL(page.url()).origin, 'X-CampFit-Action': 'provider_visit' };
  const optedOut = await page.request.post('/api/activity', { headers: { ...headers, 'Sec-GPC': '1' } });
  expect(optedOut.status()).toBe(204);
  const withBody = await page.request.post('/api/activity', { headers, data: 'unexpected' });
  expect(withBody.status()).toBe(400);
  expect((await db.query('SELECT event, total::int FROM "PublicActivity"')).rows)
    .toEqual([{ event: 'provider_visit', total: 1 }]);
  for (const action of ['search_results','search_empty','camp_saved','open_session']) {
    const counted = await page.request.post('/api/activity',{headers:{...headers, 'X-CampFit-Action':action}});
    expect(counted.status()).toBe(204);
  }
  await login(page);
  // Audience figures are on Insights, not on the Work page.
  await expect(page.getByRole('region', {name:'Public activity'})).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Admin navigation' }).getByRole('link', { name: 'Insights' }).click();
  await expect(page).toHaveURL(/\/admin\/insights$/);
  const traffic = page.getByRole('region', {name:'Public activity'});
  await traffic.getByRole('link', { name: 'Last 30 days' }).click();
  await expect(page).toHaveURL(/\/admin\/insights\?period=30#activity$/);
  await expect(traffic.getByRole('heading', { name: 'Public activity' })).toBeInViewport();
  await expect(traffic).toContainText('50% of 2 searches returned no camps.');
  await expect(traffic.locator('dl > div').filter({ hasText: 'Successful saves' }).locator('dd')).toHaveText('1');
  await expect(traffic.locator('dl > div').filter({ hasText: 'Provider clicks' }).locator('dd')).toHaveText('1');
});

test('only site admins see mail setup and aggregate alert failures', async ({ page, context }) => {
  await getTestPool().query(`INSERT INTO "Notification" ("userId",type,channel,title,body,"scheduledFor",status)
    VALUES ('parent','REGISTRATION_OPENS','EMAIL','Private alert','Private message body',now() AT TIME ZONE 'UTC','FAILED')`);
  await login(page, 'admin', '/admin/insights');
  await expectMailPanel(page);
  const panel = page.getByRole('region', { name: 'Email delivery' });
  await expect(panel).toContainText('1 failed');
  await expect(page.getByRole('region', {name:'Public activity'})).toContainText('Provider clicks');
  await expect(page.getByRole('region', { name: 'Parent activity' })).toContainText('Qualified referrals');
  await expect(panel).toContainText('Public inbox hidden');
  await expect(panel).not.toContainText('Private message body');
  await expect(panel.getByRole('link', { name: 'Sender domains' })).toHaveAttribute('href', 'https://resend.com/domains');
  await context.clearCookies();
  await login(page, 'moderator', '/admin/insights');
  await expect(page.getByRole('heading', { name: 'Insights' })).toBeVisible();
  await expect(panel).toHaveCount(0);
});

test('admin screens load at desktop and phone widths', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await login(page);
  for (const path of [
    '',
    '/drafts',
    '/drafts?tab=leads',
    '/drafts?tab=duplicates',
    '/drafts?tab=history',
    '/changes',
    '/changes?tab=corrections',
    '/changes/clay-review',
    '/provider-changes',
    '/provider-changes/arts-review',
    '/crawls',
    '/crawls/refresh',
    '/crawls/diagnostics',
    '/crawls/evals',
    '/crawls/evals?kind=chat',
    '/requests',
    '/source-checks',
    '/providers',
    '/providers/arts',
    '/providers/new',
    '/discovery',
    '/discovery/guide',
    '/camps',
    '/camps?view=hours',
    '/camps/clay',
    '/camps/new',
    '/staff',
    '/staff/staff',
    '/flags',
    '/flags?view=history',
    '/flags?view=closed',
    '/insights',
    '/pictures',
    '/users',
  ]) {
    await test.step('/admin' + path, async () => {
      const res = await page.goto('/admin' + path);
      expect.soft(res?.status(), path).toBe(200);
      await page
        .locator('main h1')
        .first()
        .waitFor({ timeout: 5500 })
        .catch(() => {});
      await expect.soft(page.locator('main h1').first(), path).toBeVisible({ timeout: 1200 });
      await expect.soft(page.getByText('Could not load this page'), path).toHaveCount(0);
      for (const width of [1280, 1024, 768, 640, 375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        const overflow = await page
          .locator('main')
          .last()
          .evaluate((main) => main.scrollWidth - main.clientWidth);
        expect.soft(overflow, path + ' at ' + width).toBeLessThanOrEqual(2);
        // On a phone a panel runs edge to edge (admin-phone.css). One that is
        // pulled out but shares its row, or sits inside padding, would overlap.
        if (width < 640)
          expect
            .soft(
              await page
                .locator('main')
                .last()
                .evaluate((main) =>
                  [...main.querySelectorAll('.glass-panel, .admin-bleed')]
                    .filter((panel) => parseFloat(getComputedStyle(panel).marginLeft) < 0)
                    .filter((panel) => {
                      const box = panel.getBoundingClientRect();
                      return box.width > 0 && (Math.abs(box.left) > 1 || Math.abs(box.right - main.clientWidth) > 1);
                    })
                    .map((panel) => panel.className),
                ),
              path + ' panels edge to edge at ' + width,
            )
            .toEqual([]);
      }
    });
  }
  expect(errors).toEqual([]);
});

test('Survey saves a correction, retries a failed save, and preserves the decision after closing', async ({
  page,
}) => {
  const path = '/admin/changes/clay-review';
  await login(page, 'admin', path);
  const field = (name: string) => page.locator(`[data-testid="review-field"][data-field="${name}"]`);
  const status = field('registrationStatus');
  const apply = page.getByRole('button', { name: 'Apply & Keep Reviewing' });
  const panel = page.getByTestId('real-proposal-survey-workbench');
  await expect(status).toBeVisible();
  expect((await page.getByTestId('review-field').first().boundingBox())!.y).toBeLessThan(800);
  await expect(panel.getByTestId('apply-button')).toHaveCount(0);
  await page.route(
    '**/survey-events',
    (route) => route.fulfill({ status: 503, json: { error: 'Offline' } }),
    { times: 1 },
  );
  await status.getByTestId('edit-proposed-value').selectOption('CLOSED');
  await status.getByTestId('use-proposed').click();
  await expect(page.getByText(/Your latest decisions could not be saved/)).toBeVisible();
  await expect(apply).toBeDisabled();
  await page.getByRole('button', { name: 'Retry save' }).click();
  await expect(apply).toBeEnabled();
  await page.reload();
  await expect(status.getByTestId('decided-chip')).toBeVisible();
  await panel.getByText('Decision history', { exact: true }).click();
  await expect(panel.getByTestId('survey-review-trail-result')).toContainText(/Closed/i);
  await expect(panel.getByTestId('survey-review-trail-result')).toContainText(/separate verification/);
  await field('description').getByTestId('use-proposed').click();
  await expect(panel).toContainText('2 of 3 decisions saved');
  const db = getTestPool();
  const session = (await db.query(`SELECT id FROM "SurveyReviewSession" WHERE "proposalId"='clay-review'`))
    .rows[0];
  const stale = await page.request.post('/api/admin/review/clay-review/approve', {
    data: { reviewSessionId: session.id, expectedEventCount: 1, keepPending: true },
  });
  expect(stale.status()).toBe(409);
  await apply.click();
  await expect(status.getByTestId('undo-decision')).toHaveCount(0);
  expect(
    (
      await db.query(
        `SELECT "evidenceType", "sourceRef" FROM "SurfaceEvidence" WHERE metadata->>'reviewKind'='reviewer-correction'
           AND metadata->>'proposalId'='clay-review'`,
      )
    ).rows,
  ).toEqual([{ evidenceType: 'human_attestation', sourceRef: 'campfit-reviewer:admin@campfit.test' }]);
  const {
    rows: [camp],
  } = await db.query(`SELECT "registrationStatus", description, "fieldSources" FROM "Camp" WHERE id='clay'`);
  expect(camp.registrationStatus).toBe('CLOSED');
  expect(camp.description).toContain('glaze');
  expect(camp.fieldSources.registrationStatus).toMatchObject({
    excerpt: null,
    sourceUrl: null,
    correctedBy: 'admin@campfit.test',
  });
  await page.reload();
  await expect(status).toContainText(/Closed/i);
  await field('registrationCloseDate').getByTestId('keep-current').click();
  await expect(panel).toContainText('3 of 3 decisions saved');
  await page.getByRole('button', { name: 'Apply & Resolve' }).click();
  await expect(page).toHaveURL(/\/admin\/changes$/);
  await page.goto(path.startsWith('/admin') ? path : '/auth/login?next=' + encodeURIComponent(path));
  await expect(page.getByText(/This proposal is closed/)).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Applied changes' })).toBeVisible();
  await expect(page.locator('dd').filter({ hasText: /closed/i })).toHaveCount(1);
  expect(
    (await db.query(`SELECT actor FROM "SurveyReviewEvent" WHERE "reviewSessionId"=$1`, [session.id]))
      .rowCount,
  ).toBeGreaterThanOrEqual(3);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('provider review applies only selected edits and logs them once', async ({ page }) => {
  await login(page, 'admin', '/admin/providers/arts');
  const url = '/api/admin/provider-proposals/arts-review/approve';
  for (const approvedFields of [[], ['notes']]) {
    expect((await page.request.post(url, { data: { approvedFields } })).status()).toBe(400);
  }
  // Open work lists camp and provider changes together. Camp changes open in the camp review.
  const campChanges = (await getTestPool().query(`SELECT p.id FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
    WHERE c."providerId"='arts' AND c."archivedAt" IS NULL AND p.status='PENDING'`)).rows;
  await expect(page.getByRole('link', { name: 'Review camp changes' })).toHaveCount(campChanges.length);
  for (const { id } of campChanges)
    await expect(page.locator(`a[href="/admin/changes/${id}?providerId=arts"]`)).toHaveText('Review camp changes');
  await page.getByRole('link', { name: 'Review provider changes', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(page.getByRole('link', {name:'View provider data'})).toHaveAttribute('target', '_blank');
  await expect(button(page, 'Apply & Next')).toHaveCount(0);
  await page.getByLabel('Apply City').uncheck();
  await button(page, 'Edit Address').click();
  await page.getByLabel('Proposed Address').fill('123 Oak Avenue');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(button(page, 'Apply & Resolve')).toBeDisabled();
  await button(page, 'Save edit').click();
  await button(page, 'Apply & Resolve').click();
  await expect(page).toHaveURL(/\/admin\/provider-changes\?providerId=arts/);
  const db = getTestPool();
  expect((await db.query(`SELECT address, city FROM "Provider" WHERE id='arts'`)).rows).toEqual([
    { address: '123 Oak Avenue', city: null },
  ]);
  expect(
    (await db.query(`SELECT "fieldName" FROM "ProviderChangeLog" WHERE "providerId"='arts'`)).rows,
  ).toEqual([{ fieldName: 'address' }]);
  expect((await page.request.post(url, { data: { approvedFields: ['city'] } })).status()).toBe(409);
  await page.goto('/admin/provider-changes/arts-review');
  await expect(page.getByText(/This proposal is closed/)).toBeVisible();
});

test('private requests reach admins during mail outages and stay out of listing corrections', async ({ page, context }) => {
  const db = getTestPool();
  const before = (await db.query('SELECT count(*) FROM "CampReport"')).rows;
  await page.goto('/privacy');
  await page.getByRole('main').getByRole('link', { name: 'Contact CampFit' }).click();
  await expect(page.getByRole('link', { name: 'Sign in to send a message' })).toHaveAttribute('href', '/auth/login?next=%2Fcontact');
  await login(page, 'parent', '/contact');
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('Private question for the site owner.');
  await page.getByRole('button', { name: 'Send private message' }).click();
  await expect(page.getByText(/Your request is in the private CampFit inbox/)).toBeVisible();
  await context.clearCookies();
  await login(page,'moderator');
  await page.goto('/admin/requests');
  await expect(page.locator('body')).not.toContainText('Private question for the site owner.');
  await context.clearCookies();
  await login(page, 'admin', '/admin/requests');
  await expect(page.getByText('Private question for the site owner.')).toBeVisible();
  // A message without a link offers nothing to read.
  await expect(page.getByRole('button', { name: /Open link intake/ })).toHaveCount(0);
  await page.getByLabel('I’ve handled this request').check();
  await page.getByRole('button',{name:'Delete message'}).click();
  await expect(page.getByText('No open requests.')).toBeVisible();
  expect((await db.query('SELECT count(*) FROM "CampReport"')).rows).toEqual(before);
});

test('site feedback goes from the footer through sign-in to the admins-only inbox', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Send feedback' }).click();
  await expect(page.getByRole('link', { name: /^Site feedback/ })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('link', { name: 'Sign in to send a message' })).toHaveAttribute('href', '/auth/login?next=%2Fcontact%3Ftopic%3Dfeedback');
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  await login(page, 'parent', '/contact?topic=feedback');
  await expect(page.getByLabel('Topic')).toHaveValue('Feedback');
  await page.getByRole('textbox', { name: 'Message' }).fill('Feedback: the week picker was easy to use.');
  await page.getByRole('button', { name: 'Send private message' }).click();
  await expect(page.getByText(/Your request is in the private CampFit inbox/)).toBeVisible();
  await context.clearCookies();
  await login(page, 'moderator');
  await page.goto('/admin/requests');
  await expect(page.locator('body')).not.toContainText('the week picker was easy to use');
  await context.clearCookies();
  await login(page, 'admin', '/admin/requests?view=provider');
  await expect(page.locator('body')).not.toContainText('the week picker was easy to use');
  await page.goto('/admin/requests');
  await expect(page.getByRole('heading', { name: /^Feedback · / })).toBeVisible();
  await expect(page.getByText('Feedback: the week picker was easy to use.')).toBeVisible();
  await page.getByLabel('I’ve handled this request').check();
  await page.getByRole('button', { name: 'Delete message' }).click();
  await expect(page.getByText('No open requests.')).toBeVisible();
});

test('a signed-in parent suggests a camp by its link and an admin hands it to the link intake', async ({ page, context }) => {
  const db = getTestPool();
  const camps = (await db.query('SELECT count(*) FROM "Camp"')).rows;
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Suggest a camp' }).click();
  await expect(page.getByRole('link', { name: 'Sign in to send a message' })).toHaveAttribute('href', '/auth/login?next=%2Fcontact%3Ftopic%3Dcamp');
  await login(page, 'parent', '/contact?topic=camp');
  await expect(page.getByLabel('Topic')).toHaveValue('Camp');
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('The theatre camp near us is not listed.');
  await page.getByRole('button', { name: 'Send private message' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'web address' })).toBeVisible();
  await message.fill('Not listed yet: https://suggested-camp.example/summer-camps');
  await page.getByRole('button', { name: 'Send private message' }).click();
  await expect(page.getByText(/Your request is in the private CampFit inbox/)).toBeVisible();
  // A suggestion lists nothing by itself.
  expect((await db.query('SELECT count(*) FROM "Camp"')).rows).toEqual(camps);
  await context.clearCookies();
  await login(page, 'admin', '/admin/requests?view=provider');
  await expect(page.getByText('Not listed yet: https://suggested-camp.example/summer-camps')).toBeVisible();
  await page.getByRole('button', { name: 'Open link intake with this link' }).click();
  // The same intake as everywhere else, with the link filled in and still editable. Nothing has been read.
  const intake = page.getByTestId('request-link-intake');
  await expect(intake.getByLabel('Camp links')).toHaveValue('https://suggested-camp.example/summer-camps');
  await expect(intake.getByText('1 link found')).toBeVisible();
  // One button opens the intake and a differently named one starts it.
  await expect(page.getByRole('button', { name: 'Open link intake with this link' })).toHaveCount(0);
  await expect(intake.getByRole('button', { name: 'Add camps from this link' })).toBeVisible();
  expect((await db.query('SELECT count(*) FROM "Camp"')).rows).toEqual(camps);
  await page.getByLabel('I’ve handled this request').check();
  await page.getByRole('button',{name:'Delete message'}).click();
  await expect(page.getByText('No open requests.')).toBeVisible();
});

test('a provider can return after login and send a correction for staff review', async ({ page, browser }) => {
  await page.setViewportSize({ width: 375, height: 650 });
  await page.goto('/bot');
  await expect(page.getByRole('heading', { name: 'About CampFitBot' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'camp directory', exact: true })).toHaveAttribute('href', '/');
  const listing = '/c/denver/camps/print';
  await page.goto(listing);
  await page.getByRole('button', { name: 'Report an issue' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report an issue' });
  await dialog.getByRole('link', { name: 'Sign in to continue' }).click();
  await page.getByRole('link', { name: 'Sign up free' }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
  await main.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(main.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill('parent@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(dialog).toContainText('Printmaking');
  await dialog.getByLabel('Issue type').selectOption('MISSING_INFO');
  const send = dialog.getByRole('button', { name: 'Send correction' });
  const text = dialog.getByLabel('What should change?');
  await text.fill(' 123456789 ');
  await expect(send).toBeDisabled();
  const detail = 'Check extended hours for June at https://arts.example/' + 'x'.repeat(80);
  await text.fill(detail);
  // The write succeeded but its response never reached the person reporting the issue.
  await page.route('**/api/camps/print/report', async route => {
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  }, { times: 1 });
  await send.click();
  await expect(dialog.getByRole('alert')).toContainText('Check your connection');
  await expect(text).toHaveValue(detail);
  await expect(dialog.getByLabel('Issue type')).toHaveValue('MISSING_INFO');
  await send.click();
  await expect(dialog.getByRole('status')).toContainText('review queue');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL('http://127.0.0.1:3198' + listing);

  const staff = await browser.newPage({ viewport: { width: 375, height: 650 } });
  try {
    await login(staff, 'moderator', '/admin/changes?tab=corrections');
    const card = staff.getByRole('article').filter({ hasText: detail });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('Missing information');
    await expect(card.getByRole('link', { name: 'Printmaking' })).toHaveAttribute('href', '/admin/camps/print');
    expect(await staff.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await card.getByRole('button', { name: 'Mark reviewed' }).click();
    const confirm = staff.getByRole('dialog');
    await expect(confirm).toContainText(detail);
    await expect(confirm).not.toContainText('Registration now closes on May 20.');
    expect(await confirm.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await confirm.getByRole('button', { name: 'Mark reviewed' }).click();
    await expect(confirm).toBeHidden();
    await expect(card).toHaveCount(0);
    await staff.reload();
    await expect(staff.getByText('Registration now closes on May 20.')).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    await staff.close();
  }
});

test('moderator handles reports, retries flags, and sees only assigned communities', async ({ page }) => {
  await login(page, 'moderator', '/admin/changes?tab=corrections');
  const correction = page.getByRole('article').filter({ hasText: 'Registration now closes on May 20.' });
  await correction.getByRole('button', { name: 'Mark reviewed' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Registration now closes on May 20.');
  await dialog.getByLabel(/Internal note/).fill('Checked the date.');
  await dialog.getByRole('button', { name: 'Mark reviewed' }).click();
  await expect(dialog).toBeHidden();
  expect(
    (await getTestPool().query(`SELECT status,"adminNotes" FROM "CampReport" WHERE id='dates'`)).rows[0],
  ).toMatchObject({ status: 'REVIEWED', adminNotes: 'Checked the date.' });
  await page.goto('/admin/camps');
  await expect(page.getByRole('link', { name: 'Printmaking', exact: true }).first()).toBeVisible();
  await expect(page.getByText('Forest School')).toHaveCount(0);
  await page.goto('/admin/users');
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto('/admin/camps/print');
  await button(page, 'Show related camps').click();
  await expect(page.getByRole('link', { name: /Watercolor Workshop/ }).first()).toBeVisible();
  const flag = page.getByLabel('Review flag', { exact: true });
  await flag.fill('Check weekend hours');
  await page.route(
    '**/entities/camp/print',
    (route) => route.fulfill({ status: 503, json: { error: 'Try later' } }),
    { times: 1 },
  );
  await button(page, 'Add flag').click();
  await expect(page.getByText('Try later')).toBeVisible();
  await expect(flag).toHaveValue('Check weekend hours');
  await button(page, 'Add flag').click();
  await expect(flag).toHaveValue('');
  const card = page.getByText('Check weekend hours', { exact: true }).locator('../..');
  await card.getByRole('button', { name: 'Fixed' }).click();
  await card.getByRole('button', { name: 'Reopen' }).click();
  await card.getByRole('button', { name: 'No change needed' }).click();
  await expect(card).toContainText('DISMISSED');
  await page.reload();
  await expect(card).toContainText('DISMISSED');
});

test('administrator can grant and revoke community moderation', async ({ page }) => {
  await login(page, 'admin', '/admin/users');
  await page.getByPlaceholder('Email, name, or community').fill('parent@');
  const db = getTestPool();
  for (const grant of [true, false]) {
    await button(page, 'Edit communities').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Denver', { exact: true }).setChecked(grant);
    await button(page, 'Save communities').click();
    await expect(dialog).toBeHidden();
    expect(
      (
        await db.query(
          `SELECT * FROM "CommunityModeratorAssignment" WHERE "userId"='parent' AND "communitySlug"='denver'`,
        )
      ).rowCount,
    ).toBe(Number(grant));
  }
});

test('staff can see crawl gaps and inspect a linked schedule without treating it as checked', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const db = getTestPool();
  const schedule = 'https://arts.example/calendar.pdf';
  await db.query(`INSERT INTO "CrawlRun" (id,"campIds",status,"totalCamps","processedCamps","completedAt","campLog")
      VALUES ('document',ARRAY['clay','paint'],'COMPLETED',2,2,now(),$1)`, [JSON.stringify([{
    campId: 'clay', campName: 'Clay Explorers', url: 'https://arts.example/clay', status: 'no_changes',
    model: 'fixture', proposals: 0, durationMs: 110, fieldsChanged: [], processedAt: new Date().toISOString(),
    scheduleDocuments: [schedule, 'https://arts.example/session-list'],
    calendarWarning: 'The latest dated camp guide linked here is for 2026. Check the provider’s 2027 dates before accepting changes.',
  }, {
    campId: 'paint', campName: 'Watercolor Workshop', url: 'https://arts.example/', status: 'error',
    model: 'fixture', proposals: 0, durationMs: 110, fieldsChanged: [], processedAt: new Date().toISOString(),
    error: 'traverse-recrawl:no-items: traverse extracted zero items from this page',
    preparedCharacters: 10561,
    scheduleDocuments: ['https://arts.example/summer-camps-for-kids'],
  }])]);
  await login(page, 'admin', '/admin/crawls?runId=document');
  const run = page.locator('#document');
  await expect(run.getByText('Check season', { exact: true })).toBeVisible();
  await run.getByRole('button', { name: /Check schedule links/ }).click();
  await expect(run.getByText(/latest dated camp guide linked here is for 2026/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(run.getByRole('link', { name: schedule })).toHaveAttribute('href', schedule);
  await expect(run.getByRole('link', { name: 'https://arts.example/session-list' })).toBeVisible();
  await expect(run).toContainText('Check these links separately');
  await run.getByRole('button', { name: /Check program links/ }).click();
  await expect(run.getByRole('link', { name: 'https://arts.example/summer-camps-for-kids' })).toBeVisible();
  await expect(run).toContainText('No programs found on the original page');
  await expect(run).toContainText('10,561 characters available for extraction');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  let ready = false;
  await page.route('**/api/admin/crawl/models', route => route.fulfill({
    json: { readiness: ready ? { ready } : { ready, message: 'Model setup is missing.' } },
  }));
  await page.getByRole('button', { name: 'Run crawl', exact: true }).click();
  const preview = page.getByRole('dialog');
  await preview.getByLabel('What should we check?').selectOption('missing');
  await expect(preview).toContainText(/Missing [^·]*upcoming dates/);
  await expect(preview.getByRole('alert')).toContainText('Model setup is missing.');
  const launch = preview.getByRole('button', { name: /^Crawl \d+ camp/ });
  await expect(launch).toBeDisabled();
  ready = true;
  await preview.getByRole('button', { name: 'Check again' }).click();
  await expect(launch).toBeEnabled();
  await expect(preview.getByRole('alert')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Cancel' }).click();
});

test('scheduled crawl settings persist and the run log opens', async ({ page }) => {
  await login(page, 'admin', '/admin/crawls');
  const settings = page.getByRole('button', { name: /Schedule and AI settings/ });
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  await settings.click();
  const priority = page.getByRole('combobox', { name: 'Priority' });
  const batch = page.getByRole('combobox', { name: 'Batch size' });
  const toggle = page.locator('button[title$="scheduled crawl"]');
  const limit=page.getByRole('combobox',{name:'Response budget'});
  const model=page.getByRole('combobox',{name:'Focused retry model'});
  await expect(limit).toHaveValue('-1');
  await limit.selectOption('0');
  await expect(page.getByText(/Automatic gives a page it has not read before 16,384 tokens/)).toBeVisible();
  await model.selectOption('glm-5.4');
  await limit.selectOption('8192');
  await expect(page.getByText(/Fixed applies/)).toBeVisible();
  await page.reload();
  await settings.click();
  await expect(model).toHaveValue('glm-5.4');
  await expect(limit).toHaveValue('8192');
  await model.selectOption('default');
  await limit.selectOption('-1');
  await expect(page.getByText(/Learn only records/)).toBeVisible();
  const wasOn = (await toggle.getAttribute('aria-pressed')) === 'true';
  const next = (await priority.inputValue()) === 'stale' ? 'never_crawled' : 'stale';
  const size = (await batch.inputValue()) === '5' ? '10' : '5';
  await priority.selectOption(next);
  await batch.selectOption(size);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(!wasOn));
  await page.reload();
  await settings.click();
  await expect(priority).toHaveValue(next);
  await expect(batch).toHaveValue(size);
  await expect(toggle).toHaveAttribute('aria-pressed', String(!wasOn));
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(wasOn));
  await page.goto('/admin/crawls#schedule');
  await expect(priority).toBeVisible();
  await page.goto('/admin/crawls?runId=failed');
  await expect(page.locator('main').last()).toContainText(/failed/i);
  await expect(page.getByRole('region', { name: 'Directory coverage' })).toBeVisible();
  await page.locator('#failed').getByRole('button', { name: 'Retry 1' }).click();
  const retry = page.getByRole('dialog');
  await expect(retry.getByRole('button', { name: 'Remove Watercolor Workshop' })).toBeVisible();
  await expect(retry).toContainText('replace pending changes');
  await retry.getByRole('button', { name: 'Cancel' }).click();
  await page.locator('summary').filter({hasText:'Listing setup'}).click();
  await page.getByRole('link', { name: /need a website fix/ }).click();
  await expect(page.getByRole('combobox').filter({ has: page.locator('option[value="WEBSITE"]') })).toHaveValue('WEBSITE');
});

test('source decisions gate discovery, can be changed, and allow candidate onboarding', async ({ page }) => {
  await login(page, 'admin', '/admin/discovery/guide');
  const record = button(page, 'Record decision');
  const run = button(page, 'Run discovery');
  await expect(run).toBeDisabled();
  await expect(record).toBeDisabled();
  await page.getByRole('radio', { name: /Decline/ }).check();
  await record.click();
  await expect(page.getByText('ToS Declined', { exact: true })).toBeVisible();
  await expect(run).toBeDisabled();
  await button(page, 'Change decision').click();
  await page.getByRole('radio', { name: /Approve/ }).check();
  await record.click();
  await expect(page.getByText('ToS Approved', { exact: true })).toBeVisible();
  await expect(run).toBeEnabled();
  await expect(record).toBeHidden();
  await page.route('**/api/admin/aggregators/guide/discover', route => route.fulfill({
    json: { discoveredPages: 2, discoveredCandidates: 1, enqueuedNew: 1, enqueuedNearDuplicate: 0,
      skippedDuplicate: 0, skippedSelf: 0, truncated: true,
      pageErrors: [{ kind: 'ambiguous', url: 'https://guide.example/camps', error: 'internal detail' }] },
  }));
  await run.click();
  await expect(page.getByText(/provider details were mixed/)).toBeVisible();
  await expect(page.getByText(/reached its page limit/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'guide.example/camps' })).toHaveAttribute('href', 'https://guide.example/camps');
  await page.getByLabel('Select Music Club').check();
  await button(page, 'Onboard selected (1)').click();
  await expect(page.getByRole('link', { name: /View & run first crawl/ })).toBeVisible();
  expect(
    (await getTestPool().query(`SELECT "communitySlug" FROM "Provider" WHERE domain='music.example'`)).rows,
  ).toEqual([{ communitySlug: 'denver' }]);
});

test('create provider and camp, link staff and accreditation, archive and restore', async ({ page }) => {
  await login(page, 'admin', '/admin/providers/new');
  await page.getByPlaceholder('Provider name').fill('Bluebird School');
  await page.getByLabel('Community', { exact: true }).selectOption('denver');
  await page.getByPlaceholder('https://...', { exact: true }).fill('invalid');
  await expect(button(page, 'Create provider')).toBeDisabled();
  await page.getByPlaceholder('https://...', { exact: true }).fill('https://bluebird.example');
  await button(page, 'Create provider').click();
  await expect(page).toHaveURL(/\/providers\/[^/]+\?created=1/);
  const loading = page.getByRole('button', { name: 'Always use a browser for this provider' });
  await expect(loading).toHaveText('Automatic');
  await loading.click();
  await expect(loading).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(loading).toHaveText('Always use a browser');
  await loading.click();
  await expect(loading).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('link', { name: /Add camp/i }).click();
  await page.getByPlaceholder('Camp name').fill('Bluebird Choir');
  await page.getByLabel(/Camp Type/).selectOption('SUMMER_DAY');
  await page.getByLabel(/Category/).selectOption('ARTS');
  await button(page, 'Create camp').click();
  await expect(page.getByRole('heading', { name: 'Bluebird Choir' })).toBeVisible();
  expect((await getTestPool().query(`SELECT city, "directoryStatus" FROM "Camp" WHERE name='Bluebird Choir'`)).rows)
    .toEqual([{ city: '', directoryStatus: 'DRAFT' }]);
  await page.getByPlaceholder('Full name', { exact: true }).fill('Robin Smith');
  await page.getByPlaceholder('Title', { exact: true }).fill('Director');
  await button(page, 'Add person').click();
  await expect(page.getByRole('link', { name: 'Robin Smith' })).toBeVisible();
  await page.getByPlaceholder('Accreditation body').fill('Example Association');
  await button(page, 'Add accreditation').click();
  await expect(page.getByText('Example Association', { exact: true })).toBeVisible();
  page.once('dialog', (d) => d.dismiss());
  await button(page, 'Archive').click();
  await expect(button(page, 'Archive')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await button(page, 'Archive').click();
  const slug = (await getTestPool().query(`SELECT slug FROM "Camp" WHERE name='Bluebird Choir'`)).rows[0]
    .slug;
  expect((await page.request.get('/api/camps/' + slug + '/calendar')).status()).toBe(404);
  const hidden = await page.request.get('/c/denver');
  expect(await hidden.text()).not.toContain('Bluebird Choir');
  await button(page, 'Restore').click();
  await expect(button(page, 'Archive')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Archive')).toBeVisible();
  await page.getByRole('link', { name: 'Robin Smith' }).click();
  await page.getByLabel('Bio', { exact: true }).fill('Music director');
  await button(page, 'Save Person').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Bio', { exact: true })).toHaveValue('Music director');
  page.once('dialog', (d) => d.accept());
  await button(page, 'Remove').click();
  await expect(button(page, 'Remove')).toBeHidden();
});

test('a parent saves a closed camp, exports the active dates, changes email alerts, and removes it', async ({
  page,
}) => {
  try {
    await login(page, 'parent', '/c/denver/camps/print');
    await expect(page.getByText('Ages 5–10', { exact: true })).toHaveCount(1);
    const schedule=page.getByRole('region',{name:'Schedule updates'});
    await expect(schedule).toContainText('2027 · 1 listed session');
    await expect(schedule.getByRole('link',{name:'View sessions'})).toHaveAttribute('href','#session-heading');
    const directory = await (await page.request.get('/llms-full.txt')).text();
    expect(directory).toContain('**Ages:** Ages 5–10\n');
    await expect(page.getByRole('link', { name: 'Visit Camp Website' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Register at/ })).toHaveCount(0);
    expect(await (await page.request.get('/c/denver')).text()).not.toContain('Private audit note');
    await button(page, 'Save').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Saved')).toBeVisible();
    for (const url of ['/api/calendar/export', '/api/camps/print/calendar']) {
      const calendar = await page.request.get(url);
      expect(calendar.status()).toBe(200);
      const text = await calendar.text();
      expect(text).toContain('DTSTART;VALUE=DATE:20270608');
      expect(text).toContain('DTEND;VALUE=DATE:20270619');
      expect(text).not.toContain('20270621');
      expect(text).toContain('/c/denver/camps/print');
    }
    await page.goto('/dashboard');
    await expect(page.getByRole('main').getByText(/Registration emails may not arrive/)).toBeVisible();
    const email = page.getByRole('checkbox', { name: 'Registration email alerts' });
    const previous = await email.isChecked();
    await page.getByRole('button',{name:'Follow schedule and registration'}).click();
    await expect(page.getByRole('link',{name:'Following updates · Manage'})).toBeVisible();
    await expect(email).toBeChecked({checked:previous});
    await page.getByRole('button',{name:'Unfollow',exact:true}).click();
    await expect(page.getByRole('button',{name:'Follow schedule and registration'})).toBeVisible();
    const patched = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/saves'),
    );
    await email.click();
    expect((await patched).status()).toBe(200);
    await page.reload();
    await expect(email).toBeChecked({ checked: !previous });
    await page.getByRole('button', { name: 'Remove from saved' }).click();
    await expect(page.getByRole('main').getByText('No saved camps yet')).toBeVisible();
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.goto('/c/denver/camps/print');
    await expect(button(page, 'Save')).toBeVisible();
  } finally {
    await getTestPool().query(`DELETE FROM "SavedCamp" WHERE "userId"='parent' AND "campId"='print'`);
  }
});

test('parents can compare saved sessions by week privately on a phone', async ({ page, context }) => {
  const db = getTestPool();
  const [first, second] = SUMMER_WEEKS;
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"registrationStatus")
    VALUES ('art-match','art-match','Etching Workshop','denver','SUMMER_DAY','ARTS','OPEN')`);
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
    ('clay-first','clay','Morning tiles',$1,$2,'9:00 AM','Noon'),
    ('clay-next','clay','Glaze lab',$3,$4,'1:00 PM','3:00 PM'),
    ('paint-first','paint','Watercolor lab',$1,$2,null,null),
    ('print-extra','art-match','Etching',$5,$6,null,null)`, [first.start, first.end, second.start, second.end, SUMMER_WEEKS[4].start, SUMMER_WEEKS[4].end]);
  await db.query(`INSERT INTO "SavedCamp" (id,"userId","campId") VALUES
    ('parent-clay','parent','clay'),('parent-paint','parent','paint')`);
  await db.query(`UPDATE "Camp" SET "registrationOpenDate"='2099-01-04',"registrationOpenTime"='10:00 AM' WHERE id='clay'`);
  try {
    await page.setViewportSize({ width: 375, height: 740 });
    await login(page, 'parent', '/dashboard');
    const weeks = page.getByRole('region', { name: /Summer .* by week/ });
    await expect(weeks.getByRole('option', { name: /2 camps/ })).toHaveCount(1);
    await expect(weeks.getByRole('link', { name: /Morning tiles.*9:00 AM/ })).toBeVisible();
    await expect(weeks.getByRole('link', { name: /Watercolor lab/ })).toBeVisible();
    const reminders = await page.getByRole('link',{name:'Registration reminders (.ics)'}).getAttribute('href');
    const response = await page.request.get(reminders!);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    const ics = await response.text();
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('DTSTART:20990104T170000Z');
    expect(ics).toContain('TRIGGER:-PT30M');
    expect(ics).not.toMatch(/Morning tiles|Watercolor lab|Glaze lab/);
    const tile = weeks.getByRole('article').filter({ hasText: 'Morning tiles' });
    const water = weeks.getByRole('article').filter({ hasText: 'Watercolor lab' });
    await tile.getByRole('button', {name:'Add to plan'}).click();
    await expect(tile.getByRole('button', {name:'Remove from plan'})).toBeEnabled();
    await water.getByRole('button', {name:'Add to plan'}).click();
    await expect(weeks.getByText(/Check possible overlaps for 2/)).toBeVisible();
    await page.reload();
    await expect(weeks.getByText(/Check possible overlaps for 2/)).toBeVisible();
    await water.getByRole('button', {name:'Remove from plan'}).click();
    await expect(weeks.getByText(/Check possible overlaps/)).toHaveCount(0);
    await weeks.getByText('Check care gaps and compare tuition').click();
    await weeks.getByRole('button',{name:'Check this week'}).click();
    await expect(weeks.getByText('Mon · Partial')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await weeks.getByRole('button',{name:'Clear',exact:true}).click();
    const exportUrl = await weeks.getByRole('link',{name:'Export planned sessions (.ics)'}).getAttribute('href');
    const exported = await page.request.get(exportUrl!);
    expect(exported.status()).toBe(200);
    const calendar = await exported.text();
    expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(calendar).toContain('Morning tiles');
    expect(calendar).not.toMatch(/Watercolor lab|Glaze lab/);
    await weeks.getByLabel('Week to compare').selectOption(SUMMER_WEEKS[4].start);
    await weeks.getByRole('button', {name:'Suggest camps like my saves'}).click();
    await expect(weeks.getByRole('link', {name:'Etching Workshop'})).toHaveAttribute('href','/c/denver/camps/art-match#session-print-extra');
    await expect(weeks.getByText(/in Denver matches your saves/).first()).toBeVisible();
    await weeks.getByRole('link',{name:/Find camps in Denver this week/}).click();
    await expect(page.getByLabel('Summer week')).toHaveValue(SUMMER_WEEKS[4].start);
    await page.goto('/dashboard');
    await weeks.getByLabel('Week to compare').selectOption(second.start);
    await expect(weeks.getByText('Watercolor lab')).toHaveCount(0);
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await weeks.getByRole('link', { name: /Glaze lab/ }).click();
    await expect(page).toHaveURL(/camps\/clay#session-clay-next$/);
    await expect(page.locator('#session-clay-next')).toContainText('Glaze lab');
    await context.clearCookies();
    await login(page, 'moderator', '/dashboard');
    await expect(page.getByRole('main').getByText('No saved camps yet')).toBeVisible();
    await expect(weeks).toHaveCount(0);
    expect((await page.request.get(exportUrl!)).status()).toBe(404);
    expect((await page.request.get(reminders!)).status()).toBe(404);
  } finally {
    await db.query(`UPDATE "Camp" SET "registrationOpenDate"=NULL,"registrationOpenTime"=NULL WHERE id='clay';
      DELETE FROM "SavedCamp" WHERE id IN ('parent-clay','parent-paint');
      DELETE FROM "CampSchedule" WHERE id IN ('clay-first','clay-next','paint-first', 'print-extra'); DELETE FROM "Camp" WHERE id='art-match'`);
  }
});

test('parents can close the account menu and return to its button with Escape', async ({ page }) => {
  await login(page, 'parent', '/dashboard');
  const account = button(page, 'Account menu');
  await account.click();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Sign Out')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(account).toBeFocused();
  await expect(account).toHaveAttribute('aria-expanded', 'false');
});

test('admin navigation opens the active section and works across phone and desktop', async ({ page }) => {
  await login(page, 'admin', '/admin/flags');
  const navigation = page.getByRole('navigation', { name: 'Admin navigation' });
  await expect(navigation.getByRole('link', { name: 'Staff flags' })).toHaveAttribute('aria-current', 'page');
  await navigation.getByRole('link', { name: 'Source checks' }).click();
  await expect(page).toHaveURL(/\/admin\/source-checks$/);
  await page.setViewportSize({ width: 320, height: 568 });
  await button(page, 'Open admin menu').click();
  await expect(navigation.getByRole('link', { name: 'Source checks' })).toHaveAttribute('aria-current', 'page');
  await page.setViewportSize({ width: 1100, height: 700 });
  await expect(page.getByRole('dialog', { name: 'Admin menu' })).toHaveCount(0);
  await expect(navigation).toHaveCount(1);
  await expect(navigation.getByRole('link', { name: 'Source checks' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Related queues' }).getByRole('link', { name: 'Crawler diagnostics' }).click();
  await expect(navigation.getByRole('link', { name: 'Crawler diagnostics' })).toHaveAttribute('aria-current','page');
  await expect(navigation.getByRole('link', { name: 'Source checks' })).not.toBeVisible();
  // Each destination under the crawl monitor is current only on its own page.
  for (const [path, name] of [
    ['/admin/crawls/refresh', 'Refresh queue'],
    ['/admin/crawls/usage', 'AI usage'],
    ['/admin/crawls', 'Crawl monitor'],
    ['/admin/insights', 'Insights'],
    ['/admin/provider-changes', 'Changes'],
    ['/admin/drafts?tab=history', 'Drafts and leads'],
    ['/admin', 'Work'],
  ]) {
    await page.goto(path);
    await expect(navigation.locator('a[aria-current="page"]')).toHaveCount(1);
    await expect(navigation.getByRole('link', { name: new RegExp('^' + name) })).toHaveAttribute('aria-current', 'page');
  }
});

test('phone navigation respects moderator scope and reject needs confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await login(page, 'moderator');
  await button(page, 'Open admin menu').click();
  const drawer = page.getByRole('dialog', { name: 'Admin menu' });
  await expect(drawer).toBeVisible();
  await expect(drawer).not.toContainText('Private requests');
  await expect(drawer).not.toContainText('User accounts');
  await drawer.getByText('Directory', { exact: true }).click();
  await expect(drawer.getByRole('link', { name: 'Camps', exact: true })).toBeVisible();
  await expect(drawer).not.toContainText('Camp staff');
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();
  await expect(button(page, 'Open admin menu')).toBeFocused();
  await button(page, 'Open admin menu').click();
  await drawer.getByRole('link', { name: /^Changes/ }).click();
  // The dashboard work queue can show the same heading and proposal, but
  // its link returns to a single camp instead of the paginated review queue.
  await expect(page).toHaveURL(/\/admin\/changes\/?$/);
  await expect(page.getByRole('heading', { name: 'Camp changes' })).toBeVisible();
  await expect(page.getByText('Forest School')).toHaveCount(0);
  await page.locator('a[href="/admin/changes/paint-review?page=1"]:visible').first().click();
  await expect(page.getByTestId('review-field')).toBeVisible();
  page.once('dialog', (d) => d.dismiss());
  await button(page, 'Reject All').click();
  await expect(button(page, 'Reject All')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await button(page, 'Reject All').click();
  await expect(page).toHaveURL(/\/admin\/changes\?page=1$/);
  expect(
    (await getTestPool().query(`SELECT status FROM "CampChangeProposal" WHERE id='paint-review'`)).rows[0]
      .status,
  ).toBe('REJECTED');
});

test('stale reviewer reloads without overwriting another decision or its author', async ({
  page,
  browser,
}) => {
  const second = await browser.newPage({ baseURL: 'http://127.0.0.1:3198' });
  try {
    const path = '/admin/changes/shared-review';
    await login(page, 'admin', path);
    await login(second, 'moderator', path);
    // Ensure the moderator actually opened the original version before the first write.
    await expect(second.getByText('0 of 2 decisions saved')).toBeVisible();
    await expect(button(second, 'Reject All')).toBeEnabled();
    await page.locator('[data-field="city"]').getByTestId('keep-current').click();
    await expect(page.getByText('1 of 2 decisions saved')).toBeVisible();
    await page.reload();
    await expect(page.getByText('1 of 2 decisions saved')).toBeVisible();
    await expect(page.locator('[data-field="city"]')).toHaveAttribute('data-state', 'kept');
    const description = second.locator('[data-field="description"]');
    second.once('dialog', (d) => d.accept());
    const reject = second.waitForResponse(r => r.url().endsWith('/shared-review/reject'));
    await button(second, 'Reject All').click();
    const rejection = await reject;
    expect(rejection.request().postDataJSON().expectedEventCount).toBe(0);
    expect(rejection.status()).toBe(409);
    await expect(second.getByText(/The review changed/)).toBeVisible();
    await description.getByTestId('use-proposed').click();
    await expect(second.getByText(/Saved decisions changed/)).toBeVisible();
    await expect(button(second, 'Apply & Resolve')).toBeDisabled();
    await button(second, 'Reload saved decisions').click();
    await expect(second.getByText('1 of 2 decisions saved')).toBeVisible();
    await description.getByTestId('use-proposed').click();
    await expect(second.getByText('2 of 2 decisions saved')).toBeVisible();
    await second.reload();
    await expect(second.getByText('2 of 2 decisions saved')).toBeVisible();
    await expect(description).toHaveAttribute('data-state', 'accepted');
    const { rows } = await getTestPool().query(
      `SELECT actor FROM "SurveyReviewEvent" WHERE "proposalId"='shared-review' ORDER BY sequence`,
    );
    expect(rows.map((row) => row.actor)).toEqual(['admin@campfit.test', 'moderator@campfit.test']);
  } finally {
    await second.close();
  }
});

test('camp editor, attestation and record tools respect current values and confirmation', async ({
  page,
}) => {
  await login(page, 'admin', '/admin/camps?view=verification&q=Print');
  const record = page.getByRole('article').filter({ has: page.locator('a[href="/admin/camps/print"]') });
  await record.getByRole('link', { name: 'Check requirements' }).click();
  await expect(page).toHaveURL(/camps\/print#verification$/);
  await expect(page.getByText('Retired session')).toHaveCount(0);
  await expect(page.getByText('Summer workshop', { exact: true })).toBeVisible();
  page.once('dialog', async d => {
    expect(d.message()).toContain('Sessions and empty lists need separate checks');
    await d.dismiss();
  });
  await button(page, 'Confirm camp details').click();
  await page.getByTestId('session-dates-week-open').click();
  const dates = page.getByTestId('session-dates-week');
  await dates.getByRole('textbox').fill('Checked the provider calendar for the summer workshop in 2027.');
  await dates.getByRole('button', { name: 'Confirm these dates' }).click();
  await expect(dates).toHaveCount(0);
  await expect(page.getByTestId('session-dates-week-open')).toHaveCount(0);
  await expect(page.getByTestId('session-time-entry-week')).toBeVisible();
  await button(page, 'Edit City').click();
  await button(page, 'Save City').locator('..').locator('input').fill('Lakewood');
  await button(page, 'Save City').click();
  await expect(button(page, 'Edit City')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Lakewood', { exact: true }).first()).toBeVisible();
  page.once('dialog', (d) => d.accept('Confirmed with the director.'));
  await button(page, 'Attest City').click();
  await expect(button(page, 'Attest City')).toBeHidden();
  await button(page, 'Show related camps').click();
  await expect(page.getByRole('link', { name: /Watercolor Workshop/ }).first()).toBeVisible();
  page.once('dialog', async dialog => {
    expect(dialog.message()).toContain('Archive this camp?');
    await dialog.dismiss();
  });
  await button(page, 'Archive').click();
  await expect(button(page, 'Archive')).toBeVisible();
  await page.getByLabel('Review flag', { exact: true }).fill('archive dates need review');
  await button(page, 'Add flag').click();
  await expect(page.getByText('archive dates need review', { exact: true })).toBeVisible();
});

test('staff can enter Pre-K and kindergarten without guessing an age', async ({ page }) => {
  await login(page, 'moderator', '/admin/camps/paint');
  await page.getByRole('link', { name: 'Edit age groups' }).click();
  const editor = page.locator('#eligibility');
  await editor.getByRole('button', { name: 'Edit', exact: true }).click();
  await button(page, 'Add row').click();
  await page.getByLabel('Group 1 label').fill('Entering Pre-K or K');
  await page.getByLabel('Group 1 minimum grade').selectOption({ label: 'Pre-K' });
  await page.getByLabel('Group 1 maximum grade').selectOption({ label: 'K' });
  await button(page, 'Save age groups').click();
  await expect(editor.getByText('Gr Pre-K–K')).toBeVisible();
  await page.reload();
  await expect(editor.getByText('Gr Pre-K–K')).toBeVisible();
  expect((await getTestPool().query(`SELECT "minGrade","maxGrade","minAge","maxAge" FROM "CampAgeGroup" WHERE "campId"='paint'`)).rows)
    .toEqual([{ minGrade: -1, maxGrade: 0, minAge: null, maxAge: null }]);
});

test('staff give a camp a second source page, cannot repeat its main page, and remove the page again', async ({ page }) => {
  await login(page, 'moderator', '/admin/camps/paint');
  const pages = async () => (await getTestPool().query(`SELECT "morePages" FROM "Camp" WHERE id='paint'`)).rows[0].morePages;
  const dates = 'https://arts.example/paint/dates-and-rates/';
  await button(page, 'Add a page').click();
  const input = page.getByLabel('Another page for this camp');
  await input.fill('https://www.arts.example/paint/');
  await button(page, 'Add').click();
  await expect(page.getByRole('alert').filter({ hasText: 'none of them its main page' })).toBeVisible();
  expect(await pages()).toEqual([]);
  await input.fill(dates + '#rates');
  await input.press('Enter');
  const link = page.getByRole('link', { name: dates + ' ↗' });
  await expect(link).toHaveAttribute('href', dates);
  await page.reload();
  await expect(link).toBeVisible();
  expect(await pages()).toEqual([dates]);
  // Adding a page makes the listing due for a read of both.
  expect((await getTestPool().query(`SELECT "fieldName","changedBy" FROM "CampChangeLog" WHERE "campId"='paint' AND "fieldName"='morePages'`)).rowCount).toBe(1);
  await page.getByRole('button', { name: 'Remove page ' + dates }).click();
  await expect(link).toHaveCount(0);
  expect(await pages()).toEqual([]);
});

test('a moderator filters a long session list without losing an unfinished source note', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate")
    SELECT 'filter-' || i, 'paint', 'Studio ' || i, date '2027-07-01' + i, date '2027-07-01' + i FROM generate_series(1, 8) i`);
  try {
    await login(page, 'moderator', '/admin/camps/paint');
    const input = page.getByRole('searchbox', { name: 'Find a session' });
    await page.getByTestId('session-dates-filter-2-open').click();
    const note = page.getByTestId('session-dates-filter-2').getByRole('textbox');
    await note.fill('Checked the studio calendar');
    await input.fill('Jul 5');
    await expect(page.getByText('1 of 8 sessions')).toBeVisible();
    await expect(note).toBeHidden();
    await page.getByLabel('Session requirement').selectOption('dates');
    await expect(page.getByTestId('missing-session-filter-4')).toBeVisible();
    await button(page, 'Clear filters').click();
    await expect(note).toHaveValue('Checked the studio calendar');
  } finally {
    await db.query(`DELETE FROM "CampSchedule" WHERE "campId"='paint' AND id LIKE 'filter-%'`);
  }
});

test('Verification history records legacy attestation changes and confirms reactivation', async ({ page }) => {
  await login(page, 'admin', '/admin/flags');
  await page.getByRole('link', { name: 'Verification history' }).click();
  await expect(page.getByRole('link', { name: 'Maple Arts' })).toHaveAttribute('href', '/admin/providers/arts');
  await expect(page.getByRole('heading', { name: 'Legacy attestations' })).toBeVisible();
  await page.route('**/attestations/legacy', (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await button(page, 'Mark stale').click();
  await expect(page.getByText('Could not save changes. Try again.')).toBeVisible();
  await button(page, 'Mark stale').click();
  await expect(page.getByText('STALE · admin')).toBeVisible();
  await button(page, 'Rechecked').click();
  await expect(page.getByText('ACTIVE · admin')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await button(page, 'Invalidate').click();
  await expect(page.getByText('Invalidated from trust ops')).toBeVisible();
  await page.reload();
  await expect(page.getByText('INVALIDATED · admin')).toBeVisible();
  await expect(button(page, 'Mark stale')).toHaveCount(0);
  page.once('dialog', (d) => d.dismiss());
  await button(page, 'Reactivate').click();
  await expect(page.getByText('INVALIDATED · admin')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await button(page, 'Reactivate').click();
  await expect(page.getByText('ACTIVE · admin')).toBeVisible();
  await expect(page.getByText('Invalidated from trust ops')).toHaveCount(0);
});

test('city and camp searches keep text entered before JavaScript arrives', async ({ page }) => {
  for (const [path, label, value] of [
    ['/', 'Search your city', ' Boul '],
    ['/c/denver', 'Search camps', 'impossible-match'],
    ['/c/colorado', 'Search camps', 'impossible-match'],
    ['/c/denver/calendar', 'Find a camp on the calendar', 'impossible-match'],
  ]) {
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const assets = '**/_next/static/**';
    await page.route(assets, async route => {
      if (route.request().resourceType() === 'script') await gate;
      await route.continue();
    });
    const search = page.getByLabel(label, { exact: true });
    try {
      await page.goto(path, { waitUntil: 'commit' });
      await search.fill(value);
      if (path === '/') await expect(page.locator('a.city-picker-card').filter({ hasText: 'Denver' })).toHaveAttribute('href', '/c/denver');
      else await expect(page.getByTitle('Toggle filters')).toBeDisabled();
    } finally {
      resume();
      await page.waitForLoadState('load');
      await page.unroute(assets);
    }
    if (path === '/') {
      await expect(page.locator('a.city-picker-card').filter({ hasText: 'Boulder' })).toHaveAttribute('href', '/c/boulder');
      await expect(page.locator('a.city-picker-card').filter({ hasText: 'Denver' })).toHaveCount(0);
    } else {
      await expect(page.getByText(path.endsWith('/calendar') ? 'No camps match your filters' : 'No camps found')).toBeVisible();
      await expect(page.getByTitle('Toggle filters')).toBeEnabled();
    }
    await expect(search).toHaveValue(value);
  }
});

test('families can search, compare and remove camps without crossing communities', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('a.city-picker-card').filter({ hasText: 'Boulder' }).click();
  await expect(page.getByRole('heading', { name: 'Boulder camps', exact: true })).toBeVisible();
  await expect(page.locator('footer').getByText('Weekly Calendar')).toHaveAttribute(
    'href',
    '/c/boulder/calendar',
  );
  await button(page, 'Compare').click();
  await button(page, 'Compare selected camps').click();
  await expect(page).toHaveURL(/\/c\/boulder\/compare\?camps=trees$/);
  await expect(page.getByRole('table')).toContainText('Forest School');
  await page.goto('/c/denver');
  await expect(button(page, 'Compare selected camps')).toHaveCount(0);
  const search = page.getByLabel('Search camps', { exact: true });
  await search.fill('impossible-match');
  await expect(page.getByText('No camps found')).toBeVisible();
  await button(page, 'Clear all filters').click();
  await expect(search).toHaveValue('');
  await search.fill('Summer workshop');
  await expect(page.locator('.camp-card')).toHaveCount(1);
  await expect(page.locator('.camp-card')).toContainText('Printmaking');
  await search.fill('Retired session');
  await expect(page.getByText('No camps found')).toBeVisible();
  for (const name of ['Printmaking', 'Watercolor Workshop']) {
    await search.fill(name);
    await button(page, 'Compare').click();
  }
  await page.reload();
  await button(page, 'Compare selected camps').click();
  await expect(page.getByRole('table')).toContainText('Watercolor Workshop');
  await expect(page.getByRole('table').getByText('Ages 5–10', { exact: true })).toHaveCount(1);
  // One closed listing and one undated placeholder. Neither offers registration.
  await expect(page.getByRole('link', { name: 'Visit camp website' })).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Register', exact: true })).toHaveCount(0);
  await button(page, 'Remove Printmaking from comparison').click();
  await expect(page.getByRole('table')).not.toContainText('Printmaking');
  await page.getByText('Back to camps').click();
  await expect(page.getByText('1 camp selected')).toBeVisible();
  await page.getByTitle('Clear selection').click();
  await expect(button(page, 'Compare selected camps')).toHaveCount(0);
  await page.goto('/c/denver/compare?camps=trees');
  await expect(page.getByText('No camps to compare')).toBeVisible();
});

test('public and account routes load on mobile with working metadata and assets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [
    '/',
    '/c/denver',
    '/c/denver/camps/print',
    '/c/denver/calendar',
    '/c/denver/compare',
    '/privacy',
    '/auth/login',
    '/auth/signup',
    '/auth/forgot-password',
    '/auth/update-password',
  ]) {
    await test.step(path, async () => {
      expect((await page.goto(path))?.status()).toBe(200);
      await expect(page.getByText('Could not load this page')).toHaveCount(0);
      for (const width of [320, 640, 768, 1024, 390]) {
        await page.setViewportSize({ width, height: 844 });
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
          path + ' at ' + width).toBeLessThanOrEqual(1);
      }
      expect.soft(await page.title()).not.toContain('CampFit | CampFit');
      if (path.startsWith('/auth/') || path.endsWith('/compare')) {
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      }
      if (path === '/c/denver') {
        const listing = JSON.parse((await page.locator('main script[type="application/ld+json"]').textContent())!);
        expect(listing['@type']).toBe('ItemList');
        expect(listing.itemListElement).toContainEqual(expect.objectContaining({ url: 'https://camp.fit/c/denver/camps/print' }));
        expect(listing.numberOfItems).toBe(listing.itemListElement.length);
        const coverage = page.locator('summary').filter({hasText: 'How we check dates'});
        await expect(coverage).toContainText(/\d+ with 2027 dates · \d+ pending/);
        await coverage.click();
        await expect(page.getByText(/sessions? in 2027 across/)).toBeVisible();
        await page.getByTitle('Toggle filters').click();
        const dated = page.getByRole('combobox', { name: 'Session dates' });
        await dated.selectOption('summer');
        await expect(page.getByTitle('Toggle filters')).toHaveText('Filters (1)');
        await expect(page.getByText('(1 active)')).toBeVisible();
        await dated.selectOption('year');
        await expect(dated).toHaveValue('year');
        await expect(page.getByRole('heading', { name: 'Printmaking', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Clay Explorers', exact: true })).toHaveCount(0);
        await dated.selectOption('');
      }
      if (['/c/denver', '/c/denver/calendar', '/c/denver/camps/print'].includes(path)) {
        await expect(page).toHaveTitle(/2027/);
      }
      if (path.startsWith('/c/') || path === '/privacy')
        await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://camp.fit' + path);
      if (path.startsWith('/c/') || path === '/privacy')
        await expect
          .soft(page.locator('link[rel="canonical"]'))
          .toHaveAttribute('href', 'https://camp.fit' + path);
      expect
        .soft(
          await page
            .locator('img')
            .evaluateAll(
              (images) => images.filter((img) => img instanceof HTMLImageElement && !img.naturalWidth).length,
            ),
        )
        .toBe(0);
    });
  }
  const xml = await (await page.request.get('/sitemap.xml')).text();
  expect(xml).toContain('https://camp.fit/c/denver/camps/print');
  expect(xml).not.toMatch(/lastmod|\/compare|dashboard|\/admin|\/auth/);
  const guide = await (await page.request.get('/llms.txt')).text();
  expect(guide).toContain('https://camp.fit/c/boulder/calendar');
  for (const path of [
    '/robots.txt',
    '/sitemap.xml',
    '/llms.txt',
    '/llms-full.txt',
    '/ads.txt',
    '/manifest.json',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
  ]) {
    expect.soft((await page.request.get(path)).status(), path).toBe(200);
  }
});

test('accept matching fields in bulk and open an earlier season directly for individual review', async ({
  page,
}) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "CrawlRun" (id, status) VALUES ('batch-now','COMPLETED'),('batch-before','COMPLETED');
    INSERT INTO "Camp" (id,slug,name,"providerId","communitySlug","campType",category,city,description)
    VALUES ('hike','hike','Trail Days','arts','denver','SUMMER_DAY','OTHER','Denver','Trail maps'),
           ('bike','bike','Bike Days','arts','denver','SUMMER_DAY','OTHER','Denver','Bike rides');
    INSERT INTO "CampChangeProposal" (id,"campId","crawlRunId","sourceUrl","proposedChanges","overallConfidence","extractionModel",status)
    SELECT c.id || '-' || r.id, c.id, r.id, 'https://arts.example/' || c.id,
      '{"city":{"old":"Denver","new":"Golden","confidence":0.9,"sourceUrl":"https://arts.example/"}}'::jsonb ||
      CASE WHEN c.id='hike' THEN '{"description":{"old":"Trail maps","new":"Map reading","confidence":0.9,"sourceUrl":"https://arts.example/"},"registrationStatus":{"old":"UNKNOWN","new":"OPEN","excerpt":"Registration for 2024 camps is open now."}}'::jsonb ELSE '{}'::jsonb END,
      0.9, 'fixture', (CASE WHEN r.id='batch-now' THEN 'PENDING' ELSE 'APPROVED' END)::"ProposalStatus"
    FROM "Camp" c CROSS JOIN "CrawlRun" r WHERE c.id IN ('hike','bike') AND r.id IN ('batch-now','batch-before');
  `);
  await login(page, 'admin', '/admin/changes');
  await expect(page.getByLabel('Accept registrationStatus for Trail Days')).toHaveCount(0);
  const previousSeason = page.locator('a[href*="hike-batch-now"][href$="#check-registrationStatus"]');
  await expect(previousSeason).toHaveText('Registration Status');
  await page.getByLabel('Accept city for Trail Days').check();
  await page.getByLabel('Accept city for Bike Days').check();
  await button(page, 'Batch accept (2 selected)').click();
  await expect(page.getByText('Applied 2 of 2 selected changes.')).toBeVisible();
  await expect(page.getByLabel('Accept city for Trail Days')).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Accept description for Trail Days')).not.toBeChecked();
  await expect(page.getByLabel('Accept city for Trail Days')).toHaveCount(0);
  expect((await db.query(`SELECT city FROM "Camp" WHERE id IN ('hike','bike')`)).rows).toEqual([
    { city: 'Golden' },
    { city: 'Golden' },
  ]);
  await previousSeason.click();
  const status = page.locator('[data-field="registrationStatus"]');
  await expect(status).toContainText('The quote mentions the 2024 camp season');
  await expect(button(page, 'Apply & Resolve')).toBeDisabled();
  await expect(page.locator('[data-field="city"]').getByTestId('field-chip')).toHaveText('Applied');
  await expect(page.locator('[data-field="city"]').getByTestId('use-proposed')).toHaveCount(0);
  const session = await db.query(`SELECT id FROM "SurveyReviewSession" WHERE "proposalId"='hike-batch-now'`);
  const premature = await page.request.post('/api/admin/review/hike-batch-now/approve', {
    data: { reviewSessionId: session.rows[0].id, expectedEventCount: 0 },
  });
  expect(premature.status()).toBe(400);
  await status.getByTestId('keep-current').click();
  await page.locator('[data-field="description"]').getByTestId('use-proposed').click();
  await button(page, 'Apply & Resolve').click();
  await expect(page).toHaveURL(/\/admin\/changes$/);
  expect((await db.query(`SELECT description FROM "Camp" WHERE id='hike'`)).rows[0].description).toBe(
    'Map reading',
  );
  expect(
    (await db.query(`SELECT "fieldName" FROM "CampChangeLog" WHERE "campId"='hike' ORDER BY "fieldName"`))
      .rows,
  ).toEqual([{ fieldName: 'city' }, { fieldName: 'description' }]);
});

test('mobile camp tools stay together while scrolling and leave the last row clear', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await login(page, 'moderator', '/admin/camps');
  await page.addStyleTag({ content: ':root { --safe-bottom: 24px; --safe-right: 8px; }' });
  const create = page.getByRole('link', { name: 'New Camp', exact: true });
  const views = page.getByRole('navigation', { name: 'Camp records' });
  const last = page.getByRole('list', { name: 'Camp records' }).getByRole('listitem').last();
  await expect(views.getByRole('link', { name: 'Active' })).toHaveAttribute('aria-current', 'page');
  await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  const search = page.getByPlaceholder('Camp or URL');
  await expect(create).toBeInViewport({ ratio: 1 });
  await expect(last).toBeInViewport({ ratio: 1 });
  // The corner Ask CampFit launcher keeps to the safe area and off the last row's controls.
  const bubble = (await askLauncher(page).boundingBox())!;
  expect(bubble.x + bubble.width).toBeLessThanOrEqual(320 - 8);
  expect(bubble.y + bubble.height).toBeLessThanOrEqual(568 - 24);
  for (const target of await last.locator('a:visible, button:visible').all()) {
    const box = (await target.boundingBox())!;
    const overlaps = box.x < bubble.x + bubble.width && bubble.x < box.x + box.width &&
      box.y < bubble.y + bubble.height && bubble.y < box.y + box.height;
    expect(overlaps, 'Ask CampFit covers ' + (await target.textContent())).toBe(false);
  }
  const add = await create.boundingBox();
  expect(add!.y).toBeGreaterThanOrEqual(56);
  expect(add!.y).toBe((await filters.boundingBox())!.y);
  expect(add!.y).toBe((await search.boundingBox())!.y);
  expect(add!.x + add!.width).toBeLessThanOrEqual(320 - 8);
  expect(add!.height).toBeGreaterThanOrEqual(44);
  expect(add!.y + add!.height).toBeLessThan((await last.boundingBox())!.y);
  await filters.click();
  await expect(page.getByLabel('Focus', { exact: true })).toBeInViewport();
  await filters.click();
  await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await page.getByPlaceholder('Camp or URL').fill('Clay Explorers');
  await views.getByRole('link', { name: 'Archived' }).click();
  await expect(page).toHaveURL(/camps\?archived=1$/);
  await expect(page.getByPlaceholder('Camp or URL')).toHaveValue('');
  await page.goBack();
  await expect(page.getByPlaceholder('Camp or URL')).toHaveValue('Clay Explorers');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(create).toHaveText('New camp');
  await expect(create).toHaveCSS('position', 'static');
  await create.click();
  await expect(page).toHaveURL(/admin\/camps\/new$/);
});

test('provider controls fit narrow phones and switch between active and archived records', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, 'admin', '/admin/providers');
  const main = page.getByRole('main');
  const create = main.getByRole('link', { name: /New Provider/ });
  const views = main.getByRole('navigation', { name: 'Provider records' });
  const archive = views.getByRole('link', { name: 'Archived' });
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.soft(create).toBeInViewport({ ratio: 1 });
    await expect.soft(archive).toBeInViewport({ ratio: 1 });
    expect
      .soft(await main.evaluate((el) => el.scrollWidth - el.clientWidth), 'providers at ' + width)
      .toBe(0);
    const table = main.getByRole('table');
    expect
      .soft(
        await table.evaluate((el) => el.clientWidth - el.parentElement!.clientWidth),
        'provider table at ' + width,
      )
      .toBeLessThanOrEqual(0);
  }
  await main.getByRole('button', { name: 'Filters', exact: true }).click();
  await main.getByLabel('Community', { exact: true }).selectOption('boulder');
  await expect(main.getByRole('link', { name: 'Boulder Nature', exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Maple Arts', exact: true })).toHaveCount(0);
  await main.getByLabel('Pending', { exact: true }).selectOption('NO_PENDING');
  await expect(main.getByText('No providers match the current filters')).toBeVisible();
  await main.getByLabel('Pending', { exact: true }).selectOption('PENDING');
  await main.getByLabel('Crawl Status', { exact: true }).selectOption('NEVER');
  await main.getByRole('link', { name: 'Review 1 pending camp proposal for Boulder Nature' }).click();
  await expect(page).toHaveURL(/\/admin\/changes\?providerId=boulder$/);
  await expect(main.getByText('Forest School', { exact: true })).toBeVisible();
  await expect(main.getByText('Printmaking', { exact: true })).toHaveCount(0);
  await page.goto('/admin/providers');
  await main.getByLabel('Search', { exact: true }).fill('arts.example');
  await expect(main.getByRole('link', { name: 'Maple Arts', exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Boulder Nature', exact: true })).toHaveCount(0);
  await main.getByLabel('Search', { exact: true }).clear();
  await archive.click();
  await expect(page).toHaveURL(/\/admin\/providers\?archived=1$/);
  await expect(main.getByRole('link', { name: 'Maple Arts', exact: true })).toHaveCount(0);
  await expect(archive).toHaveAttribute('aria-current', 'page');
  await views.getByRole('link', { name: 'Active' }).click();
  await expect(main.getByRole('link', { name: 'Maple Arts', exact: true })).toBeVisible();
  await create.click();
  await expect(page).toHaveURL(/\/admin\/providers\/new$/);
});

test('a moderator follows a run to the correct changes and keeps the review filter', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "CrawlRun" (id,"campIds",status,"totalCamps","processedCamps","newProposals","completedAt")
      VALUES ('link-review',ARRAY['clay','paint'],'COMPLETED',2,2,2,now());
    INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","crawlRunId","proposedChanges","overallConfidence","rawExtraction") VALUES
      ('check-fee','clay','https://arts.example/clay','link-review','{"registrationStatus":{"old":"OPEN","new":"WAITLIST","mode":"update"}}',0.7,'{}'),
      ('check-city','paint','https://arts.example/paint','link-review','{"city":{"old":"Denver","new":"Aurora","mode":"update"}}',0.5,'{"incomplete":{"reason":"provider-failure"}}');
  `);
  await db.query(`UPDATE "CampChangeProposal"
    SET status='PENDING', "proposedChanges" = '{"schedules":{"old":[],"new":[{"startDate":"2099-06-01"}],"mode":"update"}}'
    WHERE id='shared-review'`);
  await login(page, 'moderator', '/admin/crawls?runId=link-review');
  await page.getByRole('link', { name: 'Review upcoming sessions for 1 camp' }).click();
  await expect(page).toHaveURL(/\/admin\/changes\?focus=upcoming$/);
  await expect(page.locator('main').last().getByText('Printmaking', { exact: true })).toBeVisible();
  await expect(page.locator('main').last().getByText('Watercolor Workshop')).toHaveCount(0);
  await page.goBack();
  await page.locator('#link-review').getByRole('link', { name: /Review this run/ }).click();
  const main = page.locator('main').last();
  await expect(main.locator('strong').filter({ hasText: 'Partial read' })).toBeVisible();
  await main.locator('summary').filter({hasText:'Filter proposals'}).click();
  await main.getByRole('link', { name: 'Dates, fees or registration' }).click();
  await expect(main.getByText('Watercolor Workshop')).toHaveCount(0);
  await main.getByRole('link', { name: /Clay Explorers/ }).click();
  await expect(main.getByText(/No snapshot was saved/)).toBeVisible();
  await expect(page).toHaveURL(/check-fee\?.*runId=link-review.*focus=details/);
  await main.getByRole('link', { name: /Back to queue|Back to review/i }).first().click();
  await main.locator('summary').filter({hasText:'Filter proposals'}).click();
  await expect(main.getByRole('link', { name: 'Dates, fees or registration' })).toHaveAttribute('aria-current', 'page');
  await main.getByRole('link', { name: 'Partial reads' }).click();
  await expect(main.getByText('Watercolor Workshop')).toBeVisible();
  await expect(main.getByText('Clay Explorers')).toHaveCount(0);
});

test('a moderator can locate an unnamed listing hidden from the directory', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category)
    VALUES ('unnamed','unnamed','Untitled item 12','denver','SUMMER_DAY','ARTS')`);
  try {
    await login(page, 'moderator', '/admin/crawls');
    const main = page.locator('main').last();
    await page.locator('summary').filter({hasText:'Listing setup'}).click();
    await main.getByRole('link', { name: '1 hidden until named' }).click();
    await expect(main.getByText(/Showing 1 of/)).toBeVisible();
    await main.getByRole('link', { name: 'Untitled item 12 · Hidden until named', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/camps\/unnamed$/);
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='unnamed'`);
  }
});

test('a large review queue pages through one run and keeps its filter on return', async ({ page }) => {
  await getTestPool().query(`
    INSERT INTO "CrawlRun" (id,status,"completedAt") VALUES ('large','COMPLETED',now());
    INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category)
      SELECT 'sample-'||n, 'sample-'||n, 'Program '||n, 'denver','SUMMER_DAY','ARTS' FROM generate_series(1, 26) n;
    INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","crawlRunId","overallConfidence","proposedChanges")
      SELECT 'review-'||n, 'sample-'||n, 'https://example.org/camp', 'large', n/100.0,
        '{"city":{"old":"Denver","new":"Aurora","mode":"update"}}' FROM generate_series(1, 26) n;
  `);
  await login(page, 'moderator', '/admin/changes?runId=large&focus=recent');
  const main = page.locator('main').last();
  await expect(main.getByText('Page 1 of 2')).toBeVisible();
  await expect(main.getByText('Program 26')).toHaveCount(0);
  await main.getByRole('link', { name: 'Next', exact: true }).click();
  await main.getByRole('link', { name: /Program 26/ }).click();
  await expect(main.getByRole('navigation', {name:'Review navigation'})).toContainText(/\d+ of 26/);
  await main.getByRole('link', { name: /Back to queue|Back to review/i }).first().click();
  await expect(main.getByText('Page 2 of 2')).toBeVisible();
  await main.locator('summary').filter({hasText:'Filter proposals'}).click();
  await expect(main.getByRole('link', { name: 'Past 24 hours' })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/runId=large/);
});

test('moderators can retry a failed extraction and see when the review queue changed', async ({ page }) => {
  const db = getTestPool();
  await db.query(`UPDATE "CampChangeProposal" SET status='REJECTED' WHERE "campId" IN ('print','clay','paint') AND status='PENDING'`);
  await db.query(`UPDATE "CrawlRun" SET "errorLog" = $1 WHERE id = 'failed'`, [JSON.stringify([
    { campId: 'print', url: 'https://arts.example/print', error: 'no usable answer' },
    { campId: 'clay', url: 'https://arts.example/clay', error: 'traverse-recrawl:program-mismatch: afterschool enrollment' },
    { campId: 'paint', url: 'https://arts.example/paint', error: 'lookout-baseline:traverse-recrawl:ambiguous-multi-item: missing row number' },
  ])]);
  await login(page, 'moderator', '/admin/crawls/diagnostics');
  const main = page.locator('main').last();
  await main.getByRole('combobox', { name: 'Crawl result' }).selectOption('AMBIGUOUS_MATCH');
  await page.setViewportSize({width:320, height:720});
  await page.context().route('https://arts.example/**', route => route.fulfill({body:'Provider page'}));
  const provider = main.getByRole('link', { name: 'Provider page', exact: true });
  await expect(main.getByText('Unassigned fields',{exact:true})).toBeVisible();
  await expect(main.getByRole('link',{name:'Edit camp',exact:true})).toHaveAttribute('href','/admin/camps/paint');
  await expect(button(page, 'Recrawl')).toBeEnabled();
  await expect(provider).toHaveAttribute('href','https://arts.example/paint');
  const [tab] = await Promise.all([page.waitForEvent('popup'), provider.click()]);
  await tab.close();
  const next = main.getByRole('article').filter({hasText:'Watercolor Workshop'});
  await expect(next.getByRole('link', {name:'Add dates'})).toHaveAttribute('href','/admin/camps/paint#schedules');

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await next.getByRole('link', {name:'Add dates'}).click();
  await expect(page.locator('#schedules')).toBeInViewport();
  await page.goBack();
  await expect(next).toBeVisible();
  await crawlsStart(page);
  await page.route('**/api/admin/camps/paint/crawl', route => route.fulfill(inLine('full-retry')));
  const [request] = await Promise.all([page.waitForRequest('**/api/admin/camps/paint/crawl'),button(page,'Recrawl').click()]);
  expect(request.postDataJSON()).toEqual({failedRunId:'failed',websiteUrl:'https://arts.example/paint',fullRecrawl:true});
  await expect(main.getByRole('link',{name:'Follow retry'})).toHaveAttribute('href','/admin/crawls?runId=full-retry');
  await main.getByText('Source & details', {exact:true}).click();
  await expect(main.getByText(/compare all age ranges, dates and prices/)).toBeVisible();
  await main.getByRole('combobox', { name: 'Crawl result' }).selectOption({ label: 'Wrong program or season' });
  await expect(main.getByText(/Find the registration page for this program/)).toBeVisible();
  await expect(main.getByRole('button', { name: 'Retry camp details' })).toHaveCount(0);
  await main.getByRole('combobox', { name: 'Crawl result' }).selectOption('EXTRACTION_FAILED');
  await main.getByText('Source & details', {exact:true}).click();
  await expect(main.getByText(/keeps the listing name and checks ages, grades/)).toBeVisible();
  await db.query(`UPDATE "CampChangeProposal" SET status='PENDING' WHERE id='shared-review'`);
  await main.getByRole('button', { name: 'Retry camp details' }).click();
  await expect(main.getByText(/Reload the queue before retrying/)).toBeVisible();
  const filter = main.getByRole('combobox', { name: 'Crawl result' });
  let release!: () => void;
  const scripts = new Promise<void>(resolve => { release = resolve; });
  const assets = '**/_next/static/**';
  await page.route(assets, async route => {
    if (route.request().resourceType() === 'script') await scripts;
    await route.continue();
  });
  try {
    await page.reload({ waitUntil: 'commit' });
    await expect(filter).toBeDisabled();
  } finally {
    release();
    await page.waitForLoadState('load');
    await page.unroute(assets);
  }
  await filter.selectOption('EXTRACTION_FAILED');
  await expect(main.getByText(/Showing 1 of 1 matching camps/)).toBeVisible();
  await expect(main.getByRole('link', { name: 'Review pending changes' })).toHaveAttribute('href', '/admin/changes?campId=print');
  await expect(main.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('repair a broken link, correct a rejected edit and follow the retry without losing pending work', async ({ page }) => {
  const db = getTestPool();
  await db.query(`UPDATE "CampChangeProposal" SET status='PENDING' WHERE id='paint-review'`);
  await db.query(`UPDATE "CampChangeProposal" SET status='REJECTED' WHERE id='shared-review'`);
  await db.query(`UPDATE "CrawlRun" SET "errorLog" = $1 WHERE id = 'failed'`, [JSON.stringify([
    { campId: 'clay', url: 'https://catalog.example/clay', error: 'http-error: HTTP 404' },
    { campId: 'print', url: 'https://arts.example/print', error: 'http-error: HTTP 404' },
    { campId: 'paint', url: 'https://arts.example/paint', error: 'review-preserved: pending changes' },
  ])]);
  await login(page, 'moderator', '/admin/crawls/diagnostics');
  const main = page.locator('main').last();
  await page.setViewportSize({ width: 375, height: 800 });
  await button(page,'More filters').click();
  await main.getByLabel('Website at crawl').selectOption('arts.example');
  await expect(main.getByText('Showing 2 of 2 matching camps · 1 failed · 1 preserved')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await main.getByRole('combobox', { name: 'Crawl result' }).selectOption('REVIEW_PRESERVED');
  await expect(main.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Review pending changes' })).toHaveAttribute('href', '/admin/changes?campId=paint');
  await main.getByRole('combobox', { name: 'Crawl result' }).selectOption('MISSING_PAGE');
  await expect(main.locator('span').filter({ hasText: /^Missing page$/ })).toBeVisible();
  await expect(main.getByText('http-error: HTTP 404', { exact: true })).toBeHidden();
  await expect(main.getByLabel('Fix website URL')).toBeHidden();
  await button(page,'Fix website').click();
  await expect(main.getByLabel('Fix website URL')).toBeFocused();
  await main.getByText('Technical details', { exact: true }).click();
  await expect(main.getByText('http-error: HTTP 404', { exact: true })).toBeVisible();
  const input = main.getByLabel('Fix website URL');
  const save = main.getByRole('button', { name: 'Save website URL' });
  const retry = main.getByRole('button', { name: 'Retry', exact: true });
  await input.fill('https://arts.example/print https://arts.example/camps');
  await save.click();
  await expect(main.getByText(/Enter a full http or https/)).toBeVisible();
  await expect(retry).toBeDisabled();
  await input.fill('https://arts.example/camps');
  await save.click();
  await expect(main.getByText('Website URL saved')).toBeVisible();
  await expect(retry).toBeEnabled();
  expect((await db.query(`SELECT "websiteUrl" FROM "Camp" WHERE id='print'`)).rows[0].websiteUrl).toBe('https://arts.example/camps');
  expect((await db.query(`SELECT * FROM "CampChangeLog" WHERE "campId"='print' AND "fieldName"='websiteUrl'`)).rowCount).toBe(1);
  await crawlsStart(page);
  await page.route('**/api/admin/camps/print/crawl', route => route.fulfill(inLine('retry-print')));
  await retry.click();
  await expect(main.getByRole('link', { name: 'Follow retry' })).toHaveAttribute('href', '/admin/crawls?runId=retry-print');
});

test('find shared pages and missing dates, review pending work and repair a website on mobile', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,"registrationStatus") VALUES
      ('prints','prints','Print Studio','https://arts.example/summer','denver','SUMMER_DAY','ARTS','FULL'),
      ('water','water','Watercolor Studio','https://arts.example/summer#watercolor','denver','SUMMER_DAY','ARTS','WAITLIST'),
      ('other','other','Boulder Studio','https://arts.example/summer','boulder','SUMMER_DAY','ARTS','OPEN'),
      ('kiln','kiln','Kiln Studio','','denver','SUMMER_DAY','ARTS','OPEN');
    INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence")
      SELECT id,'https://arts.example/summer','{"city":{"old":"","new":"Denver","mode":"update"}}',0.5
      FROM "Camp" WHERE id IN ('prints','water','kiln');
    INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence")
      VALUES ('prints','https://arts.example/summer','{"description":{"old":null,"new":"Printing on paper."}}',0.8);
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate") VALUES
      ('current','prints','Current',CURRENT_DATE,CURRENT_DATE + 10),
      ('past','water','Last summer',CURRENT_DATE - 90,CURRENT_DATE - 85);
  `);
  await login(page, 'moderator', '/admin/crawls');
  const main = page.locator('main').last();
  await page.locator('summary').filter({hasText:'Listing setup'}).click();
  await main.getByRole('link', { name: 'Check shared program pages' }).click();
  await main.getByLabel('Search', { exact: true }).fill('arts.example/summer');
  await expect(main.getByText(/Showing 2 of/)).toBeVisible();
  await expect(main.getByRole('button', { name: /Recrawl/ })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Review 2 proposals for Print Studio' })).toHaveAttribute('href', '/admin/changes?campId=prints');
  await main.getByLabel('Status', { exact: true }).selectOption('FULL');
  await expect(main.getByRole('link', { name: 'Print Studio', exact: true })).toBeVisible();
  await main.getByLabel('Status', { exact: true }).selectOption('WAITLIST');
  await expect(main.getByRole('link', { name: 'Watercolor Studio', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 750 });
  await expect(main.getByText('2 camps · https://arts.example/summer').filter({ visible: true })).toBeVisible();
  await main.getByRole('button', { name: 'Filters (2)', exact: true }).click();
  await main.getByLabel('Status', { exact: true }).selectOption('ALL');
  // Missing dates is a view of the same list, one link from the record table.
  await expect(main.locator('nav[aria-label="Camp views"] a').filter({ hasText: 'Missing dates' })).toHaveAttribute('href', '/admin/camps?view=dates');
  expect(await (await page.request.get('/admin/camps?view=dates&q=Kiln')).text()).toContain('Kiln Studio');
  await main.getByLabel('Search', { exact: true }).fill('Kiln Studio');
  await main.getByLabel('Focus').selectOption('WEBSITE');
  await main.getByRole('button', { name: 'Add URL' }).click();
  const input = main.getByLabel('Camp website');
  await input.fill('https://arts.example/one https://arts.example/two');
  await main.getByRole('button', { name: 'Save website' }).click();
  await expect(main.getByRole('alert')).toContainText('Enter one full');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await input.fill('https://arts.example/pottery');
  await main.getByRole('button', { name: 'Save website' }).click();
  await expect(main.getByText(/Showing 0 of/)).toBeVisible();
  await main.getByLabel('Focus').selectOption('ALL');
  await main.getByRole('link', { name: 'Review proposal for Kiln Studio' }).click();
  await expect(page).toHaveURL(/\/admin\/changes\/[^/?]+\?campId=kiln$/);
});

test('families see only current sessions and old opening dates do not advertise registration', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,"registrationStatus","registrationOpenDate")
      VALUES ('historic','historic',E' Old  Arts \\n Studio ','https://arts.example/studio','denver','SUMMER_DAY','ARTS','COMING_SOON','2022-04-12');
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
      ('expired','historic','Previous season','2022-08-01','2022-08-05','8:00 AM','2:00 PM');
  `);
  const url = '/c/denver/camps/historic';
  await login(page, 'parent', url);
  await expect(page.getByRole('heading', { name: 'Old Arts Studio' })).toBeVisible();
  await expect(page).not.toHaveTitle(/2027/);
  await expect(page.getByRole('link', { name: 'Visit Camp Website' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Register at|Add to Calendar/ })).toHaveCount(0);
  await expect(page.getByText('Registration Opens', { exact: true })).toHaveCount(0);
  await expect(page.locator('main script[type="application/ld+json"]')).toHaveCount(0);
  await button(page, 'Save').click();
  await expect(button(page, 'Saved')).toBeVisible();
  expect((await page.request.get('/api/camps/historic/calendar')).status()).toBe(404);
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: 'Export all saved sessions (.ics)' })).toHaveCount(0);
  await expect(page.getByRole('main').getByText('Check Website', { exact: true })).toBeVisible();
  const index = await (await page.request.get('/llms.txt')).text();
  expect(index).toContain('[Old Arts Studio](https://camp.fit/c/denver/camps/historic)');
  const listing = async () => (await (await page.request.get('/llms-full.txt')).text())
    .split('### [Old Arts Studio]')[1].split('---')[0];
  expect(await listing()).toContain('No current or upcoming dates listed.');
  expect(await listing()).not.toContain('2022-');
  await db.query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","startTime")
    VALUES ('future','historic','Next season','2099-08-02','2099-08-06','9:00 AM')`);
  await page.goto(url);
  await expect(page.getByRole('link', { name: 'Add to Calendar (.ics)' })).toBeVisible();
  const next = await listing();
  expect(next).toContain('2099-08-02 to 2099-08-06 · 9:00 AM');
  expect(next).not.toMatch(/2022-|null|undefined/);
  for (const endpoint of ['/api/calendar/export', '/api/camps/historic/calendar']) {
    const response = await page.request.get(endpoint);
    expect(response.ok()).toBe(true);
    const calendar = await response.text();
    expect(calendar).toContain('DTSTART;VALUE=DATE:20990802');
    expect(calendar).not.toContain('20220801');
  }
  expect((await db.query(`SELECT id FROM "CampSchedule" WHERE id='expired'`)).rowCount).toBe(1);
});

test('empty calendars lead back to the local directory and weekly budgets compare only weekly rates', async ({ page }) => {
  await getTestPool().query(`
    INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category) VALUES
      ('rates','rates','Studio rates','boulder','SUMMER_DAY','ARTS'),
      ('daily','daily','Drop in','boulder','SUMMER_DAY','ARTS'),
      ('limit','limit','At the limit','boulder','SUMMER_DAY','ARTS');
    UPDATE "Camp" SET neighborhood = ' North Boulder ' WHERE id = 'rates';
    INSERT INTO "CampAgeGroup" (id,"campId",label,"minAge","maxAge") VALUES
      ('rates-kids','rates','Ages 5-10',5,10),('daily-kids','daily','School age',null,null);
    INSERT INTO "CampAgeGroup" (id,"campId",label,"minGrade","maxGrade") VALUES
      ('limit-grades','limit','Grades 6–8',6,8);
    INSERT INTO "CampPricing" (id,"campId",label,amount,unit) VALUES
      ('rates-day','rates','Daily',35,'PER_DAY'),('rates-week','rates','Weekly',175,'PER_WEEK'),
      ('daily-day','daily','Daily',28,'PER_DAY'),('limit-week','limit','Weekly',200,'PER_WEEK');
  `);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/c/boulder/calendar');
  await expect(page.getByText('No summer dates are listed for Boulder yet.')).toBeVisible();
  await page.getByRole('link', { name: 'Browse camps in Boulder' }).click();
  await expect(page).toHaveURL(/\/c\/boulder$/);
  await expect(page.locator('.camp-card').filter({ hasText: 'Studio rates' })).toContainText('$35/day');
  await page.getByTitle('Toggle filters').click();
  await expect(page.getByText('No summer dates listed yet.')).toBeVisible();
  const area = page.getByLabel('City or neighborhood');
  await expect(area).not.toContainText('Central Park');
  await area.selectOption({ label: 'North Boulder' });
  await button(page, 'Summer Day Camp').click();
  await expect(page.locator('.camp-card')).toHaveCount(1);
  await expect(page.locator('.camp-card')).toContainText('Studio rates');
  await button(page, 'Clear all').click();
  await expect(area).toHaveValue('');
  const ageFilter = page.getByRole('button', { name: 'K-2nd (5-8)' });
  await ageFilter.click();
  await expect(ageFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('(1 active)')).toBeVisible();
  await expect(page.locator('.camp-card')).toHaveCount(1);
  await expect(page.locator('.camp-card')).toContainText('Ages 5–10');
  const grades = page.getByRole('button', { name: '6th-8th (11-14)' });
  await grades.click();
  await expect(page.locator('.camp-card')).toHaveCount(1);
  await expect(page.locator('.camp-card')).toContainText('Grades 6–8');
  await grades.click();
  await page.getByRole('button', { name: 'Under $200' }).click();
  await expect(page.locator('.camp-card')).toHaveCount(1);
  await expect(page.locator('.camp-card')).toContainText('$175/week');
  await page.getByRole('button', { name: 'Any price' }).click();
  await expect(page.getByRole('heading', { name: 'Drop in' })).toBeVisible();

  // The calendar uses the same eligibility rules as the directory. Include
  // overnight sessions even when the only stated bounds are school grades.
  const start = SUMMER_WEEKS.at(-1)!.start;
  await getTestPool().query(`UPDATE "Camp" SET "campType"='SLEEPAWAY', "campTypes"='{SLEEPAWAY}' WHERE id='limit'`);
  await getTestPool().query(`INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate")
    SELECT 's-' || id, id, 'Summer studio', $1::date, $1::date+6 FROM "Camp" WHERE id IN ('rates','daily','limit')`, [start]);
  await page.goto('/c/boulder/calendar');
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.getByRole('button', { name: 'K-2nd (5-8)' }).click();
  await expect(page.getByText('Showing 1 of 3 scheduled camps')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Studio rates', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '6th-8th (11-14)' }).click();
  await expect(page.getByText('Showing 1 of 3 scheduled camps')).toBeVisible();
  await page.getByRole('button', { name: 'Sleepaway', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sleepaway', exact: true })).toHaveAttribute('aria-pressed','true');
  await page.getByRole('link', { name: /View At the limit sessions/ }).first().click();
  await expect(page).toHaveURL(/limit#session-s-limit$/);
  await expect(page.locator('#session-s-limit')).toContainText('Summer studio');
});

test('families can distinguish sessions on the same dates and download one choice', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id, slug, name, "communitySlug", "campType", category, "registrationOpenDate", "registrationOpenTime")
    VALUES ('studio','studio','Summer Studio','denver','SUMMER_DAY','ARTS','2099-01-08','9:00 AM');
    UPDATE "Camp" SET "lunchIncluded"=true WHERE id='studio';
    INSERT INTO "CampPricing" (id,"campId",label,amount,unit) VALUES ('studio-rate','studio','Half day',100,'PER_DAY');
    INSERT INTO "CampSchedule" (id, "campId", label, "startDate", "endDate", "startTime", "endTime") VALUES
      ('am','studio','Pottery','2099-06-15','2099-06-18','9:00 AM','12:00 PM'),
      ('pm','studio','Pottery','2099-06-15','2099-06-18','1:00 PM','4:00 PM'),
      ('studio-old','studio','Old theme','2022-06-13','2022-06-17','8:00 AM','3:00 PM');
  `);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/c/denver/camps/studio');
  const choices = page.getByRole('region', { name: 'Sessions', exact: true });
  await expect(choices.getByRole('listitem')).toHaveCount(2);
  await expect(choices).toContainText('Jun 15 – Jun 18, 2099');
  await expect(page.getByText('January 8, 2099 at 9:00 AM MT')).toBeVisible();
  const events = JSON.parse((await page.locator('main script[type="application/ld+json"]').textContent())!)['@graph'];
  expect(events).toHaveLength(2);
  for (const [id, hours] of [['am', '9:00 AM – 12:00 PM'], ['pm', '1:00 PM – 4:00 PM']]) {
    expect(events).toContainEqual(expect.objectContaining({
      url: 'https://camp.fit/c/denver/camps/studio#session-' + id,
      name: 'Summer Studio · Pottery · ' + hours, startDate: '2099-06-15', endDate: '2099-06-18',
    }));
  }
  expect(JSON.stringify(events)).not.toMatch(/availability|offers/);
  await expect(page.getByText('Hours vary by session').first()).toBeVisible();
  await expect(page.getByText('Old theme')).toHaveCount(0);
  const listing = await (await page.request.get('/llms-full.txt')).text();
  expect(listing).toContain('2099-01-08 at 9:00 AM MT');
  const lunch = 'Listed as included. Confirm for your session.';
  expect(listing).toContain('**Lunch:** ' + lunch);
  await expect(page.getByText(lunch)).toBeVisible();
  const link = choices.getByRole('link', { name: /Add Pottery.*1:00 PM – 4:00 PM to calendar/ });
  const calendar = await page.request.get((await link.getAttribute('href'))!);
  expect(calendar.status()).toBe(200);
  const text = await calendar.text();
  expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(text).toContain('SUMMARY:Summer Studio · Pottery · 1:00 PM – 4:00 PM');
  expect(text).toContain('DTEND;VALUE=DATE:20990619');
  expect(text).not.toContain('9:00 AM');
  const all = page.getByRole('link', { name: 'Download all sessions (.ics)' });
  const both = await page.request.get((await all.getAttribute('href'))!);
  expect((await both.text()).match(/BEGIN:VEVENT/g)).toHaveLength(2);
  for (const session of ['studio-old', 'old', 'missing', '']) {
    expect((await page.request.get('/api/camps/studio/calendar?session=' + session)).status()).toBe(404);
  }
  expect(await choices.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/c/denver');
  // The fixture may sort past the initial batch after other admin scenarios.
  await page.getByLabel('Search camps', { exact: true }).fill('Summer Studio');
  const card = page.locator('.camp-card').filter({ hasText: 'Summer Studio' }).first();
  await expect(card).toContainText('Opens Jan 8, 2099 at 9:00 AM MT');
  expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.goto('/c/denver/compare?camps=studio,print');
  const meals = page.getByRole('row').filter({ hasText: 'Lunch' });
  await expect(meals).toContainText(lunch);
  await expect(meals).toContainText('Check with the camp');
  await expect(page.getByText('Opens Jan 8, 2099 at 9:00 AM MT')).toBeVisible();
});

test('a moderator adds dates and fees to a discovery, publishes it and finds the decision', async ({page})=>{
  const db=getTestPool();
  await db.query(`INSERT INTO "Camp" (id,name,slug,"websiteUrl","campType",category,"directoryStatus",city)
    VALUES ('camp-draft','Aspen Day Camp','camp-draft','https://arts.example/camp','SUMMER_DAY','ARTS','DRAFT','')`);
  await login(page,'moderator','/admin/drafts?tab=drafts');
  await expect(page.getByText('Aspen Day Camp')).toBeVisible();
  await expect(page.getByRole('article').filter({hasText:'Aspen Day Camp'})).toContainText('City needed');
  await expect(page.getByText('Forest School')).toHaveCount(0);
  const publicUrl='/c/denver/camps/camp-draft';
  expect((await page.request.get(publicUrl)).status()).toBe(404);
  await page.getByRole('article').filter({hasText:'Aspen Day Camp'}).getByRole('link',{name:'Review draft'}).click();
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.getByRole('link', {name:'Add the missing city'}).click();
  await expect(button('Edit City')).toBeInViewport();
  await expect(button('Publish camp')).toHaveCount(0);
  await button('Edit City').click();
  await button('Save City').locator('..').locator('input').fill('Denver');
  await button('Save City').click();
  await expect(button('Publish camp')).toBeVisible();
  await button('Add session').click();
  await page.getByLabel('Option name').fill('Spring art');
  await page.getByLabel('First day').fill('2027-03-22');
  await page.getByLabel('Last day').fill('2027-03-26');
  await button('Save session').click();
  await expect(button('Edit session · Spring art')).toBeVisible();
  await button('Add fee').click();
  await page.getByLabel('Option name').fill('Full week');
  await page.getByLabel('Applies to').selectOption({index:1});
  await page.getByLabel('Fee in dollars').fill('275');
  await button('Save fee').click();
  await expect(button('Edit fee · Full week')).toBeVisible();
  await expect(page.getByText('For Spring art')).toBeVisible();
  await button('Publish camp').click();
  await page.getByLabel('Decision note').fill('Spring schedule checked');
  await button('Confirm publish camp').click();
  await expect(page.getByRole('link',{name:'Public page'})).toBeVisible();
  expect((await page.request.get(publicUrl)).status()).toBe(200);
  await page.getByRole('link',{name:'Decision history'}).click();
  await expect(page.getByText(/Spring schedule checked/)).toBeVisible();
  await page.getByRole('searchbox').fill('Spring schedule checked');
  await button('Search').click();
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('a moderator can add a local provider lead and find the reviewer note', async ({ page }) => {
  await getTestPool().query(`
    INSERT INTO "ProviderCandidate" (id,name,"normalizedName","websiteUrl",domain,"sourceKey","sourceLabel","retrievedAt","communitySlug")
      VALUES ('ranch','Cedar Ranch','cedar ranch','https://ranch.example/camps','ranch.example','camp-crawl','Camp website',now(),'denver'),
             ('remote','Other Ranch','other ranch','https://remote.example','remote.example','camp-crawl','Camp website',now(),'boulder')`);
  await login(page, 'moderator', '/admin/drafts?tab=leads');
  await expect(page.getByText('Other Ranch', { exact: false })).toHaveCount(0);
  const card = page.getByRole('article').filter({hasText:'Cedar Ranch'});
  await card.getByRole('button', {name:'Add provider'}).click();
  await card.getByLabel('Decision note').fill('Checked the ranch website');
  await card.getByRole('button', {name:'Confirm add provider'}).click();
  await expect(page).toHaveURL(/\/admin\/providers\/[^/]+$/);
  await page.getByRole('link',{name:'Decision history'}).click();
  await expect(page.getByText('Checked the ranch website')).toBeVisible();
});

test('a moderator compares differently named camps on the same site and keeps the current listing', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,city) VALUES
    ('old-zoo','old-zoo','Summer Safari','https://zoo.example/old','denver','SUMMER_DAY','OTHER','Denver'),
    ('new-zoo','new-zoo','Zoo Programs','https://www.zoo.example/camps','denver','SUMMER_DAY','OTHER','Denver'),
    ('zoo-day','zoo-day','School Day','https://zoo.example/day','denver','SUMMER_DAY','OTHER','Denver'),
    ('zoo-far','zoo-far','Another Zoo','https://zoo.example/far','boulder','SUMMER_DAY','OTHER','Boulder');
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate")
      VALUES ('zoo-week','new-zoo','Summer','2099-06-15','2099-06-19')`);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'moderator', '/admin/camps?view=public&year=2027');
  await page.getByRole('searchbox').fill('Summer Safari');
  await button(page, 'Search').click();
  const card = page.getByRole('article').filter({ hasText: 'Summer Safari' });
  await card.getByRole('link', { name: 'Compare camps on this site' }).click();
  await expect(card).toHaveCount(2);
  await expect(page.getByText('Another Zoo')).toHaveCount(0);
  await page.getByRole('searchbox').fill('Zoo Programs');
  await button(page, 'Search').click();
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Keep this listing while it has current or upcoming sessions.');
  await card.getByRole('button', { name: 'Merge duplicate' }).click();
  await expect(card).toContainText('Keep Zoo Programs');
  await card.getByLabel('Decision note').fill('Same location and program in the current catalog');
  await button(page, 'Confirm merge duplicate').click();
  await expect(page).toHaveURL(/tab=history&entity=old-zoo/);
  await expect(page.getByText(/Same location and program/)).toBeVisible();
  const redirect = await page.request.get('/c/denver/camps/old-zoo', { maxRedirects: 0 });
  expect(redirect.status()).toBe(307);
  expect(redirect.headers().location).toContain('/c/denver/camps/new-zoo');
});

test('repairing a date check source explains why it leaves the filtered list', async ({ page }) => {
  const { summerYear } = await import('../../lib/types');
  test.skip(summerYear(new Date()) !== 2027, 'Only 2027 supports exact date comparisons');
  const db = getTestPool();
  const url = 'https://campchiefouray.org/Summer-Camps-Programs/Availability-Registration';
  await db.query(`
    INSERT INTO "Camp" (id, slug, name, "websiteUrl", "communitySlug", "campType", category, "directoryStatus")
    VALUES ('day', 'camp-chief-ouray-day-camp', 'Camp Chief Ouray • Day Camp', $1, 'denver', 'SUMMER_DAY', 'ARTS', 'PUBLISHED')
  `, [url]);
  await db.query(`INSERT INTO "CampSchedule" ("campId", label, "startDate", "endDate")
    VALUES ('day', 'Sample', '2027-06-07', '2027-06-11')`);
  await db.query(`UPDATE "CrawlRun" SET "errorLog" = $1 WHERE id = 'failed'`, [JSON.stringify([
    { campId: 'day', url, error: 'traverse-recrawl:no-items' },
  ])]);
  await page.setViewportSize({width: 320, height: 740});
  await login(page, 'moderator', '/admin/source-checks?campId=day');
  await expect(page.getByRole('button', {name:'Full recrawl'})).toBeEnabled();
  let request;
  await crawlsStart(page);
  await page.route('**/api/admin/camps/day/crawl', async route => {
    request = route.request().postDataJSON();
    await route.fulfill(inLine('day-check'));
  });
  await page.getByRole('button', {name:'Check dates without AI'}).click();
  await expect(page.getByRole('link', {name:'Follow retry'})).toBeVisible();
  expect(request).toEqual({failedRunId: 'failed', websiteUrl: url, datesOnly: true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto('/admin/crawls/diagnostics');
  await page.setViewportSize({width: 1280, height: 800});
  const main = page.locator('main').last();
  await main.getByLabel('Crawl result', {exact:true}).selectOption('DATES');
  await expect(main.getByRole('button', {name:'Check 2027 dates'})).toBeEnabled();
  await main.getByText('Source & details', {exact:true}).click();
  await main.getByLabel('Fix website URL').fill('https://arts.example/new');
  await main.getByRole('button', {name:'Save website URL'}).click();
  await expect(main.getByText(/The new page needs review/)).toBeVisible();
  await expect(main.getByRole('link', {name:'Camp Chief Ouray • Day Camp'})).toHaveAttribute('href','/admin/camps/day');
  await expect(main.getByRole('button', {name:'Check 2027 dates'})).toHaveCount(0);
  await expect(main.getByRole('button', {name:'Retry'})).toHaveCount(0);
});

test('moderators can isolate public camps missing season dates and see when an earlier review closed', async ({ page }) => {
  const db = getTestPool();
  const { summerYear } = await import('../../lib/types');
  const year = summerYear(new Date());
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,"directoryStatus") VALUES
      ('open-art','open-art','Art Club','https://new.example/art','denver','SUMMER_DAY','ARTS','PUBLISHED'),
      ('dated-art','dated-art','Art Studio','https://arts.example/dated','denver','SUMMER_DAY','ARTS','PUBLISHED'),
      ('draft-art','draft-art','Art Draft','https://arts.example/draft','denver','SUMMER_DAY','ARTS','DRAFT'),
      ('away-art','away-art','Art Abroad','https://arts.example/away','boulder','SUMMER_DAY','ARTS','PUBLISHED');
    INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","archivedAt") VALUES
      ('dated-art','Holiday','${year-1}-12-30','${year}-01-03',null),
      ('open-art','Retired','${year}-06-12','${year}-06-15',now()),
      ('open-art','Previous','${year-1}-06-12','${year-1}-06-15',null);
    INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence")
      VALUES ('dated-art','https://arts.example/dated','{}',0.8);
  `);
  await db.query(`UPDATE "CrawlRun" SET "errorLog" = $1 WHERE id = 'failed'`, [JSON.stringify([
    { campId: 'open-art', url: 'https://new.example/art', error: 'review-preserved: pending changes' },
    { campId: 'dated-art', url: 'https://old.example/dated', error: 'http-error: HTTP 404' },
    { campId: 'draft-art', url: 'https://old.example/dated', error: 'no usable answer' },
    { campId: 'away-art', url: 'https://arts.example/away', error: 'no usable answer' },
  ])]);
  await login(page, 'moderator', '/admin/crawls/diagnostics');
  await page.setViewportSize({ width: 375, height: 800 });
  const main = page.locator('main').last();
  await expect(main.getByText('Showing 3 of 3 matching camps · 2 failed · 1 preserved')).toBeVisible();
  await expectCrawlFollowUp(page);
  await main.getByRole('button',{name:'Show only this page'}).click();
  await expect(main.getByText('Art Studio',{exact:true})).toBeVisible();
  await expect(main.getByText('Art Club',{exact:true})).toHaveCount(0);
  await main.getByRole('button',{name:'Clear shared page filter'}).click();
  await expect(main.getByRole('article').first()).toContainText('Art Club');
  await main.getByText('When am I done?').click();
  await expect(main.getByText(/A manual edit updates/)).toBeVisible();
  await main.getByRole('button', {name:`Show 1 public camp missing ${year} dates`}).click();
  await expect(main.getByLabel('Listing', { exact: true })).toHaveValue('MISSING');
  await expect(main.getByText('Art Club', { exact: true })).toBeVisible();
  await expect(main.getByText(/The earlier review is closed/)).toBeVisible();
  await expect(main.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled();
  await button(page,'More filters').click();
  await main.getByLabel('Review status').selectOption('PENDING');
  await expect(main.getByText(/No camps match/)).toBeVisible();
  await main.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(main.getByLabel('Review status')).toHaveValue('ALL');
  await expect(main.getByLabel('Listing', { exact: true })).toHaveValue('ALL');
  await main.getByLabel('Review status').selectOption('PENDING');
  await main.getByLabel('Listing', { exact: true }).selectOption('PUBLIC');
  await main.getByLabel('Search', { exact: true }).fill('old.example');
  await main.getByText('Source & details', {exact:true}).click();
  await expect(main.getByRole('link', { name: 'Failed URL' })).toHaveAttribute('href', 'https://old.example/dated');
  await expect(main.getByRole('link', { name: 'Saved website' })).toHaveAttribute('href', 'https://arts.example/dated');
  await expect(main.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await main.getByLabel('Search', { exact: true }).clear();
  await main.getByLabel('Review status').selectOption('CLEAR');
  await main.getByLabel('Listing', { exact: true }).selectOption('HIDDEN');
  await expect(main.getByText('Art Draft', { exact: true })).toBeVisible();
  await expect(button(page,'Return to drafts')).toHaveCount(0);
  await main.getByRole('button', { name: 'Clear all filters' }).click();
  const club = main.getByRole('article', {name:'Art Club'});
  await club.getByText('Source & details').click();
  await club.getByRole('button',{name:'Return to drafts'}).click();
  const confirm = club.getByRole('button',{name:'Confirm return to drafts'});
  await expect(confirm).toBeDisabled();
  await club.getByLabel('Decision note').fill('Provider confirms this program closed.');
  await confirm.click();
  await expect(club).toContainText('Draft or hidden');
  expect((await db.query(`SELECT "directoryStatus", "archivedAt" FROM "Camp" WHERE id='open-art'`)).rows[0])
    .toEqual({directoryStatus:'DRAFT',archivedAt:null});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('an admin can attach a crawl hint only to the saved website and recover from a lost session', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category)
      VALUES ('hint-camp','hint-camp','Camp Lab','https://old.example/lab','denver','SUMMER_DAY','ARTS');
    UPDATE "CrawlRun" SET "errorLog" = '[{"campId":"hint-camp","url":"https://old.example/lab","error":"http-error: HTTP 404"}]'
      WHERE id = 'failed';
  `);
  await login(page, 'admin', '/admin/crawls/diagnostics');
  const main = page.locator('main').last();
  await main.getByText('Source & details', {exact:true}).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(main.getByLabel('Add crawl hint')).toBeVisible();
  expect(await page.getByRole('main').locator('.admin-workspace').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const hint = main.getByLabel('Add crawl hint');
  const saveHint = main.getByRole('button', { name: 'Save crawl hint' });
  const saveUrl = main.getByRole('button', { name: 'Save website URL' });
  await hint.fill('Use the old calendar');
  await main.getByLabel('Fix website URL').fill('https://www.new.example/lab');
  await expect(hint).toBeDisabled();
  await expect(saveHint).toBeDisabled();
  await page.route('**/api/admin/camps/hint-camp', route => route.fulfill({ body: 'Sign in' }), { times: 1 });
  await saveUrl.click();
  await expect(main.getByText(/Could not confirm the website change/)).toBeVisible();
  await expect(hint).toBeDisabled();
  await expect(hint).toHaveValue('Use the old calendar');
  await saveUrl.click();
  await expect(main.getByText('Applies to every camp on new.example.')).toBeVisible();
  await expect(hint).toHaveValue('');
  await hint.fill('Check the registration calendar');
  await page.route('**/api/admin/site-hints', route => route.fulfill({ body: 'Sign in' }), { times: 1 });
  await saveHint.click();
  await expect(main.getByText(/Could not confirm the hint/)).toBeVisible();
  await expect(hint).toHaveValue('Check the registration calendar');
  await saveHint.click();
  await expect(main.getByText('Saved crawl hint for new.example')).toBeVisible();
  await expect(hint).toHaveValue('');
  expect((await db.query(`SELECT domain, hint FROM "CrawlSiteHint" WHERE "sourceId"='hint-camp'`)).rows)
    .toEqual([{ domain: 'new.example', hint: 'Check the registration calendar' }]);
});

test('a moderator can check saved camp details and session times together and detect a stale review', async ({ page }) => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id, name, slug, "communitySlug", "websiteUrl", "campType", category, description, city, "registrationStatus")
    VALUES ('together', 'Watercolors', 'together', 'denver', 'https://example.test/camp', 'SUMMER_DAY', 'ARTS', 'Paint outdoors', 'Denver', 'OPEN');
    INSERT INTO "CampAgeGroup" ("campId", label) VALUES ('together','Grades K-3');
    INSERT INTO "CampPricing" ("campId", label, amount, unit) VALUES ('together','Week',200,'PER_WEEK');
    INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
    VALUES ('together','In the park',current_date+10,current_date+14,'9:00 AM','4:00 PM')
  `);
  await login(page, 'moderator', '/admin/camps/together');
  const open = page.getByText('Review camp and 1 session together', { exact: true });
  const submit = page.getByRole('button', { name: 'Confirm camp and sessions' });
  async function review(rate: number) {
    await open.click();
    const form = page.locator('details').filter({ has: submit });
    await expect(form).toContainText('Week · $' + rate);
    await expect(form).toContainText('9:00 AM–4:00 PM');
    await expect(form.getByRole('link', { name: 'provider website' })).toHaveAttribute('href', 'https://example.test/camp');
    await form.getByRole('textbox').fill('Checked the current park program brochure');
    await form.getByRole('checkbox').check();
  }
  await review(200);
  await db.query(`UPDATE "CampPricing" SET amount=225 WHERE "campId"='together'`);
  await submit.click();
  await expect(page.getByText(/Reload and check the latest details/)).toBeVisible();
  await page.reload();
  await review(225);
  await submit.click();
  await expect(open).toHaveCount(0);
  await expect(page.getByTestId('mark-verified')).toHaveText('Verified');
  await page.goto('/c/denver/camps/together');
  await expect(page.locator('[data-trust=verified]').first()).toBeVisible();
});

test('a moderator confirms an overnight exception separately from the provider source', async ({ page }) => {
  await getTestPool().query(`
    INSERT INTO "Camp" (id, name, slug, "communitySlug", "websiteUrl", "campType", category, description, city, "registrationStatus")
    VALUES ('overnight', 'Ridge', 'ridge', 'denver', 'https://example.test/camp', 'SLEEPAWAY', 'NATURE', 'Camp in the woods', 'Denver', 'OPEN');
    INSERT INTO "CampAgeGroup" ("campId", label) VALUES ('overnight','Grades 6-8');
    INSERT INTO "CampPricing" ("campId", label, amount, unit) VALUES ('overnight','Week',800,'PER_WEEK');
    INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate")
    VALUES ('overnight','Trail week',current_date+10,current_date+14)
  `);
  await login(page, 'moderator', '/admin/camps/overnight');
  await page.getByText('Review camp and 1 session together', { exact: true }).click();
  const submit = page.getByRole('button', { name: 'Confirm camp and sessions' });
  const form = page.locator('details').filter({ has: submit });
  await form.getByLabel(/Where did you confirm/).fill('Provider enrollment page');
  await form.getByLabel(/I checked these/).check();
  await submit.click();
  await expect(form.getByLabel(/I confirmed that none/)).toBeFocused();
  await form.getByLabel(/I confirmed that none/).check();
  await form.getByLabel(/Why don’t daily hours apply/).fill('Campers stay on the trail until Friday.');
  await submit.click();
  await expect(page.getByTestId('mark-verified')).toHaveText('Verified');
});

test('landscape navigation, installation and weekly links work on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 });
  await page.goto('/c/denver/calendar');
  await expect(page.getByLabel('Summer week')).toBeEnabled();
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute('content', /maximum-scale|user-scalable/);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('sizes', '180x180');
  const response = await page.request.get('/manifest.json');
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest = await response.json();
  expect(manifest).toMatchObject({ id: '/', scope: '/', start_url: '/', display: 'standalone' });
  expect(manifest.orientation).toBeUndefined();
  const icon = manifest.icons.find((item: { purpose: string }) => item.purpose === 'maskable');
  expect((await page.request.get(icon.src)).ok()).toBe(true);
  const nav = page.getByRole('navigation').first();
  const toggle = nav.getByRole('button', { name: 'Open menu' });
  await toggle.click();
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => { document.title = 'Prompt shown'; },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(event);
  });
  await nav.getByRole('button', { name: 'Install CampFit' }).click();
  await expect(page).toHaveTitle('Prompt shown');
  await expect(page.getByText('Install CampFit')).toHaveCount(0);
  await nav.getByRole('link', { name: 'Sign In' }).focus();
  await expect(nav.getByRole('link', { name: 'Sign In' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByTitle('Toggle filters').click();
  await page.getByLabel('Summer week').selectOption('2027-06-07');
  const week = page.getByRole('link', { name: /View Printmaking sessions/ });
  await expect(week).toHaveCount(1);
  await expect(week).toHaveText('Jun 7-11');
  await week.click();
  await expect(page).toHaveURL(/print#session-week$/);
});

test('offline fallback retries only document loads without caching private data', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  // clients.claim() can set the controller while activation is still in progress.
  // Prove a real navigation has passed through the worker before cutting the network.
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  const online = await page.goto('/privacy');
  expect(online?.status()).toBe(200);
  expect(online?.fromServiceWorker()).toBe(true);
  // Chromium can still send the worker's fetch after setOffline() resolves.
  // Break the underlying connection and verify which requests reached it.
  const disconnected = ['/dashboard', '/api/saves'];
  const matches = (url: URL) => disconnected.includes(url.pathname);
  const attempts: string[] = [];
  await context.route(matches, async route => {
    const request = route.request();
    const owner = request.serviceWorker() ? 'worker' : 'page';
    attempts.push(`${owner} ${request.method()} ${new URL(request.url()).pathname}`);
    await route.abort('internetdisconnected');
  });
  try {
    const offline = await page.goto('/dashboard');
    expect(attempts).toContain('worker GET /dashboard');
    expect(offline?.fromServiceWorker()).toBe(true);
    expect(offline?.status()).toBe(503);
    expect(offline?.headers()['cache-control']).toBe('no-store');
    await expect(page.getByRole('heading')).toHaveText('We couldn’t connect');
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    for (const method of ['GET', 'POST']) {
      expect(await page.evaluate(async method => {
        try { await fetch('/api/saves', { method }); return true; } catch { return false; }
      }, method)).toBe(false);
      expect(attempts).toContain(`page ${method} /api/saves`);
    }
  } finally {
    await context.unroute(matches);
  }
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(/auth\/login/);
});

test('members see the right billing action and can retry a failed portal request', async ({ page }) => {
  const db = getTestPool();
  await page.setViewportSize({ width: 320, height: 680 });
  await login(page, 'parent', '/dashboard');
  const main = page.getByRole('main');
  await expect(main.getByText(/of 5 saves used/)).toBeVisible();
  // Billing is off in tests: no paid buttons anywhere, and Checkout refuses.
  await expect(main.getByRole('button', { name: /^Choose / })).toHaveCount(0);
  expect((await page.request.post('/api/stripe/checkout', { data: { plan: 'monthly' } })).status()).toBe(503);
  await db.query(`UPDATE "User" SET tier='PREMIUM' WHERE id='parent'`);
  try {
    // Complimentary Premium has no Stripe customer: labelled, unlimited, no billing button.
    await page.reload();
    await expect(main.getByText('Premium · complimentary')).toBeVisible();
    await expect(main.getByText(/saves · Unlimited/)).toBeVisible();
    await expect(button(page, 'Manage billing')).toHaveCount(0);
    await expect(button(page, 'Update payment method')).toHaveCount(0);
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    // A failed payment offers the portal, and a failed portal request can be retried.
    await page.route('**/api/stripe/status', route => route.fulfill({ json: {
      premium: false, source: 'subscription', status: 'past_due', canManage: true, canCheckout: false,
      endsAt: null, cancelAtPeriodEnd: false, offers: [],
    } }));
    await page.reload();
    const update = button(page, 'Update payment method');
    await update.click();
    await expect(main.getByRole('alert').filter({ hasText: 'Could not open billing' })).toBeVisible();
    await page.route('**/api/stripe/portal', route => route.fulfill({ json: { url: '/dashboard?portal=test' } }));
    await update.click();
    await expect(page).toHaveURL(/dashboard\?portal=test/);
  } finally {
    await page.unroute('**/api/stripe/status');
    await db.query(`UPDATE "User" SET tier='FREE' WHERE id='parent'`);
  }
});

test('guests can share only the public camps in a comparison or cancel without copying', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: async ({ url }: ShareData) => {
        document.body.dataset.shared = url;
        throw new DOMException('Cancelled', 'AbortError');
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => { document.body.dataset.copied = 'yes'; } },
    });
  });
  await page.goto('/c/denver/compare?camps=print,trees,paint&extra=omit#omit');
  const comparison = page.getByRole('table');
  await expect(comparison).toContainText('Printmaking');
  await expect(comparison).toContainText('Watercolor Workshop');
  await expect(comparison).not.toContainText('Forest School');
  await button(page, 'Share').click();
  await expect(page.locator('body')).toHaveAttribute('data-shared', 'http://127.0.0.1:3198/c/denver/compare?camps=print,paint');
  await expect(page.locator('body')).not.toHaveAttribute('data-copied');
  await expect(page.getByText('Copy this comparison link')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('followed filters keep new public matches private and never reset on duplicate requests', async ({ page, browser }) => {
  const db = getTestPool();
  const cleanup = async () => {
    await db.query(`DELETE FROM "DirectoryFollow" WHERE "userId"='parent' AND "communitySlug"='denver'
      AND filters='{"category":"ARTS"}'::jsonb`);
    await db.query(`DELETE FROM "Camp" WHERE id IN ('follow1','follow2','follow3','follow4')`);
  };
  await cleanup();
  try {
    await login(page, 'parent', '/c/denver');
    await page.getByTitle('Toggle filters').click();
    await page.getByRole('button', { name: 'Arts & Crafts', exact: true }).first().click();
    const followed = page.waitForResponse(r => r.url().endsWith('/api/follows') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Follow these filters' }).click();
    expect((await followed).status()).toBe(200);
    const go = page.getByRole('link', { name: 'Following · View in Saved' });
    await expect(go).toBeVisible();
    const { rows: [row] } = await db.query(`SELECT * FROM "DirectoryFollow" WHERE "userId"='parent'
      AND "communitySlug"='denver' AND filters='{"category":"ARTS"}'::jsonb`);
    expect(row.filters).toEqual({ category: 'ARTS' });
    await db.query(`INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category,"directoryStatus") VALUES
      ('follow1','follow1','New Clay','denver','SUMMER_DAY','ARTS','PUBLISHED'),
      ('follow2','follow2','Private Clay','denver','SUMMER_DAY','ARTS','DRAFT'),
      ('follow3','follow3','Remote Clay','boulder','SUMMER_DAY','ARTS','PUBLISHED'),
      ('follow4','follow4','New Music','denver','SUMMER_DAY','MUSIC','PUBLISHED')`);
    const headers = { 'sec-fetch-site': 'same-origin' };
    const data = { area: 'denver', filters: row.filters };
    expect((await page.request.post('/api/follows', { data, headers })).status()).toBe(200);
    expect((await page.request.post('/api/follows', { data, headers: { 'sec-fetch-site': 'cross-site' } })).status()).toBe(403);
    expect((await page.request.post('/api/follows', { data: { ...data, filters: { query: 'secret' } }, headers })).status()).toBe(400);
    await go.click();
    const panel = page.getByRole('region', { name: 'Following', exact: true });
    await expect(panel).toContainText('1 new');
    await expect(panel).toContainText('New Clay');
    await expect(panel).not.toContainText(/Private Clay|Remote Clay|New Music/);
    const other = await browser.newPage();
    try {
      await login(other, 'moderator', '/dashboard');
      await expect(other.getByRole('region', { name: 'Following' })).not.toContainText('New Clay');
      expect((await other.request.delete('/api/follows', { headers, data: { id: row.id } })).status()).toBe(404);
      expect((await other.request.patch('/api/follows', { headers, data: { id: row.id, ids: ['follow1'] } })).status()).toBe(404);
    } finally { await other.close(); }
    await db.query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED' WHERE id='follow2'`);
    const mark = panel.getByRole('button', { name: 'Mark matches as seen' });
    await page.route('**/api/follows', route => route.fulfill({ status: 503 }), { times: 1 });
    await mark.click();
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(panel).toContainText('1 new');
    await expect(mark).toBeEnabled();
    const write = async (method: 'PATCH' | 'DELETE') => {
      const result = page.waitForResponse(r => r.url().endsWith('/api/follows') && r.request().method() === method);
      await (method === 'PATCH' ? mark : panel.getByRole('button', { name: 'Unfollow' })).click();
      const response = await result;
      expect(response.status()).toBe(200);
      expect(response.headers()['cache-control']).toContain('no-store');
      return response.request().postDataJSON();
    };
    // A successful write must update this panel even if a subsequent
    // dashboard render is slow. Keep the real API and database in the loop.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/dashboard?*', async route => { await gate; await route.continue(); });
    try {
      expect((await write('PATCH')).ids).toEqual(['follow1']);
      await expect(panel.getByRole('alert')).toHaveCount(0);
      await expect(panel.getByRole('link', { name: 'Private Clay' })).toBeVisible();
      await expect(panel).toContainText('1 new');
      expect((await write('PATCH')).ids).toEqual(['follow2']);
      await expect(panel).toContainText('0 new');
      await expect(mark).toHaveCount(0);
      await write('DELETE');
      await expect(panel.getByText('Unfollow')).toHaveCount(0);
    } finally { release(); }
    await page.reload();
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Unfollow')).toHaveCount(0);
    expect((await db.query(`SELECT 1 FROM "DirectoryFollow" WHERE id=$1`, [row.id])).rowCount).toBe(0);
  } finally {
    await cleanup();
  }
});

test('area selection scopes directory, onboarding and crawl previews without granting access', async ({ page, context }) => {
  await login(page, 'admin', '/admin/camps?view=public');
  await page.locator('summary').filter({hasText:/^\s*View/}).click();
  await page.getByRole('navigation',{name:'Camp views'}).getByRole('link',{name:/Missing dates/}).click();
  await expect(page).toHaveURL(/view=dates/);
  await expect(page.locator('summary').filter({hasText:/^\s*View/})).toContainText('Missing dates');
  await page.goto('/admin/camps?view=public');
  await page.setViewportSize({ width: 320, height: 760 });
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  await expect(page.locator('select[name=community]')).not.toBeVisible();
  await filters.click();
  await page.getByLabel('Year', { exact: true }).fill('2028');
  await expect(page).toHaveURL(/year=2028/);
  await page.locator('select[name=community]').selectOption('boulder');
  await expect(page).toHaveURL(/community=boulder/);
  await expect(page).toHaveURL(/year=2028/);
  await filters.click();
  await expect(page.getByRole('button', { name: 'Boulder', exact: true })).toBeVisible();
  await expect(page.locator('main').last()).toContainText('Forest School');
  await expect(page.locator('main').last()).not.toContainText('Printmaking');
  await page.locator('summary').filter({hasText: /^Add$/}).click();
  await page.getByRole('link', { name: 'Add provider', exact: true }).first().click();
  await expect(page.getByLabel('Community', { exact: true })).toHaveValue('boulder');
  const url = '/api/admin/crawl/preview?community=boulder&ids=trees,print';
  expect((await (await page.request.get(url)).json()).camps.map((c: {id: string}) => c.id)).toEqual(['trees']);
  await context.clearCookies();
  await login(page, 'moderator', '/admin/insights');
  await expect(page.getByRole('region', { name: 'Operations history' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Parent activity' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Public activity' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'User accounts' })).toHaveCount(0);
  expect((await page.request.get(url)).status()).toBe(403);
  await page.goto('/admin/drafts?community=boulder');
  await expect(page.getByText('Choose an assigned community')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Forest School');
});

test('guest filters survive login privately and require confirmation', async ({ page }) => {
  const follows = async () => (await getTestPool().query(
    `SELECT id, filters, seen FROM "DirectoryFollow" WHERE "userId"='parent' ORDER BY id`)).rows;
  const before = await follows();
  await page.goto('/c/denver');
  await page.getByTitle('Toggle filters').click();
  await page.getByRole('button', { name: 'Arts & Crafts', exact: true }).first().click();
  await page.getByLabel('Search camps', { exact: true }).fill('private term');
  await page.getByRole('button', { name: 'Follow these filters' }).click();
  await expect(page).toHaveURL(/\/auth\/login/);
  expect(page.url()).not.toMatch(/ARTS|private/);
  expect(await page.evaluate(() => sessionStorage.getItem('pendingFollow'))).not.toContain('private term');
  await page.getByPlaceholder('you@example.com').fill('parent@campfit.test');
  await page.getByPlaceholder('••••••••').fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm follow' })).toBeVisible();
  await expect(page.locator('#follow')).toContainText('Arts & Crafts');
  expect(await page.evaluate(() => sessionStorage.getItem('pendingFollow'))).toBeNull();
  expect(await follows()).toEqual(before);
});

test('two verified families can share a week and revoke access on mobile', async ({ page, browser }) => {
  const db = getTestPool();
  const friend = await browser.newPage({ viewport: { width: 375, height: 740 } });
  const week = SUMMER_WEEKS[2];
  const cleanup = async () => {
    await db.query(`DELETE FROM "FamilyPlan" WHERE owner='parent';
      DELETE FROM "Camp" WHERE id='plan-fixture'`);
  };
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category,"registrationStatus")
      VALUES ('plan-fixture','plan-fixture','Studio by the Lake','denver','SUMMER_DAY','ARTS','OPEN')`);
    await db.query(`INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
      VALUES ('plan-fixture','Afternoon painting',$1,$2,'1:00 PM','4:00 PM')`, [week.start,week.end]);
    await login(page, 'parent', '/dashboard');
    await page.getByRole('link', {name:'Plan together'}).click();
    await page.getByLabel('Friend’s account email').fill('moderator@campfit.test');
    await page.getByRole('button', { name:'Create private plan' }).click();
    await page.getByRole('button', { name:'Copy private link' }).click();
    const invite = await page.getByLabel('Private plan link').inputValue();
    const plan = page.url();
    await page.getByRole('checkbox', { name: week.label }).check();
    await page.getByRole('checkbox', { name: 'Arts & Crafts' }).check();
    await page.getByRole('button', {name:'Share my choices'}).click();
    const card = page.getByRole('article').filter({hasText:'Studio by the Lake'});
    await card.getByRole('button', {name:'Interested'}).click();
    await expect(card).toContainText('You · interested');
    await friend.goto(invite);
    await friend.getByRole('link',{name:'Sign in',exact:true}).last().click();
    await expect(friend).toHaveURL(/auth\/login\?next=%2Fplan%3Fresume%3D1/);
    await friend.getByPlaceholder('you@example.com').fill('moderator@campfit.test');
    await friend.getByPlaceholder('••••••••').fill('fixture-only');
    await friend.getByRole('button',{name:'Sign In',exact:true}).click();
    await expect(friend).toHaveURL(/\/plan\?resume=1$/);
    await expect(friend.getByRole('button',{name:'Join private plan'})).toBeVisible();
    await friend.goto(plan);
    await expect(friend.locator('main').getByRole('alert')).toContainText('unavailable');
    await friend.goto(invite);
    await friend.getByRole('button',{name:'Join private plan'}).click();
    await expect(friend.getByText('Friend available')).toBeVisible();
    await friend.getByRole('checkbox', { name: week.label }).check();
    await expect(friend.getByText('Both families',{exact:true})).toBeVisible();
    await friend.getByRole('button',{name:'Share my choices'}).click();
    await expect(friend.getByText(/1 week in common at last save/)).toBeVisible();
    const otherCard = friend.getByRole('article').filter({hasText:'Studio by the Lake'});
    await expect(otherCard).toContainText('Matches both families');
    await expect(otherCard).toContainText('All weeks in common · Matches activity choices');
    await expect(otherCard).toContainText('Friend · interested');
    await otherCard.getByRole('button',{name:'Attending'}).click();
    await expect(otherCard).toContainText('You · attending');
    await expect(friend.getByText(/1 marked attending/)).toBeVisible();
    await expect(friend.getByText(/Weeks you chose with no attendance/)).toHaveCount(0);
    expect(await friend.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.reload();
    await expect(card).toContainText('Friend · attending');
    await friend.getByText('End this plan').click();
    await friend.getByLabel('Delete both families’ choices',{exact:false}).check();
    await friend.getByRole('button',{name:'Delete shared plan'}).click();
    await expect(friend.getByRole('heading',{name:'Find a week with a friend'})).toBeVisible();
    await page.reload();
    await expect(page.locator('main').getByRole('alert')).toContainText('unavailable');
  } finally { await friend.close(); await cleanup(); }
});

test('a large directory searches every card and opens the right session on a phone', async ({ page }) => {
  const db = getTestPool();
  const week = SUMMER_WEEKS[1];
  const other = SUMMER_WEEKS[2];
  const cleanup = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'browse-test-%'`);
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp"(id, slug, name, "communitySlug", "campType", category, "registrationStatus", description)
      SELECT 'browse-test-'||n, 'browse-test-'||n, 'River Studio '||n, 'durango', 'SUMMER_DAY', 'ARTS', 'OPEN',
        'Learn to paint outdoor scenes.' FROM generate_series(1,40) n`);
    await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime") VALUES
      ('river-am','browse-test-9','Clay morning',$1,$2,'8:00 AM','11:00 AM'),
      ('river-pm','browse-test-9','Clay afternoon',$1,$2,'1:00 PM','5:00 PM'),
      ('river-all','browse-test-9','Print studio',$3,$4,'9:00 AM','4:00 PM')`,
      [week.start,week.end,other.start,other.end]);
    await db.query(`INSERT INTO "CampPricing" ("campId", label,amount,unit) VALUES
      ('browse-test-1','Day',25,'PER_DAY'),('browse-test-9','Week',320,'PER_WEEK')`);
    await page.setViewportSize({ width: 360, height: 780 });
    await page.emulateMedia({reducedMotion:'reduce'});
    const response=await page.goto('/c/durango');
    const {gzipSync}=await import('node:zlib');
    expect(gzipSync(await response!.body()).length).toBeLessThan(95000);
    await expect(page.getByRole('navigation',{name:'Family shortcuts'})).toBeVisible();
    expect(await page.locator('main *').count()).toBeLessThan(1800);
    await expect(page.locator('html')).toHaveCSS('scroll-behavior','auto');
    await expect(page.locator('.camp-card').first()).toHaveCSS('animation-name','none');
    const cards = page.locator('.camp-card');
    await expect(cards).toHaveCount(18);
    await expect(page.locator('main details li a')).toHaveCount(40);
    await expect(page.getByLabel('Sort camps')).toBeEnabled();
    await page.getByRole('button', {name:'Show 18 more camps'}).click();
    await expect(cards).toHaveCount(36);
    const deep = cards.nth(30).getByRole('heading');
    await deep.scrollIntoViewIfNeeded();
    const y = await page.evaluate(()=>scrollY);
    await deep.click();
    await expect(page).toHaveURL(/durango\/camps\/browse-test-/);
    await page.goBack();
    await expect(cards).toHaveCount(36);
    await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(y-250);
    await page.getByLabel('Sort camps').selectOption('price');
    await expect(cards).toHaveCount(18);
    await expect(cards.first()).toContainText('River Studio 9');
    await expect(cards.first()).toContainText('$320/week');
    await page.getByLabel('Search camps',{exact:true}).fill('Print studio');
    await expect(cards).toHaveCount(1);
    await expect(cards.getByRole('link', {name:/Print studio/})).toHaveAttribute('href','/c/durango/camps/browse-test-9#session-river-all');
    await page.getByLabel('Search camps',{exact:true}).clear();
    await page.getByTitle('Toggle filters').click();
    await page.getByLabel('Summer week').selectOption(week.start);
    await page.getByRole('button',{name:'Covers 9 AM–4 PM'}).click();
    await expect(page.getByText('No camps found')).toBeVisible();
    await page.getByRole('button',{name:'Try any week'}).click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('Print studio');
    await expect(cards).not.toContainText('Clay morning');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await cards.getByRole('link',{name:/Print studio/}).click();
    await expect(page).toHaveURL(/#session-river-all$/);
    await expect(page.locator('#session-river-all')).toContainText('Print studio');
    await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
      SELECT 'summer-'||n,'browse-test-'||n,'Arts',$1,$2 FROM generate_series(10,40) n`, [other.start,other.end]);
    const calendar=await page.goto('/c/durango/calendar');
    expect(gzipSync(await calendar!.body()).length).toBeLessThan(80000);
    expect(await page.locator('main *').count()).toBeLessThan(1400);
    await expect(page.locator('.calendar-row')).toHaveCount(20);
    await expect(page.getByText('Showing 20 of 32 scheduled camps')).toBeVisible();
    await page.getByRole('button',{name:'Show 12 more camps'}).click();
    await expect(page.locator('.calendar-row')).toHaveCount(32);
    await page.locator('.calendar-row').last().getByRole('link').first().click();
    await page.getByRole('link',{name:'Back to calendar'}).click();
    await expect(page.locator('.calendar-row')).toHaveCount(32);
    await page.getByLabel('Find a camp on the calendar').fill('River Studio 9');
    await expect(page.locator('.calendar-row')).toHaveCount(1);
    await expect(page.locator('.calendar-row a[href$="#session-river-all"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally { await cleanup(); }
});

test('admins can compare area gaps and moderators see only assigned session hours', async ({ page, context }) => {
  const db = getTestPool();
  const week = SUMMER_WEEKS[1];
  const cleanup = () => db.query(`DELETE FROM "Camp" WHERE id IN ('hours-denver','hours-boulder')`);
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp"(id, slug, name, "communitySlug", "campType", category, "registrationStatus")
      VALUES ('hours-denver','hours-denver','Denver Art Workshop','denver','SUMMER_DAY','ARTS','OPEN'),
             ('hours-boulder','hours-boulder','Boulder Art Workshop','boulder','SUMMER_DAY','ARTS','OPEN')`);
    await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime") VALUES
      ('hours-first','hours-denver','Canvas day',$1,$2,'8:00 AM'),
      ('hours-other','hours-boulder','Color day',$1,$2,'8:00 AM')`, [week.start, week.end]);
    await login(page, 'admin', '/admin/insights');
    await page.getByRole('link',{name:'Today',exact:true}).click();
    await expect(page.getByRole('link',{name:'Today',exact:true})).toHaveAttribute('aria-current','page');
    await page.goto('/admin/camps?view=hours');
    await page.getByText('Compare community coverage').click();
    const denver = page.getByRole('region', { name:'Denver coverage' });
    await denver.getByRole('link',{name:/Missing hours/}).click();
    await expect(page.locator('select[name=community]')).toHaveValue('denver');
    await expect(page.getByText(/(?:sessions have|session has) no start or end time/)).toBeVisible();
    const href = '/admin/camps/hours-denver#schedule-hours-first';
    const review = page.locator(`a[href="${href}"]`);
    await expect(review).toHaveText('Review missing hours');
    await review.click();
    await expect(page.locator('#schedules > div > :target')).toContainText(/Start missing|End missing/);
    expect(page.url()).toContain(href);
    await expect(page.locator('#schedules > div > :target')).toBeInViewport();
    await context.clearCookies();
    await login(page,'moderator','/admin/camps?view=hours');
    await expect(page.getByText('Compare community coverage')).toHaveCount(0);
    await expect(page.getByText(/(?:sessions have|session has) no start or end time/)).toBeVisible();
    await expect(review).toBeVisible();
    await expect(page.getByText('Boulder Art Workshop')).toHaveCount(0);
    await db.query(`INSERT INTO "SessionHours" VALUES ('hours-first',
      '{"note":"Check the track"}','https://example.test/source','fixture',now())`);
    await review.click();
    const session = page.locator('#schedule-hours-first');
    await expect(session).toContainText('Check the track');
    await session.getByRole('button',{name:/Edit session/}).click();
    await expect(session.getByLabel('Option name')).toBeVisible();
    page.once('dialog', dialog => dialog.accept());
    await session.getByRole('button',{name:'Withdraw hours note'}).click();
    await expect(session).toContainText('End missing');
    await expect(session).not.toContainText('Check the track');
    expect((await db.query(`SELECT id FROM "CampChangeLog" WHERE "campId"='hours-denver' AND "fieldName"='sessionHours'`)).rowCount).toBe(1);
  } finally { await cleanup(); }
});

test('an approved representative submits a sourced correction for moderation without changing the listing', async ({page,browser})=>{
  const db=getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category,"websiteUrl")
    VALUES ('grant-test','grant-test','Clay Mountain','denver','SUMMER_DAY','ARTS','https://studio.example/camps')`);
  const admin=await browser.newPage();
  try {
    await login(page,'parent','/c/denver/camps/grant-test');
    await page.getByRole('link',{name:'Manage this listing'}).click();
    await page.getByRole('checkbox',{name:/represent this program/}).check();
    await page.getByRole('button',{name:'Request listing access'}).click();
    await expect(page.getByText(/Your request is awaiting/)).toBeVisible();
    await login(admin,'admin','/admin/requests');
    const inbox = await admin.reload();
    expect(inbox?.headers()['referrer-policy']).toBe('same-origin');
    const request=admin.locator('form').filter({hasText:'Clay Mountain'});
    await request.getByLabel(/Official page/).fill('https://studio.example/team');
    await request.getByRole('checkbox').check();
    await request.getByText('Approve representative').click();
    await expect(request.getByText('Revoke access')).toBeVisible();
    await page.reload();
    await page.getByLabel(/What should change/).fill('For 2027, Glaze Week ends at noon.');
    await page.getByLabel(/Public source/).fill('https://studio.example/sessions');
    await page.getByRole('checkbox',{name:/represent this program/}).check();
    await page.getByRole('button',{name:'Submit update'}).click();
    await expect(page.getByText('Update sent for review.')).toBeVisible();
    await request.getByRole('checkbox').check();
    await request.getByText('Revoke access').click();
    await expect(admin.getByRole('heading', { name: 'Private requests' })).toBeVisible();
    await expect(request).toHaveCount(0);
    await admin.goto('/admin/changes?tab=corrections');
    await expect(admin.getByText(/Approved provider submission/)).toBeVisible();
    await page.reload();
    await expect(page.getByText('Request listing access')).toBeVisible();
  } finally {await admin.close();await db.query(`DELETE FROM "Camp" WHERE id='grant-test'`);}
});

test('a phone reviewer returns from camp data, protects later edits and corrects a stale registration year', async ({
  page,
}) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,city,"websiteUrl","communitySlug","campType",category,description)
   VALUES ('journal','journal','Gym Club','Denver','https://gym.example/','denver','SUMMER_DAY','OTHER','Old description');
   INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel","createdAt") VALUES
   ('journal-review','journal','https://gym.example/', '{
     "registrationOpenDate":{"old":null,"new":"2026-01-07","excerpt":"January 7, 2026","seasonWarning":"A linked calendar opens in 2026."},
     "description":{"old":"Old description","new":"Earlier suggestion"},
     "city":{"old":"Denver","new":"Aurora"}
    }',0.99,'fixture',now()-interval '60 days')`);
  try {
    await page.setViewportSize({ width: 360, height: 780 });
    await login(page, 'moderator', '/admin/changes');
    await page.locator('summary').filter({hasText:'Filter proposals'}).click();
    await page.getByRole('link', {name:'Past registration dates'}).click();
    // The same proposal can already be on the unfiltered page. Wait for
    // the filtered queue link so the review keeps the correct return URL.
    await expect(page).toHaveURL(/\/admin\/changes\?focus=past-registration$/);
    await page.locator('a[href^="/admin/changes/journal-review"][href*="focus=past-registration"]').first().click();
    await expect(page).toHaveURL(/journal-review/);
    const field = (key: string) => page.locator('[data-testid="review-field"][data-field="' + key + '"]');
    const date = field('registrationOpenDate');
    await expect(date).toContainText('A linked calendar opens in 2026.');
    await expect(date).toContainText('This date has passed');
    await expect(date).toContainText('was already past when this review was created');
    await expect(date.getByTestId('use-proposed')).toBeDisabled();
    await date.getByRole('checkbox', {name:/I checked that Jan 7, 2026/}).check();
    await date.getByTestId('use-proposed').click();
    await expect(date).toContainText('Checked 2026-01-07 against the provider for this season.');
    await field('description').getByTestId('use-proposed').click();
    await expect(page.getByText('2 of 3 decisions saved')).toBeVisible();
    await page.route('**/api/admin/camps/journal/crawl', route => {
      expect(route.request().postDataJSON().replaceReview).toMatchObject({ id: 'journal-review', expectedEventCount: 3 });
      return route.fulfill({ status: 503, json: { error: 'Provider unavailable' } });
    });
    page.once('dialog', (dialog) => dialog.accept());
    await button(page, 'Recrawl and replace if successful').click();
    await expect(page.getByText('Provider unavailable')).toBeVisible();
    await page.getByRole('link', { name: 'View camp data' }).click();
    await expect(page).toHaveURL(/admin\/camps\/journal$/);
    await expect(page.getByRole('heading', { name: /Gym Club/ }).first()).toBeVisible();
    await db.query(`UPDATE "Camp" SET name='Gym Club North', description='Latest description' WHERE id='journal';
    INSERT INTO "CampChangeLog"("campId","changedBy","fieldName") VALUES ('journal','admin','description'),('journal','admin','name')`);
    await page.goBack();
    await expect(page).toHaveURL(/journal-review/);
    await expect(page.getByRole('heading', { name: 'Gym Club North' })).toBeVisible();
    await expect(field('description')).toContainText('Latest description');
    await expect(field('description').getByTestId('use-proposed')).toHaveCount(0);
    await expect(page.getByText('2 of 3 decisions saved')).toBeVisible();
    await expect(button(page, 'Apply & Keep Reviewing')).toBeDisabled();
    await button(page, 'Keep all newer values (1)').click();
    await date.getByTestId('undo-decision').click();
    await date.getByTestId('edit-proposed-value').fill('2027-01-07');
    await date.getByRole('button', { name: 'Use correction' }).click();
    await field('city').getByTestId('keep-current').click();
    await expect(page.getByText('3 of 3 decisions saved')).toBeVisible();
    await page.reload();
    await expect(date).toContainText('Jan 7, 2027');
    await expect(date).toContainText('January 7, 2026');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // On a phone Ask CampFit waits in its small corner launcher. Nothing opens over the review.
    await expect(askLauncher(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('dialog', { name: 'Ask CampFit' })).toBeHidden();
    const bubble = (await askLauncher(page).boundingBox())!;
    expect(bubble.width * bubble.height).toBeLessThanOrEqual(72 * 72);
    await button(page, 'Apply & Resolve').click();
    await expect(page).toHaveURL(/\/admin\/changes\?focus=past-registration&page=1$/);
    const {
      rows: [camp],
    } = await db.query(
      `SELECT "registrationOpenDate"::text AS day,description,city,"fieldSources" FROM "Camp" WHERE id='journal'`,
    );
    expect(camp).toMatchObject({ day: '2027-01-07', city: 'Denver', description: 'Latest description' });
    expect(camp.fieldSources.registrationOpenDate).toMatchObject({
      excerpt: null,
      sourceUrl: null,
      correctedBy: 'moderator@campfit.test',
    });
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='journal'`);
  }
});

test('a late edit reopens the conflicting field with a one-step recovery and keeps unrelated decisions', async ({
  page,
}) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,city,"websiteUrl","communitySlug","campType",category,description)
   VALUES ('late','late','Late change','Denver','https://gym.example/','denver','SUMMER_DAY','OTHER','Old');
   INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel") VALUES
   ('late-review','late','https://gym.example/', '{"description":{"old":"Old","new":"New"},"city":{"old":"Denver","new":"Aurora"}}',0.91,'fixture')`);
  try {
    await login(page, 'admin', '/admin/changes/late-review');
    await page.locator('[data-field="description"]').getByTestId('use-proposed').click();
    await page.locator('[data-field="city"]').getByTestId('use-proposed').click();
    await expect(page.getByText('2 of 2 decisions saved')).toBeVisible();
    await db.query(`UPDATE "Camp" SET city='Golden' WHERE id='late';
    INSERT INTO "CampChangeLog"("campId","changedBy","fieldName") VALUES ('late','admin','city')`);
    await button(page, 'Apply & Resolve').click();
    await expect(button(page, 'Keep all newer values (1)')).toBeVisible();
    await expect(page.locator('[data-field="city"]')).toContainText('Golden');
    await button(page, 'Keep all newer values (1)').click();
    await button(page, 'Apply & Resolve').click();
    await expect(page).toHaveURL(/\/admin\/changes$/);
    expect((await db.query(`SELECT city,description FROM "Camp" WHERE id='late'`)).rows).toEqual([
      { city: 'Golden', description: 'New' },
    ]);
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='late'`);
  }
});

test('unreadable old evidence blocks only the cited suggestion before applying', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,city,"websiteUrl","communitySlug","campType",category,description)
   VALUES ('snapshot-old','snapshot-old','Missing page','Denver','https://gym.example/','denver','SUMMER_DAY','OTHER','Old');
   INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel","snapshotRef") VALUES
   ('old-review','snapshot-old','https://gym.example/', '{"description":{"old":"Old","new":"New","excerpt":"New"},"city":{"old":"Denver","new":"Aurora"}}',0.91,'fixture','invalid')`);
  try {
    await login(page, 'admin', '/admin/changes/old-review');
    const desc = page.locator('[data-field="description"]');
    await expect(desc).toContainText('quoted text can’t be checked');
    await expect(desc.getByTestId('use-proposed')).toBeDisabled();
    await desc.getByTestId('keep-current').click();
    await page.locator('[data-field="city"]').getByTestId('use-proposed').click();
    await button(page, 'Apply & Resolve').click();
    await expect(page).toHaveURL(/\/admin\/changes$/);
    expect((await db.query(`SELECT city,description FROM "Camp" WHERE id='snapshot-old'`)).rows[0]).toEqual({
      city: 'Aurora',
      description: 'Old',
    });
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='snapshot-old'`);
  }
});

test('the monitor separates protected legacy reviews from retryable failures on a phone', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "CrawlRun" (id,"campIds",status,"totalCamps","processedCamps","errorCount","completedAt","errorLog")
    VALUES ('protected-history',ARRAY['paint'],'FAILED',1,1,1,now(),$1)`, [JSON.stringify([
    { campId: 'paint', url: 'https://arts.example/paint', error: 'review-preserved: pending changes' },
  ])]);
  try {
    await page.setViewportSize({ width: 360, height: 780 });
    await login(page, 'moderator', '/admin/crawls?runId=protected-history');
    const run = page.locator('#protected-history');
    await expect(run.getByText('Preserved', { exact: true })).toBeVisible();
    await expect(run).not.toContainText(/failed before|1 error|review-preserved:/);
    await expect(run.getByRole('button', { name: /Retry/ })).toHaveCount(0);
    await expect(run.getByRole('link', { name: 'Check current review' })).toHaveAttribute('href', '/admin/changes?campId=paint');
    await page.getByRole('link', { name: /\d+ preserved reviews?$/ }).click();
    await expect(page.getByRole('combobox', { name: 'Crawl result' })).toHaveValue('REVIEW_PRESERVED');
    await expect(page.getByText(/0 failed · [1-9]\d* preserved/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Failed URL' })).toHaveCount(0);
    await page.goBack();
    await page.getByRole('link', { name: /\d+ failed crawls?$/ }).click();
    await expect(page.getByRole('combobox', { name: 'Crawl result' })).toHaveValue('FAILED');
    await expect(page.getByText(/\d+ failed · 0 preserved/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await db.query(`DELETE FROM "CrawlRun" WHERE id='protected-history'`);
  }
});

test('a family can watch an undated camp on a phone without saving it', async ({ page }) => {
  await page.setViewportSize({width:375,height:800});
  const db = getTestPool();
  try {
    await login(page,'parent','/c/denver');
    await page.getByTitle('Toggle filters').click();
    const dates = page.getByRole('combobox',{name:'Session dates'});
    await dates.selectOption('summer');
    await expect(page.locator('.camp-card').filter({hasText:'Clay Explorers'})).toHaveCount(0);
    await dates.selectOption('pending');
    await expect(page.getByRole('combobox',{name:'Summer week'})).toBeDisabled();
    await page.locator('.camp-card').filter({hasText:'Clay Explorers'}).getByRole('link',{name:/Follow for dates/}).click();
    await expect(page.getByRole('region',{name:'Schedule updates'})).toContainText('2027 schedule pending');
    await expect(page.getByRole('link',{name:'View sessions'})).toHaveCount(0);
    await page.getByRole('button',{name:'Notify me when dates are published'}).click();
    await page.getByRole('link',{name:/Following dates/}).click();
    await expect(page.getByRole('region',{name:'Following',exact:true})).toContainText('Clay Explorers · 2027 dates');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await db.query(`DELETE FROM "DirectoryFollow" WHERE "userId"='parent' AND filters->>'campId'='clay'`);
  }
});

test('a moved site flags old ages on a phone without offering approval or link replacement', async ({ page }) => {
  const db = getTestPool();
  const target = 'https://new-provider.example/programs/arts-and-ceramics-summer-camp';
  const proof = [
    { url: 'https://arts.example/previous', movedHost: 'new-provider.example', error: 'redirect', reviewOnly: true },
    { url: target, final: target, ref: 'capture', hash: 'a'.repeat(64), monitor: true,
      reviewOnly: true, providerAges: '6–14', scheduleYear: SUMMER_YEAR - 1 },
  ];
  try {
    await db.query(`INSERT INTO "Camp" (id,slug,name,"providerId","websiteUrl","communitySlug","campType",category,city)
      VALUES ('moved','moved','Ceramics','arts','https://arts.example/previous','denver','SUMMER_DAY','ARTS','Denver');
      INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge") VALUES ('moved','Ages 8-14',8,14);
      INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel")
      VALUES ('moved','https://arts.example/previous','{"city":{"old":"Denver","new":"Aurora"}}',0.8,'fixture')`);
    await db.query(`INSERT INTO "DateWatch"(camp,binding,kind,actor,proof)
      SELECT c.id,md5(jsonb_build_array(c."communitySlug",c."providerId",c.name,c.city,c.address,c."websiteUrl")::text),
        'check','fixture',$1 FROM "Camp" c WHERE c.id='moved'`, [JSON.stringify(proof)]);
    await page.setViewportSize({ width: 320, height: 800 });
    await login(page, 'moderator', '/admin/crawls/refresh');
    await openFindings(page);
    await page.getByRole('link', { name: 'Moved sites (1)' }).click();
    await expectMovedPrograms(page);
    await expect(page.getByText('Ages differ on the new site')).toBeVisible();
    const item = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Ceramics/ }) });
    await expect(item.getByText('Ages on CampFit 8–14 · Provider 6–14')).toBeVisible();
    await expect(item.getByText(new RegExp('still lists a ' + (SUMMER_YEAR - 1)))).toBeVisible();
    await expect(item.getByRole('link', { name: /Check new-provider/ })).toHaveAttribute('href', target);
    const review = item.getByRole('link', { name: 'Review evidence' });
    await expect(review).toHaveAttribute('href', /^\/admin\/changes\/[^/?]+\?campId=moved$/);
    await expect(item.getByRole('button', { name: /approve|as provider page|I checked/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const sessions = async () => (await db.query(`SELECT FROM "SurveyReviewSession" s JOIN "CampChangeProposal" p
      ON s."proposalId"=p.id WHERE p."campId"='moved'`)).rowCount;
    await review.hover();
    expect(await sessions()).toBe(0);
    await review.click();
    await expect(page.getByTestId('real-proposal-survey-workbench')).toBeVisible();
    expect(await sessions()).toBe(1);
    await page.goBack();
    await expectMovedPrograms(page);
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id='moved'`);
  }
});

test('refresh queue separates daily admin settings and local moderation', async ({ page }) => {
  await login(page,'moderator','/admin/crawls');
  const fixture = await getTestPool().query(`
    INSERT INTO "DateWatch"(camp,binding,kind,actor,proof)
    SELECT c.id,md5(jsonb_build_array(c."communitySlug",c."providerId",c.name,c.city,c.address,c."websiteUrl")::text),
      'check','fixture',jsonb_build_array(jsonb_build_object('url',c."websiteUrl",'error','network'))
    FROM "Camp" c WHERE c.id='clay' RETURNING id`);
  try {
    await page.locator('main').last().getByRole('link',{name:'Refresh queue',exact:true}).click();
    const nav = page.getByRole('navigation',{name:'Refresh filters'});
    await expect(nav.getByRole('link')).toHaveCount(3);
    if(process.env.CAMPFIT_AUDIT_IMAGES) {
      for(const width of [1280,320]) {
        await page.setViewportSize({width,height:850});
        await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),width===320);
        await page.screenshot({path:process.env.CAMPFIT_AUDIT_IMAGES+'/queue'+width+'.png'});
      }
    }
    await expect(nav.locator('a[aria-current="page"]')).not.toHaveText(/^0/);
    await nav.getByRole('link',{name:/Check now/}).click();
    await expect(page.getByRole('heading',{name:'Check now',exact:true})).toBeVisible();
    await nav.getByRole('link',{name:/In review/}).click();
    await expect(page.getByRole('heading',{name:'In review',exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:'Proposals over 30 days old'})).toHaveAttribute('href','/admin/changes?focus=older');
    await expectRefreshFilters(page, true);
    await page.setViewportSize({width:320,height:800});
    await openFindings(page);
    await page.getByRole('link',{name:/^Public without dates/}).click();
    await page.getByRole('link',{name:/^Review \d+ unreadable date source/}).click();
    await expect(page.getByRole('heading',{name:'Unreadable date sources',exact:true})).toBeVisible();
    const item=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:/Clay Explorers/})}).last();
    await item.locator('summary').click();
    await expect(item.getByText(/Connection failed/)).toBeVisible();
    await item.getByRole('button',{name:/I checked the page/}).click();
    await expect(item).toContainText('Staff page check');
    if (!(await item.getByRole('button',{name:'Undo page check'}).isVisible())) await item.locator('summary').click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await item.getByRole('button',{name:'Undo page check'}).click();
    await expect(item).not.toContainText('Staff page check');
    await openFindings(page);
    await page.getByRole('link',{name:/^Date leads/}).click();
    await expect(page.getByRole('heading',{name:'Date leads',exact:true})).toBeVisible();
  } finally {
    await getTestPool().query(`DELETE FROM "DateWatch" WHERE id=$1 OR (camp='clay' AND proof->0->>'observation'=$1::bigint::text)`,[fixture.rows[0].id]);
  }
  await openFindings(page);
  await page.getByRole('link',{name:/All active/}).click();
  await expect(page.getByRole('heading',{name:'All active',exact:true})).toBeVisible();
  await expect(page.locator('main')).toContainText('Clay Explorers');
  await expect(page.locator('main')).not.toContainText('Forest School');
  await expect(page.getByRole('link',{name:'Manage schedule'})).toHaveCount(0);
  await expect(page.getByRole('link',{name:/^Daily crawl batch|^Daily date checks/})).toHaveCount(0);
  await page.setViewportSize({width:320,height:800});
  const row=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:/Clay Explorers/})}).last();
  await row.locator('summary').click();
  await row.getByLabel('Schedule release').fill('2029-01-19');
  await row.getByRole('button',{name:'Set recheck'}).click();
  await expect(row.getByText(/Jan 19, 2029/).first()).toBeVisible();
  await expect(row.getByRole('button',{name:'Approve booking page'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if(!(await row.getByRole('button',{name:'Clear date'}).isVisible()))await row.locator('summary').click();
  await row.getByRole('button',{name:'Clear date'}).click();
  await expect(row.getByText(/Jan 19, 2029/)).toHaveCount(0);
});

test('local search and provider clicks count once per milestone and send no search text', async ({ page }) => {
  // Exercise the ordinary browser branch only on the isolated fixture origin.
  // Intercept every metric before it reaches a database or a third party.
  await page.addInitScript(() => {
    if (location.origin === 'http://127.0.0.1:3198') {
      Object.defineProperty(navigator, 'webdriver', {value:false});
    }
  });
  const events: string[] = [];
  const unexpected: string[] = [];
  await page.route('**/api/activity**', async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    const event = headers['x-campfit-action'];
    if (request.postData() || headers.cookie || headers.referer || new URL(request.url()).search) unexpected.push(event);
    events.push(event);
    await route.fulfill({status:204});
  });
  await page.goto('/c/denver');
  await expect.poll(() => events).toContain('directory');
  const search = page.getByLabel('Search camps', {exact:true});
  await search.fill('no such program');
  await expect.poll(() => events).toContain('search_empty');
  await search.fill('Printmaking');
  await expect.poll(() => events).toContain('search_results');
  await page.getByRole('heading',{name:'Printmaking',exact:true}).click();
  await expect.poll(() => events).toContain('detail');
  const provider = page.locator('[data-metric="provider_visit"]').first();
  await provider.evaluate(node => node.addEventListener('click', event => event.preventDefault()));
  await provider.click();
  await provider.click();
  await expect.poll(() => events.filter(e => e === 'provider_visit')).toHaveLength(2);
  expect(events.filter(e => e === 'search_provider')).toHaveLength(1);
  expect(events.filter(e => e === 'search_recovered')).toHaveLength(1);
  expect(events.filter(e => e === 'search_empty')).toHaveLength(1);
  expect(events.filter(e => e === 'search_results')).toHaveLength(1);
  await page.goBack();
  await expect(search).toHaveValue('Printmaking');
  await page.waitForTimeout(1150);
  expect(events.filter(e=>e==='search_results')).toHaveLength(1);
  expect(unexpected).toEqual([]);
});

test('history restores each list, keeps filters on reload and never puts the query in a link', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await page.goto('/c/denver');
  const search = page.getByLabel('Search camps',{exact:true});
  await page.getByLabel('Sort camps').selectOption('price');
  await search.fill('Clay Explorers');
  await page.getByTitle('Toggle filters').click();
  await page.getByLabel('Session dates').selectOption('pending');
  await page.getByRole('heading',{name:'Clay Explorers',exact:true}).click();
  await expect(page).toHaveURL(/\/c\/denver\/camps\/clay$/);
  await page.getByRole('link',{name:'Back to camps',exact:true}).click();
  await expect(page).toHaveURL(/\/c\/denver$/);
  await expect(search).toHaveValue('Clay Explorers');
  await expect(page.getByLabel('Sort camps')).toHaveValue('price');
  await expect(page.getByLabel('Session dates')).toHaveValue('pending');
  await expect(page.getByTitle('Toggle filters')).toHaveAttribute('aria-expanded','true');
  await page.goForward();
  await expect(page).toHaveURL(/\/c\/denver\/camps\/clay$/);
  await page.goBack();
  await expect(search).toHaveValue('Clay Explorers');
  await page.reload();
  await expect(page.getByLabel('Sort camps')).toHaveValue('price');
  await expect(page.getByLabel('Session dates')).toHaveValue('pending');
  await page.goto('/c/boulder');
  await expect(search).toHaveValue('');
  await expect(page.getByLabel('Sort camps')).toHaveValue('default');
  await expect(page.getByLabel('Session dates')).toHaveValue('');
});

test('a phone moderator opens a proposal directly and can jump to a missing field', async ({ page }) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category) VALUES
    ('compact-studio','compact-studio','Studio Art','https://compact-studio.example/','denver','SUMMER_DAY','ARTS'),
    ('compact-robot','compact-robot','Robotics Club','https://compact-robot.example/','denver','SUMMER_DAY','STEM');
    INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel") VALUES
    ('compact-studio-review','compact-studio','https://compact-studio.example/', '{"description":{"old":null,"new":"Learn to draw."}}',0.9,'fixture')`);
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    await login(page, 'moderator', '/admin/camps');
    const list = page.getByRole('list', { name: 'Camp records' });
    const record = list.getByRole('listitem').filter({ hasText: 'Studio Art' });
    const details = record.getByRole('button', { name: 'Details for Studio Art' });
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(record.getByText('Missing fields')).toBeHidden();
    await expect(list).not.toContainText('Forest School');
    const review = record.getByRole('link', { name: 'Review proposal for Studio Art' });
    await expect(review).toHaveAttribute('href', '/admin/changes/compact-studio-review?campId=compact-studio');
    await details.click();
    await expect(record.getByRole('button', { name: /Recrawl/ })).toHaveCount(0);
    await expect(record.getByRole('link', { name: 'Upcoming dates' })).toHaveAttribute(
      'href',
      '/admin/camps/compact-studio#schedules',
    );
    await expect(record.getByRole('link', { name: 'Price' })).toHaveAttribute(
      'href',
      '/admin/camps/compact-studio#pricing',
    );
    const other = list.getByRole('listitem').filter({ hasText: 'Robotics Club' });
    await expect(other.getByRole('link', { name: /Add dates/ })).toHaveAttribute(
      'href',
      '/admin/camps/compact-robot#schedules',
    );
    await other.getByRole('button', { name: /Details/ }).click();
    await expect(other.getByRole('button', { name: /Recrawl/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    const search = page.getByPlaceholder('Camp or URL');
    await search.fill('Studio Art');
    await record.getByRole('link', { name: 'Neighborhood' }).click();
    await expect(page).toHaveURL(/compact-studio#camp-neighborhood$/);
    await expect(page.locator('#camp-neighborhood')).toBeFocused();
    await expect(page.locator('#camp-neighborhood')).toBeInViewport();
    await page.goBack();
    await expect(search).toHaveValue('Studio Art');
    await review.click();
    await expect(page).toHaveURL(/\/admin\/changes\/compact-studio-review\?campId=compact-studio$/);
    await expect(page.getByRole('navigation', { name: 'Review navigation' })).toContainText('1 of 1');
  } finally {
    await db.query(`DELETE FROM "Camp" WHERE id IN ('compact-studio','compact-robot')`);
  }
});

test('a moderator returns to the filtered camp list without persisting their search in the URL', async ({page}) => {
  await login(page,'moderator','/admin/camps');
  const search = page.getByPlaceholder('Camp or URL');
  await search.fill('clay');
  await page.getByRole('link',{name:'Clay Explorers',exact:true}).first().click();
  await expect(page).toHaveURL(/\/admin\/camps\/clay$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/camps$/);
  await expect(search).toHaveValue('clay');
});

test('mobile shortcuts keep separate searches for Camps and Calendar in the current community', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await page.goto('/c/denver');
  const shortcuts = page.getByRole('navigation',{name:'Family shortcuts'});
  const camps = page.getByLabel('Search camps',{exact:true});
  const calendar = page.getByLabel('Find a camp on the calendar');
  await camps.fill('clay');
  await page.getByLabel('Sort camps').selectOption('price');
  await shortcuts.getByRole('link',{name:'Calendar'}).click();
  await expect(calendar).toHaveValue('');
  await calendar.fill('art');
  await shortcuts.getByRole('link',{name:'Explore'}).click();
  await expect(camps).toHaveValue('clay');
  await expect(page.getByLabel('Sort camps')).toHaveValue('price');
  await camps.fill('soccer');
  await shortcuts.getByRole('link',{name:'Calendar'}).click();
  await expect(calendar).toHaveValue('art');
  await page.goBack();
  await expect(camps).toHaveValue('soccer');
  await page.goBack();
  await expect(calendar).toHaveValue('art');
  await page.goBack();
  await expect(camps).toHaveValue('clay');
});

test('venue city narrows the area on mobile and survives a trip to a camp', async ({page}) => {
  const db = getTestPool();
  const cleanup = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'venue-test-%'`);
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,neighborhood,"campType",category)
      VALUES ('venue-test-west','venue-test-west','Bird Camp','denver','Brighton','Barr Lake','SUMMER_DAY','NATURE'),
             ('venue-test-east','venue-test-east','Mountain Camp','denver','Golden','','SUMMER_DAY','NATURE')`);
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate") VALUES
      ('venue-test-west','Birds',$1,$2),('venue-test-east','Hike',$1,$2)`,[SUMMER_WEEKS[2].start,SUMMER_WEEKS[2].end]);
    await page.setViewportSize({width:375,height:812});
    await page.goto('/');
    const citySearch = page.getByLabel('Search your city');
    await citySearch.fill('Brigh');
    await expect(page.getByRole('link',{name:'All camps in Brighton'})).toHaveAttribute('href','/c/colorado?city=Brighton');
    await page.getByLabel('Search your city').fill('  brighton ');
    await page.getByRole('link',{name:'All camps in Brighton'}).click();
    await expect(page).toHaveURL(/\/c\/colorado\?city=Brighton$/);
    await expect(page.locator('.camp-card')).toHaveCount(1);
    await expect(page.getByRole('heading',{name:'Bird Camp'})).toBeInViewport();
    await page.goto('/c/denver?city=Brighton');
    await expect(page).toHaveURL(/\/c\/denver\?city=Brighton$/);
    const place=page.getByLabel('City or neighborhood');
    await expect(place).toHaveValue('Brighton');
    await expect(page.locator('.camp-card')).toHaveCount(1);
    await expect(page.locator('.camp-card')).toContainText('Brighton · Barr Lake');
    await page.getByRole('heading',{name:'Bird Camp'}).click();
    await expect(page.getByText('Brighton · Barr Lake',{exact:true}).first()).toBeVisible();
    await page.getByRole('link',{name:'Back to camps'}).click();
    await expect(place).toHaveValue('Brighton');
    await page.getByLabel('Search camps',{exact:true}).fill('Mountain Camp');
    await button(page,'Try all cities').click();
    await expect(page.locator('.camp-card')).toContainText('Mountain Camp');
    await page.goto('/c/denver/calendar');
    await page.getByTitle('Toggle filters').click();
    await page.getByLabel('Calendar city').selectOption('Brighton');
    await expect(page.locator('.calendar-row')).toHaveCount(1);
    await expect(page.locator('.calendar-row')).toContainText('Brighton');
    await expect(page.getByRole('main')).not.toContainText('Mountain Camp');
    await db.query(`UPDATE "Camp" SET city='Estes Park' WHERE id='venue-test-east'`);
    await login(page,'moderator','/admin/camps?view=venues');
    await expect(page.getByRole('link',{name:'Mountain Camp',exact:true})).toBeVisible();
    await expect(page.getByText(/Outside the usual area · Denver list/).first()).toBeVisible();
    await expect(page.getByRole('link',{name:'Bird Camp',exact:true})).toHaveCount(0);
    // A listing with no address has its own filter, kept through search.
    const venueChecks=page.getByRole('navigation',{name:'Venue checks'});
    await venueChecks.getByRole('link',{name:/^No address/}).click();
    await expect(page).toHaveURL(/view=venues.*issue=missing|issue=missing.*view=venues/);
    await expect(page.getByRole('link',{name:'Bird Camp',exact:true})).toBeVisible();
    await expect(page.getByText('No address',{exact:true}).first()).toBeVisible();
    await venueChecks.getByRole('link',{name:/^To check/}).click();
    await expect(page.getByRole('link',{name:'Bird Camp',exact:true})).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test('a venue outside the area stays searchable by city and provider without misleading area examples', async ({page}) => {
  const db = getTestPool();
  const cleanup = () => db.query(`DELETE FROM "Camp" WHERE id LIKE 'provider-search-%'`);
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"organizationName","communitySlug",city,neighborhood,"campType",category)
      VALUES ('provider-search-away','provider-search-away','Forest Week','Longs Peak Club','denver','Estes Park','','SUMMER_DAY','NATURE'),
             ('provider-search-old','provider-search-old','Trail Week',NULL,'denver','Oldtown','Outside of Oldtown','SUMMER_DAY','NATURE')`);
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
      VALUES ('provider-search-away','Forest Week',$1,$2)`,[SUMMER_WEEKS[2].start,SUMMER_WEEKS[2].end]);
    await page.setViewportSize({width:375,height:812});
    await page.goto('/');
    await expect(page.locator('a.city-picker-card[href="/c/denver"]')).not.toContainText('Estes Park');
    const citySearch = page.getByLabel('Search your city');
    await citySearch.fill('Oldtown');
    await expect(page.getByText(/No camps found for/)).toBeVisible();
    await citySearch.fill('Estes');
    await page.getByRole('link',{name:'All camps in Estes Park'}).click();
    await expect(page.locator('.camp-card')).toHaveCount(1);
    await expect(page.locator('.camp-card')).toContainText('Longs Peak Club');
    await page.getByRole('heading',{name:'Forest Week'}).click();
    await expect(page.getByText('Longs Peak Club',{exact:true}).first()).toBeInViewport();
    await page.goto('/c/denver/calendar');
    await page.getByLabel('Find a camp on the calendar').fill('longs peak club');
    await expect(page.locator('.calendar-row')).toHaveCount(1);
    await expect(page.locator('.calendar-row')).toContainText('Longs Peak Club');
    await expect(page.getByRole('link',{name:'Forest Week',exact:true})).toBeInViewport();
  } finally {
    await cleanup();
  }
});

test('families collapse the full search panel and keep selections through Back', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  for (const path of ['/c/denver','/c/colorado','/c/denver/calendar','/c/colorado/calendar']) {
    await page.goto(path);
    const toggle = page.getByTitle('Toggle filters');
    const week = page.getByLabel('Summer week', {exact:true});
    const search = page.getByRole('searchbox');
    await expect(week).toBeHidden();
    await expect(search).toBeVisible();
    await search.fill('Printmaking');
    await toggle.click();
    await week.selectOption('2027-06-07');
    await button(page,'Show 1 camp').click();
    await expect(week).toBeHidden();
    await expect(search).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect(toggle).toContainText('Printmaking');
    await expect(toggle).toContainText('Jun 7-11');
    await expect(toggle).toHaveAttribute('aria-expanded','false');
    await page.locator('.camp-card, .calendar-row').first().getByRole('link').first().click();
    await expect(page).toHaveURL(/camps\/print/);
    await page.goBack();
    await expect(toggle).toContainText('Printmaking');
    await toggle.click();
    await expect(search).toHaveValue('Printmaking');
    await expect(week).toHaveValue('2027-06-07');
    await search.press('Escape');
    await expect(search).toBeHidden();
    await expect(toggle).toBeFocused();
    await button(page,'Clear all filters').click();
    await expect(search).toHaveValue('');
    await expect(toggle).toHaveText('Filters');
  }
});

test('Colorado keeps matching cities and weeks across directories, calendars and Back', async ({page}) => {
  const db=getTestPool();
  const cleanup=()=>db.query(`DELETE FROM "Camp" WHERE id LIKE 'co-place-%'`);
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,"campType",category)
      VALUES ('co-place-a','co-place-a','Pine Owls','denver','Superior','SUMMER_DAY','NATURE'),
             ('co-place-b','co-place-b','Pine Hikes','boulder','Boulder','SUMMER_DAY','NATURE')`);
    await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
      SELECT id,name,$1,$2 FROM "Camp" WHERE id LIKE 'co-place-%'`,[SUMMER_WEEKS[2].start,SUMMER_WEEKS[2].end]);
    await page.setViewportSize({width:375,height:812});
    await page.goto('/c/colorado?city=Superior');
    const list = await page.locator('script[type="application/ld+json"]').evaluateAll(scripts =>
      scripts.map(s=>JSON.parse(s.textContent!)).find(item=>item['@type']==='ItemList'));
    expect(list.itemListElement.map((item:{name:string})=>item.name)).toContain('Pine Owls');
    expect(list.itemListElement.map((item:{name:string})=>item.name)).not.toContain('Pine Hikes');
    await page.getByTitle('Toggle filters').click();
    await page.getByLabel('Add city',{exact:true}).selectOption('Boulder');
    await page.getByLabel('Add area',{exact:true}).selectOption('boulder');
    await page.getByLabel('Search camps',{exact:true}).fill('Pine');
    await page.getByLabel('Summer week',{exact:true}).selectOption(SUMMER_WEEKS[2].start);
    await expect(page.locator('.camp-card')).toHaveCount(2);
    await button(page,'Remember on this device').click();
    await expect(page.getByText('Places saved on this device.')).toBeVisible();
    await page.getByRole('link',{name:'Summer calendar',exact:true}).first().click();
    await expect(page.locator('.calendar-row')).toHaveCount(2);
    await expect(page.getByLabel('Search camps',{exact:true})).toHaveValue('Pine');
    await expect(page.getByLabel('Summer week',{exact:true})).toHaveValue(SUMMER_WEEKS[2].start);
    expect(page.url()).not.toContain('Pine');
    await page.getByRole('link',{name:'Pine Owls',exact:true}).click();
    await expect(page).toHaveURL(/\/c\/denver\/camps\/co-place-a$/);
    await page.getByRole('link',{name:'Back to calendar'}).click();
    await expect(page.locator('.calendar-row')).toHaveCount(2);
    await page.goto('/c/colorado');
    await page.getByTitle('Toggle filters').click();
    await button(page,'Use my areas').click();
    await expect(button(page,'Remove Superior')).toBeVisible();
    await button(page,'Forget my areas').click();
    await expect(button(page,'Use my areas')).toHaveCount(0);
    await page.getByLabel('Search camps',{exact:true}).fill('Pine');
    for (const name of ['Pine Owls','Pine Hikes']) {
      await page.locator('.camp-card').filter({hasText:name}).getByRole('button',{name:'Compare',exact:true}).click();
    }
    await button(page,'Compare selected camps').click();
    for (const href of ['/c/denver/camps/co-place-a','/c/boulder/camps/co-place-b']) {
      await expect(page.locator('table a[href="'+href+'"]').first()).toBeAttached();
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  } finally { await cleanup(); }
});

test('a Colorado follow reopens filters and points to a new session in the original area', async ({page}) => {
  const db = getTestPool();
  const cleanup = async () => {
    await db.query(`DELETE FROM "DirectoryFollow" WHERE "userId"='parent' AND "communitySlug"='colorado'`);
    await db.query(`DELETE FROM "Camp" WHERE id='co-inbox'`);
  };
  await cleanup();
  try {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug",city,"campType",category)
      VALUES ('co-inbox','co-inbox','Spring Trail','denver','Superior','SUMMER_DAY','NATURE')`);
    await login(page,'parent','/c/colorado?city=Superior');
    await page.getByTitle('Toggle filters').click();
    await button(page,'Day camps').click();
    await button(page,'Follow these filters').click();
    const saved = page.getByRole('link',{name:'Following · View in Saved'});
    await expect(saved).toBeVisible();
    await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
      VALUES ('co-session','co-inbox','Trail week',$1,$2)`,[SUMMER_WEEKS[3].start,SUMMER_WEEKS[3].end]);
    await saved.click();
    const panel=page.getByRole('region',{name:'Following',exact:true});
    await expect(panel.getByRole('link',{name:'Spring Trail'})).toHaveAttribute('href','/c/denver/camps/co-inbox#session-co-session');
    await panel.getByRole('button',{name:'Mark matches as seen'}).click();
    await expect(panel.getByText(/0 new · 1 matching/)).toBeVisible();
    await panel.getByRole('link',{name:'Colorado',exact:true}).click();
    await page.getByTitle('Toggle filters').click();
    await expect(button(page,'Day camps')).toHaveAttribute('aria-pressed','true');
    await expect(button(page,'Remove Superior')).toBeVisible();
    await expect(saved).toBeVisible();
  } finally { await cleanup(); }
});

test('moderator checks a provider, returns from the editor, corrects, defers and hides only with evidence', async ({
  page,
}) => {
  const db = getTestPool();
  const ids = ['apple', 'berry', 'cherry', 'date'];
  await db.query(
    `INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,"directoryStatus")
    SELECT fruit,fruit,fruit||' camp','https://garden.example/summer','denver','SUMMER_DAY','ARTS','PUBLISHED' FROM unnest($1::text[]) fruit`,
    [ids],
  );
  await db.query(
    `INSERT INTO "CrawlRun" (id,"campIds",status,"errorLog") VALUES ('garden-run',$1,'FAILED',$2)`,
    [
      ids,
      JSON.stringify(
        ids.map((campId) => ({
          campId,
          url: 'https://garden.example/summer',
          error: 'traverse-recrawl:ambiguous-multi-item: page has 5 items and 0 name-matched',
        })),
      ),
    ],
  );
  try {
    await page.setViewportSize({ width: 320, height: 720 });
    await login(page, 'moderator', '/admin/source-checks');
    const main = page.locator('main').last();
    const queue = main.getByRole('region', { name: 'Camps to check' });
    const rows = queue.getByRole('listitem');
    const count = await rows.count();
    expect(count).toBeGreaterThanOrEqual(4);
    await expect(queue.getByRole('heading')).toHaveText(count + ' camps to check');
    const search = queue.getByRole('textbox', { name: 'Search source checks' });
    await search.fill('berry camp');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('No name match');
    await rows.getByRole('link').click();
    await expect(main.getByRole('heading', { name: 'berry camp' })).toBeVisible();
    await page.goBack();
    await expect(search).toHaveValue('berry camp');
    await queue.getByRole('button', { name: 'Clear search' }).click();
    await rows.filter({ hasText: 'apple camp' }).getByRole('link').click();
    const pager = main.getByRole('navigation', { name: 'Listing navigation' });
    await expect(pager).toContainText('Camp 1 of ' + count);
    await expect(pager.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await pager.getByRole('link', { name: 'Next' }).click();
    await expect(pager).toContainText('Camp 2 of ' + count);
    await pager.getByRole('link', { name: 'Previous' }).click();
    await expect(main.getByRole('link', { name: 'All checks' })).toHaveAttribute(
      'href',
      '/admin/source-checks',
    );
    await expect(main.getByRole('heading', { name: 'apple camp' })).toBeVisible();
    await main.getByRole('link', { name: 'All checks' }).click();
    await rows.last().getByRole('link').click();
    await expect(pager).toContainText('Camp ' + count + ' of ' + count);
    await expect(pager.getByRole('button', { name: 'Next' })).toBeDisabled();
    await main.getByRole('link', { name: 'All checks' }).click();
    await rows.filter({ hasText: 'apple camp' }).getByRole('link').click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const scene = main.locator('header [aria-hidden="true"] > svg').first();
    await expect(scene).toHaveCSS('animation-name', 'none');
    expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(main.getByText('Is this camp still offered?')).toBeVisible();
    await expect(main.getByText(/None of the 5/)).toBeVisible();
    await expect(main.getByRole('link', { name: 'Open provider' })).toHaveAttribute('target', '_blank');
    await crawlsStart(page);
    await page.route('**/api/admin/camps/apple/crawl', (route) => {
      expect(route.request().postDataJSON()).toEqual({
        failedRunId: 'garden-run',
        websiteUrl: 'https://garden.example/summer',
        fullRecrawl: true,
      });
      return route.fulfill(inLine('sample-run'));
    });
    await main.getByRole('button', { name: 'Recrawl now' }).click();
    await expect(main.getByRole('link', { name: 'Follow retry' })).toHaveAttribute(
      'href',
      '/admin/crawls?runId=sample-run',
    );
    await main.getByRole('link', { name: 'Edit camp' }).click();
    await main.getByRole('link', { name: 'Return to source check' }).click();
    await main.getByRole('button', { name: /Listing is correct/ }).click();
    await main.getByRole('checkbox').check();
    await main.getByRole('button', { name: 'Confirm and continue' }).click();
    await expect(main.getByRole('heading', { name: 'berry camp' })).toBeVisible();
    await main.getByRole('button', { name: /Details changed/ }).click();
    await main.getByLabel('Program name').fill('Summer berries');
    await expect(main.getByLabel('Heading on the provider’s page (optional)')).toHaveValue('');
    await main.getByLabel('Heading on the provider’s page (optional)').fill('Berry Patch Camp');
    await main.getByRole('button', { name: 'Save and continue' }).click();
    await expect(main.getByRole('heading', { name: 'cherry camp' })).toBeVisible();
    await main.getByRole('button', { name: /Check later/ }).click();
    await main.getByLabel(/What should we check/).fill('Check the June weeks.');
    await main.getByRole('button', { name: 'Schedule check' }).click();
    await expect(main.getByRole('heading', { name: 'date camp' })).toBeVisible();
    await main.getByRole('button', { name: /No longer offered/ }).click();
    await main.getByLabel(/What confirmed/).fill('Provider announced closure.');
    await main.getByRole('checkbox').check();
    await main.getByRole('button', { name: 'Return to drafts' }).click();
    await expect
      .poll(async () =>
        (
          await db.query(`SELECT outcome FROM "CampSourceDecision" WHERE run='garden-run' ORDER BY decided`)
        ).rows.map((r) => r.outcome),
      )
      .toEqual(['checked', 'corrected', 'later', 'hidden']);
    await page.reload();
    await main.getByText('Recent decisions').click();
    await expect(main.getByText('Check the June weeks.')).toBeVisible();
    await expect(main.getByText('Summer berries · Listing updated')).toBeVisible();
  } finally {
    await db.query(`DELETE FROM "CrawlRun" WHERE id='garden-run'`);
    await db.query(`DELETE FROM "Camp" WHERE id=ANY($1::text[])`, [ids]);
  }
});

test('staff flags hide private history and records outside a moderator’s scope', async ({page}) => {
  const db = getTestPool();
  await db.query(`INSERT INTO "ReviewFlag" (id,"entityType","entityId",comment,"createdBy")
    VALUES ('private-flag','PERSON','staff','Private note','admin'),
    ('forest-flag','CAMP','trees','Forest note','admin'),
    ('orphan-flag','CAMP','absent','Orphan note','admin')`);
  try {
    await login(page, 'moderator', '/admin/flags');
    await expect(page.getByText('Check closing date')).toBeVisible();
    await expect(page.getByText(/Private note|Forest note|Orphan note/)).toHaveCount(0);
    await expect(page.getByRole('link', {name:'Verification history'})).toHaveCount(0);
    await page.goto('/admin/flags?view=history');
    await expect(page).toHaveURL(/\/admin\/flags$/);
    await expect(page.getByText('Legacy attestations')).toHaveCount(0);
    for (const id of ['private-flag', 'forest-flag', 'orphan-flag']) {
      const response = await page.request.patch('/api/admin/flags/' + id, {data:{action:'resolve'}});
      expect(response.status()).toBe(403);
    }
  } finally {
    await db.query(`DELETE FROM "ReviewFlag" WHERE id IN ('private-flag','forest-flag','orphan-flag')`);
  }
});

test('compact staff and discovery lists restore search and keep terms visible on a phone', async ({page}) => {
  await page.setViewportSize({width:320,height:720});
  await login(page, 'admin', '/admin/staff');
  await page.getByLabel('Search staff').fill('Taylor');
  await page.getByRole('link', {name:/Alex Taylor/}).click();
  await expect(page.getByRole('link', {name:'Back to camp staff'})).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Search staff')).toHaveValue('Taylor');
  const db = getTestPool();
  try {
    await db.query(`INSERT INTO "AggregatorSource" (id,name,url,"communitySlug")
      VALUES ('mobile-source','Boulder Guide','https://mobile.example/summer','boulder')`);
    await page.goto('/admin/discovery');
    await page.getByLabel('Search sources').fill('Boulder');
    const row = page.getByRole('link', { name: /Boulder Guide/ });
    await expect(row.getByText('ToS review required')).toBeVisible();
    await expect(row.getByText('Registered', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /Denver Guide/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add source' }).click();
    await expect(page.getByLabel('Max depth')).toBeVisible();
    await page.getByRole('button', { name: 'Close registration' }).click();
    await expect(page.getByLabel('Search sources')).toHaveValue('Boulder');
  } finally {
    await db.query(`DELETE FROM "AggregatorSource" WHERE id='mobile-source'`);
  }
});


test('a moderator can inspect both Denver schedules on a phone after a mismatch', async ({ page }) => {
  test.skip(SUMMER_YEAR !== 2027, 'The two provider schedules are specific to 2027.');
  const db = getTestPool();
  const url = 'https://curiousjane.fun/colorado/';
  const campId = 'denver-venues';
  const error = 'traverse-recrawl:program-mismatch: sessions 11/1/0/0';
  try {
    await db.query(`INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,"directoryStatus")
      VALUES ($1,'curious-jane','Curious Jane',$2,'denver','SUMMER_DAY','ARTS','PUBLISHED')`, [campId, url]);
    await db.query(`INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate")
      VALUES ($1,'Arise Church','2027-07-06','2027-07-09')`, [campId]);
    await db.query(`INSERT INTO "CrawlRun" (id,"campIds",status,"errorLog") VALUES ('venue-check',$1,'FAILED',$2)`,
      [[campId], JSON.stringify([{ campId, url, error }])]);
    await page.setViewportSize({ width: 320, height: 720 });
    await login(page, 'moderator', '/admin/source-checks?campId=' + campId);
    const main = page.locator('main').last();
    await expect(main.getByRole('link', { name: 'Montessori School of Denver' })).toHaveAttribute(
      'href', 'https://curiousjane.fun/camp/locations/msd-summer-camp/',
    );
    await expect(main.getByRole('link', { name: 'Arise Church' })).toHaveAttribute(
      'href', 'https://curiousjane.fun/camp/locations/camp-arise-church-2027',
    );
    await expect(main.getByRole('button', { name: 'Check dates without AI' })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    // A failed capture can be retried without accepting a schedule difference.
    await db.query(`UPDATE "CrawlRun" SET "errorLog"=$1 WHERE id='venue-check'`, [
      JSON.stringify([{ campId, url, error: 'http-error: HTTP 206. Partial schedule response.' }]),
    ]);
    await page.reload();
    await expect(main.getByText('Partial response', { exact: true }).first()).toBeVisible();
    await expect(main.getByText(/HTTP 206/)).toBeVisible();
    await expect(main.getByRole('button', { name: 'Check dates without AI' })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    await db.query(`DELETE FROM "CrawlRun" WHERE id='venue-check'`);
    await db.query(`DELETE FROM "Camp" WHERE id=$1`, [campId]);
  }
});

test('older proposals distinguish an unavailable capture from a missing reference on a phone', async ({page}) => {
  const db=getTestPool();
  await db.query(`INSERT INTO "CampChangeProposal"
    (id,"campId","sourceUrl","proposedChanges","overallConfidence","createdAt","snapshotRef","snapshotBodyHash") VALUES
    ('old-unavailable','clay','https://old.example/clay','{"city":{"old":"Denver","new":"Aurora"}}',0.6,
      now()-interval '40 days','broken-ref','abc'),
    ('old-missing','paint','https://arts.example/paint','{"city":{"old":"Denver","new":"Aurora"}}',0.6,
      now()-interval '40 days',null,null)`);
  try {
    await page.setViewportSize({width:320,height:800});
    await login(page,'moderator','/admin/changes?focus=older');
    const main = page.locator('main').last();
    await expect(main.getByText('Saved page unavailable')).toBeVisible();
    await expect(main.locator('a[href*="old-missing"]').getByText('No saved page',{exact:true})).toBeVisible();
    await expect(main.getByText('Compare the original and current links')).toBeVisible();
    await expect(main.getByText('Forest School')).toHaveCount(0);
    await main.locator('a[href*="old-unavailable"]').click();
    await expect(main.getByRole('link',{name:'Original old.example/clay'})).toBeVisible();
    await expect(main.getByRole('link',{name:'Current arts.example/clay'})).toBeVisible();
    await main.getByRole('link',{name:'Go to recrawl'}).click();
    await expect(main.getByRole('button',{name:'Recrawl',exact:true})).toBeInViewport();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    await db.query(`DELETE FROM "CampChangeProposal" WHERE id IN ('old-unavailable','old-missing')`);
  }
});
