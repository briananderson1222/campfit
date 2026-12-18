import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { recordWaiting } from '@/lib/admin/record-work-repository';
import { getProviderPendingProposals, getPendingProviderChangeProposals } from '@/lib/admin/provider-repository';
import { getAdminCampPendingProposals } from '@/lib/admin/camp-repository';
import { campChangeItems, providerWorkItems, waitingItems } from '@/components/admin/record-work';

// Sign-in and the App Router are the only stubs. Everything else is real.
const access = vi.hoisted(() => ({ isAdmin: false }));
vi.mock('@/lib/admin/access', () => ({
  requireAdminAccess: async () => ({
    access: { isAdmin: access.isAdmin, communities: ['denver'], email: 'mod@campfit.test', userId: 'mod' },
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: (to: string) => { throw new Error('NEXT_REDIRECT ' + to); },
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => '/admin/camps/clay',
  useSearchParams: () => new URLSearchParams(),
}));

import ProviderDetailPage from '@/app/admin/providers/[providerId]/page';
import AdminCampDetailPage from '@/app/admin/camps/[campId]/page';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  access.isAdmin = false;
  await getTestPool().query('TRUNCATE "Provider","Camp","ReviewFlag","ProviderChangeProposal" CASCADE');
});

async function setup() {
  await getTestPool().query(`
    INSERT INTO "Provider" (id,slug,name,"websiteUrl",domain,"communitySlug") VALUES
      ('arts','arts','Maple Arts','https://arts.example','arts.example','denver');
    INSERT INTO "Camp" (id,slug,name,"providerId","campType",category,"websiteUrl","communitySlug") VALUES
      ('clay','clay','Clay Explorers','arts','SUMMER_DAY','ARTS','https://arts.example/clay','denver'),
      ('paint','paint','Watercolor Workshop','arts','SUMMER_DAY','ARTS','https://arts.example/paint','denver');
    INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges","overallConfidence","appliedFields","createdAt") VALUES
      ('clay-review','clay','https://arts.example/clay',
        '{"city":{"new":"Aurora","confidence":0.8},"description":{"new":"Wheel throwing."}}',0.8,'{city}','2026-12-01T18:00:00Z'),
      ('clay-done','clay','https://arts.example/clay','{"zip":{"new":"80202"}}',0.9,'{}','2026-11-01T18:00:00Z');
    UPDATE "CampChangeProposal" SET status='APPROVED' WHERE id='clay-done';
    INSERT INTO "ProviderChangeProposal" (id,"providerId","sourceUrl","proposedChanges","createdAt") VALUES
      ('arts-review','arts','https://arts.example','{"address":{"new":"123 Oak St"}}','2026-12-02T18:00:00Z');
    INSERT INTO "ReviewFlag" ("entityType","entityId",comment,"createdBy",status) VALUES
      ('CAMP','clay','Check weekend hours','staff','OPEN'),
      ('CAMP','clay','Old note','staff','RESOLVED'),
      ('CAMP','paint','Other camp','staff','OPEN'),
      ('PROVIDER','arts','Confirm the address','staff','OPEN'),
      ('PROVIDER','arts','Second look','staff','OPEN');
    INSERT INTO "CampReport" (id,"campId",type,description,status,"createdAt") VALUES
      ('r-new','clay','CAMP_CLOSED','The studio has closed.','PENDING','2026-12-05T18:00:00Z'),
      ('r-old','clay','WRONG_INFO','Wrong price on the page.','PENDING','2026-12-03T18:00:00Z'),
      ('r-done','clay','OTHER','Already handled by staff.','REVIEWED','2026-12-04T18:00:00Z'),
      ('r-other','paint','OTHER','About a different camp.','PENDING','2026-12-04T18:00:00Z');
  `);
}

it('counts only this record’s open flags and lists its pending corrections oldest first', async () => {
  await setup();
  const camp = await recordWaiting('CAMP', 'clay');
  expect(camp.flags).toBe(1);
  expect(camp.corrections.map((report) => [report.id, report.type, report.provider])).toEqual([
    ['r-old', 'WRONG_INFO', false],
    ['r-new', 'CAMP_CLOSED', false],
  ]);
  // A provider has flags of its own and never corrections, even with a camp of the same id.
  expect(await recordWaiting('PROVIDER', 'arts')).toEqual({ flags: 2, corrections: [] });
  expect(await recordWaiting('PROVIDER', 'clay')).toEqual({ flags: 0, corrections: [] });
  expect(await recordWaiting('CAMP', 'missing')).toEqual({ flags: 0, corrections: [] });

  expect(waitingItems('camp', camp)).toEqual([
    {
      key: 'correction-r-old',
      title: 'Correction',
      why: 'A family reported wrong information · Sent Dec 3, 2026',
      action: { label: 'Review correction', href: '/admin/changes?tab=corrections&report=r-old' },
    },
    {
      key: 'correction-r-new',
      title: 'Correction',
      why: 'A family reported the camp closed · Sent Dec 5, 2026',
      action: { label: 'Review correction', href: '/admin/changes?tab=corrections&report=r-new' },
    },
    {
      key: 'flags',
      title: 'Staff flags',
      why: '1 open flag on this camp',
      action: { label: 'See flags', href: '#flags' },
    },
  ]);
  expect(waitingItems('provider', { flags: 0, corrections: [] })).toEqual([]);
});

it('a provider page sends each pending change to the review that can open it', async () => {
  await setup();
  const [campChanges, providerChanges] = await Promise.all([
    getProviderPendingProposals('arts'),
    getPendingProviderChangeProposals('arts'),
  ]);
  const items = providerWorkItems({ id: 'arts', name: 'Maple Arts' }, campChanges, providerChanges);
  expect(items.map((item) => [item.title, item.action.label, item.action.href])).toEqual([
    ['Clay Explorers', 'Review camp changes', '/admin/changes/clay-review?providerId=arts'],
    ['Maple Arts', 'Review provider changes', '/admin/provider-changes/arts-review?providerId=arts'],
  ]);
  expect(items[0].why).toBe('Camp changes · 2 fields · Suggested Dec 1, 2026 · 80% crawler confidence');
  expect(items[1].why).toBe('Provider changes · Address · Suggested Dec 2, 2026');

  // The ids are not interchangeable: each is a row in its own table only.
  const pool = getTestPool();
  const inTable = async (table: string, id: string) =>
    (await pool.query(`SELECT 1 FROM "${table}" WHERE id=$1`, [id])).rowCount;
  expect(await inTable('CampChangeProposal', 'clay-review')).toBe(1);
  expect(await inTable('ProviderChangeProposal', 'clay-review')).toBe(0);
  expect(await inTable('ProviderChangeProposal', 'arts-review')).toBe(1);
  expect(await inTable('CampChangeProposal', 'arts-review')).toBe(0);
});

it('a camp page lists only its pending changes and what is left of each', async () => {
  await setup();
  const items = campChangeItems('clay', await getAdminCampPendingProposals('clay'));
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    why: '1 field to review · 1 already applied · Suggested Dec 1, 2026 · 80% crawler confidence',
    action: { label: 'Review camp changes', href: '/admin/changes/clay-review?campId=clay' },
  });
  expect(campChangeItems('paint', await getAdminCampPendingProposals('paint'))).toEqual([]);
});

// ── The pages themselves ────────────────────────────────────────────────────
// Both pages are async Server Components, called directly and rendered to
// static markup against the real database. Only sign-in and the router are
// stubbed.

function sectionOrder(html: string) {
  return [...html.matchAll(/<section id="([a-z-]+)" aria-labelledby="\1-heading"/g)].map((match) => match[1]);
}
function navOrder(html: string) {
  const nav = html.slice(html.indexOf('aria-label="Record sections"'));
  return [...nav.slice(0, nav.indexOf('</nav>')).matchAll(/href="#([a-z-]+)"/g)].map((match) => match[1]);
}
const params = <T,>(value: T) => Promise.resolve(value);

it('the provider page puts open work first and links each change to its own review', async () => {
  await setup();
  const html = renderToStaticMarkup(
    await ProviderDetailPage({ params: params({ providerId: 'arts' }), searchParams: params({}) }),
  );
  expect(navOrder(html)).toEqual(['open-work', 'details', 'camps', 'crawling', 'history']);
  expect(sectionOrder(html)).toEqual(['open-work', 'details', 'camps', 'crawling', 'history']);
  // The camp change used to point at the provider review, which cannot find it.
  expect(html).toContain('href="/admin/changes/clay-review?providerId=arts"');
  expect(html).not.toContain('/admin/provider-changes/clay-review');
  expect(html).toContain('href="/admin/provider-changes/arts-review?providerId=arts"');
  expect(html).toContain('2 open flags on this provider');
  expect(html).not.toContain('Nothing is waiting on you');
  expect(html).toContain('Open work<span class="rounded-full bg-pine-100 px-2 text-xs leading-5 tabular-nums text-pine-700">3<');
  expect(html).toContain('href="/admin/drafts?tab=history&amp;entity=arts"');
  expect(html).toContain('href="/admin/providers/arts?archived=1#camps"');
  expect(html).not.toContain('View as provider');
});

it('a provider with nothing pending says so instead of dropping the section', async () => {
  await setup();
  await getTestPool().query(
    `DELETE FROM "CampChangeProposal"; DELETE FROM "ProviderChangeProposal"; DELETE FROM "ReviewFlag"`,
  );
  access.isAdmin = true;
  const html = renderToStaticMarkup(
    await ProviderDetailPage({ params: params({ providerId: 'arts' }), searchParams: params({ archived: '1' }) }),
  );
  expect(sectionOrder(html)).toEqual(['open-work', 'details', 'camps', 'crawling', 'history']);
  expect(html).toContain('Nothing is waiting on you for this provider.');
  expect(html).toContain('View as provider');
  expect(html).toContain('View active camps');
  expect(html).toContain('No archived camps for this provider.');
});

it('the camp page uses the same sections and gathers what is waiting under open work', async () => {
  await setup();
  const html = renderToStaticMarkup(
    await AdminCampDetailPage({ params: params({ campId: 'clay' }), searchParams: params({ from: 'follow-up' }) }),
  );
  expect(navOrder(html)).toEqual(['open-work', 'details', 'sessions', 'crawling', 'history']);
  expect(sectionOrder(html)).toEqual(['open-work', 'details', 'sessions', 'crawling', 'history']);
  expect(html).toContain('Return to source check');
  expect(html).toContain('href="/admin/source-checks?campId=clay"');
  const openWork = html.slice(html.indexOf('<section id="open-work"'), html.indexOf('<section id="details"'));
  expect(openWork).toContain('href="/admin/changes/clay-review?campId=clay"');
  expect(openWork).toContain('href="/admin/changes?tab=corrections&amp;report=r-old"');
  expect(openWork).toContain('href="#flags"');
  // Other pages link to these anchors.
  expect(openWork).toContain('id="verification"');
  for (const id of ['camp-city', 'schedules', 'pricing', 'flags', 'camp-websiteUrl'])
    expect(html, id).toContain(`id="${id}"`);
  const history = html.slice(html.indexOf('<section id="history"'));
  expect(history).toContain('href="/admin/drafts?tab=history&amp;entity=clay"');
  expect(history).toContain('href="/admin/drafts?tab=duplicates&amp;q=Clay%20Explorers"');
  // A flag's note stays in the flags panel, where it is resolved.
  expect(openWork).not.toContain('Check weekend hours');
});

it('a camp with pending changes cannot be recrawled from its page until they are reviewed', async () => {
  await setup();
  const pending = renderToStaticMarkup(
    await AdminCampDetailPage({ params: params({ campId: 'clay' }), searchParams: params({}) }),
  );
  expect(pending).toContain('Review the pending changes under Open work before crawling again.');
  expect(pending).not.toContain('aria-label="Recrawl Clay Explorers"');
  expect(pending).toContain('Back to camps');
  const clear = renderToStaticMarkup(
    await AdminCampDetailPage({ params: params({ campId: 'paint' }), searchParams: params({}) }),
  );
  // The crawl is the page's main action, in the header above the sections.
  const header = clear.slice(0, clear.indexOf('aria-label="Record sections"'));
  expect(header).toContain('aria-label="Recrawl Watercolor Workshop"');
  expect(header).toContain('Crawl now');
  const crawling = clear.slice(clear.indexOf('<section id="crawling"'), clear.indexOf('<section id="history"'));
  expect(crawling).not.toContain('aria-label="Recrawl Watercolor Workshop"');
  expect(crawling).toContain('href="https://arts.example/paint"');
});
