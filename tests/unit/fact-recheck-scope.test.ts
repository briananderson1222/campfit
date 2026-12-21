import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExtractionProvider, ProviderExtractionInput } from '@kontourai/traverse';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { extractionRequest } from '@/lib/ingestion/traverse-pipeline';
import { CAMP_TARGET_SCHEMA } from '@/lib/ingestion/traverse-schema';
import { specialReader, supportedFacts } from '@/lib/ingestion/fact-scope';
import { runTraverseRecrawlForCamp } from '@/lib/ingestion/traverse-recrawl-adapter';
import type { TraverseCampFetchResult } from '@/lib/ingestion/traverse-pipeline';
import { recordCrawlAttempt } from '@/lib/ingestion/recrawl-freshness';
import { factRecheck, recheckedFacts, type CrawlRead } from '@/lib/admin/fact-rechecks';
import { factTargets, planSource, scheduledTarget } from '@/lib/admin/refresh-plan';
import { ageCheck } from '@/lib/ingestion/program-headings';
import { createStubProvider, type StubProposalSpec } from '../fixtures/traverse/stub-provider';
import type { Camp } from '@/lib/types';

const src = { key: 'c', name: 'Camp', url: 'https://camp.example/' };
const paths = (facts?: string[], catalog?: boolean) =>
  extractionRequest({ ...src, facts, catalog }, { extraFieldHints: { 'site-hint-0': 'x', 'items[].neighborhood': 'y' } });

describe('fact recheck schema', () => {
  it('sends only the due facts plus the matching context', () => {
    const { targetSchema, fieldHints } = paths(['pricing', 'schedules']);
    expect(targetSchema.map((f) => f.path)).toEqual([
      'items[].name',
      'items[].applicationUrl',
      'items[].schedules[].startDate',
      'items[].schedules[].endDate',
      'items[].schedules[].startTime',
      'items[].schedules[].endTime',
      'items[].pricing[].amount',
      'items[].pricing[].unit',
    ]);
    expect(fieldHints['site-hint-0']).toBe('x');
    expect(fieldHints['items[].neighborhood']).toBeUndefined();
    expect(Object.keys(fieldHints).every((k) => k.startsWith('site-hint-') || targetSchema.some((f) => f.path === k))).toBe(true);
    expect(paths(['description']).targetSchema.map((f) => f.path)).toEqual(['items[].name', 'items[].description', 'items[].applicationUrl']);
  });

  it('keeps full and catalog requests and refuses anything it cannot scope', () => {
    expect(paths().targetSchema).toBe(CAMP_TARGET_SCHEMA);
    expect(paths(undefined, true).targetSchema.some((f) => f.path === 'items[].registrationStatus')).toBe(true);
    for (const facts of [[], ['name'], ['city'], ['pricing', 'pricing']]) expect(() => paths(facts)).toThrow();
    expect(() => paths(['pricing'], true)).toThrow();
    expect(supportedFacts(['schedules', 'ageGroups'])).toEqual(['ageGroups', 'schedules']);
    expect(supportedFacts([...recheckedFacts])).toHaveLength(recheckedFacts.length);
  });
});

const html = fs.readFileSync(path.join(__dirname, '../fixtures/traverse/avid4-multi-item.html'), 'utf8');
const fetchOptions = {
  sleep: async () => {},
  egressResolver: async () => [{ address: '93.184.216.34', family: 4 }],
  egressResponseOracle: {
    responses: [
      { urlSuffix: '/robots.txt', body: 'User-agent: *\nDisallow:', headers: { 'content-type': 'text/plain' }, repeat: true },
      { body: html, headers: { 'content-type': 'text/html; charset=utf-8' }, repeat: true },
    ],
  },
} as never;
const specs: StubProposalSpec[] = [
  { fieldPath: 'items[0].name', candidateValue: 'Mountain Explorers Day Camp', needle: 'Mountain Explorers Day Camp' },
  { fieldPath: 'items[1].name', candidateValue: 'Junior Rangers Day Camp', needle: 'Junior Rangers Day Camp' },
  { fieldPath: 'items[0].pricing[0].amount', candidateValue: 425, needle: '$425 per week' },
  { fieldPath: 'items[0].pricing[0].unit', candidateValue: 'PER_WEEK', needle: '$425 per week' },
  { fieldPath: 'items[0].city', candidateValue: 'Boulder', needle: 'Boulder, Colorado' },
  { fieldPath: 'items[0].description', candidateValue: 'A week of hiking, climbing, and paddling.', needle: 'A week of hiking, climbing, and paddling' },
];
const camp = (over: Partial<Camp> = {}) => ({
  id: 'camp-1', slug: 'mountain-explorers-day-camp', name: 'Mountain Explorers Day Camp', description: '',
  campType: 'SUMMER_DAY', category: 'OTHER', campTypes: [], categories: [], websiteUrl: 'https://avid4.com/day-camps/colorado/',
  city: '', communitySlug: 'denver', neighborhood: '', address: '', registrationStatus: 'UNKNOWN',
  ageGroups: [], schedules: [], pricing: [], ...over,
}) as unknown as Camp;

function recording() {
  const seen: ProviderExtractionInput[] = [];
  const stub = createStubProvider(specs, { model: 'stub-facts' });
  const provider: ExtractionProvider = { name: stub.name, extract: (input) => { seen.push(input); return stub.extract(input); } };
  return { seen, provider };
}
const run = (provider: ExtractionProvider, extra: Partial<Parameters<typeof runTraverseRecrawlForCamp>[0]> = {}) =>
  runTraverseRecrawlForCamp({
    campId: 'camp-1', websiteUrl: 'https://avid4.com/day-camps/colorado/', campName: 'Mountain Explorers Day Camp',
    current: camp(), provider, store: createInMemorySnapshotStore(), mode: 'live-with-capture', fetchOptions, log: () => {},
    ...extra,
  });

describe('focused recheck read', () => {
  it('asks for and proposes only its facts, keeping their cited evidence', async () => {
    const { seen, provider } = recording();
    const result = await run(provider, { facts: ['pricing'] });
    expect(result.ok).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    for (const input of seen)
      expect(input.targetSchema.map((f) => f.path)).toEqual(['items[].name', 'items[].applicationUrl', 'items[].pricing[].amount', 'items[].pricing[].unit']);
    // The model volunteered a city and description. Neither is proposed.
    expect(Object.keys(result.proposedChanges)).toEqual(['pricing']);
    expect(result.proposedChanges.pricing.excerpt).toContain('$425 per week');
    expect(result.snapshot.ref).toBeTruthy();
    expect(result.snapshot.bodyHash).toBeTruthy();
    const raw = result.rawExtraction as { factScope?: string[]; proposals: { fieldPath: string; provenance: { excerpt: string } }[] };
    expect(raw.factScope).toEqual(['pricing']);
    expect(raw.proposals.some((p) => p.fieldPath.includes('pricing') && p.provenance.excerpt.includes('$425'))).toBe(true);
    expect(raw.proposals.some((p) => /city|description/.test(p.fieldPath))).toBe(false);
    expect(result.operatorWarnings?.some((w) => w.startsWith('Rechecked only pricing'))).toBe(true);
  });

  it('never proposes identity, even when the heading differs', async () => {
    const result = await run(createStubProvider(specs), {
      facts: ['description', 'pricing'],
      current: camp({ name: 'Mountain Explorers Day Camp', city: 'Denver' }),
    });
    expect(Object.keys(result.proposedChanges).sort()).toEqual(['description', 'pricing']);
    const full = await run(createStubProvider(specs));
    expect(Object.keys(full.proposedChanges)).toEqual(expect.arrayContaining(['city', 'description', 'pricing']));
  });

  it('still rejects an ambiguous match', async () => {
    const result = await run(createStubProvider(specs), { facts: ['pricing'], campName: 'Unrelated Camp', current: camp({ name: 'Unrelated Camp' }) });
    expect(result.ok).toBe(false);
    expect(result.proposedChanges).toEqual({});
  });

  it('never shares a cached page read across scopes', async () => {
    const { seen, provider } = recording();
    const pageCache = new Map<string, TraverseCampFetchResult>();
    const shared = { sharedPage: true, pageCache };
    await run(provider, { ...shared, facts: ['pricing'] });
    const afterFocused = seen.length;
    const full = await run(provider, shared);
    expect(seen.length).toBeGreaterThan(afterFocused);
    expect(Object.keys(full.proposedChanges)).toContain('city');
    const afterFull = seen.length;
    await run(provider, shared);
    expect(seen.length).toBe(afterFull);
    await run(provider, { ...shared, facts: ['pricing', 'schedules'] });
    expect(seen.length).toBeGreaterThan(afterFull);
  });

  it('refuses to broaden or combine scopes', async () => {
    await expect(run(createStubProvider(specs), { facts: ['pricing'], catalog: true })).rejects.toThrow();
    await expect(run(createStubProvider(specs), { facts: ['city'] })).rejects.toThrow();
    await expect(run(createStubProvider(specs), { facts: ['pricing'], askAgain: true })).rejects.toThrow();
  });
});

describe('focused read bookkeeping', () => {
  it('clears the page digest so the next routine read extracts', async () => {
    const calls: unknown[][] = [];
    const pool = { query: async (_sql: string, params: unknown[]) => { calls.push(params); return { rowCount: 1 }; } };
    await recordCrawlAttempt(pool as never, { campId: 'c', completed: true, clearExtractedDigest: true });
    await recordCrawlAttempt(pool as never, { campId: 'c', completed: true, extractedContentDigest: 'd' });
    // The last three say nothing about the camp's page: no page outcome, no registration seen, page not known unchanged.
    expect(calls[0]).toEqual([null, true, null, 'c', true, null, null, false]);
    expect(calls[1]).toEqual([null, true, 'd', 'c', false, null, null, false]);
  });
});

const day = 86400000;
const now = Date.parse('2026-12-16T18:00:00Z');
const url = 'https://camp.example/summer';
const ago = (n: number) => new Date(now - n * day).toISOString();
const full = (n: number): CrawlRead => ({ at: ago(n), status: 'no_changes', model: 'gpt', partial: false, url });
const ages = (n: number): CrawlRead => ({ at: ago(n), status: 'no_changes', model: ageCheck, partial: false, url });
const row = (extra: Record<string, unknown> = {}) => ({
  id: 'r', name: 'River', area: 'denver', slug: 'river', websiteUrl: url, draft: false, visible: true, named: true,
  valid: true, eligible: true, changed: false, dates: true, interest: false, pending: false, conflict: false,
  error: null, opens: null, completed: new Date(ago(1.5)), tried: new Date(ago(1.5)), ...extra,
});

it('spaces only successful routine reads for approved provider listings', () => {
  const managed = { managed: true, lastRead: { model: 'gpt', partial: false, run: 'read', url }, tried: new Date(ago(15)), completed: new Date(ago(15)) };
  const plan = (extra: Record<string,unknown>) => planSource(row({...managed,...extra}),now);
  expect(plan({})).toMatchObject({interval:28,due:false});
  expect(plan({lastRead:null})).toMatchObject({interval:14, due:true, delta:{state:'uncertain'}});
  expect(plan({websiteUrl:url + '/other'})).toMatchObject({interval:14, delta:{changed:['page']}, previousRun:'read', evidenceRun:null});
  expect(plan({evidenceChanged:true})).toMatchObject({interval:14, delta:{changed:['configuration']}});
  expect(plan({tried:new Date(ago(29)),completed:new Date(ago(29))}).due).toBe(true);
  expect(plan({interest:true}).interval).toBe(7);
  expect(plan({opens:new Date(now+day)}).interval).toBe(1);
  expect(plan({dates:false}).interval).toBe(7);
  expect(plan({tried:new Date(ago(5))}).interval).toBe(14);
  expect(plan({lastRead:{model:'gpt',partial:true}}).interval).toBe(14);
  expect(plan({pending:true}).due).toBe(false);
  expect(plan({changed:true}).interval).toBe(14);
});

describe('focused recheck planning', () => {
  it('narrows only a read that is due solely for expired facts', () => {
    const plan = planSource(row({ reads: [ages(1.5), full(20)] }), now);
    expect(plan.due).toBe(true);
    expect(plan.focus).toEqual(['description', 'pricing', 'registrationCloseDate', 'registrationOpenDate', 'registrationStatus', 'schedules']);
    expect(scheduledTarget(plan)).toMatchObject({ id: 'r', websiteUrl: url, facts: plan.focus });
    expect(factTargets([scheduledTarget(plan)]).get('r')).toEqual({ url, facts: plan.focus });
    // A routine read is due anyway: read everything.
    const routine = planSource(row({ reads: [ages(15), full(40)], tried: new Date(ago(15)), completed: new Date(ago(15)) }), now);
    expect(routine.due).toBe(true);
    expect(routine.focus).toBeNull();
    expect(scheduledTarget(routine)).not.toHaveProperty('facts');
    expect(factTargets([scheduledTarget(routine)]).size).toBe(0);
  });

  it('never brings a reviewed reader forward', () => {
    const lakewood = 'https://www.lakewood.org/Government/Departments/Community-Resources/Programs-and-Activities/Camps';
    expect(specialReader({ websiteUrl: lakewood, area: 'denver', slug: 'galaxy-5-6', name: 'Lakewood • Camp Galaxy' })).toBe(true);
    expect(specialReader({ websiteUrl: url, area: 'denver', slug: null, name: 'River' })).toBe(false);
    expect(specialReader({ websiteUrl: null, area: 'denver', slug: 'river', name: 'River' })).toBe(true);
    const plan = planSource(row({ websiteUrl: lakewood, slug: 'galaxy-5-6', name: 'Lakewood • Camp Galaxy',
      reads: [ages(1.5), { ...full(20), url: lakewood }] }), now);
    expect(plan).toMatchObject({ due: false, facts: null, focus: null });
  });

  it('never counts a focused read as a complete one', () => {
    const focused = (n: number, facts = [...recheckedFacts]): CrawlRead => ({ ...full(n), facts });
    const check = (reads: CrawlRead[]) => factRecheck({ reads, url, now, maxAge: 14 * day, reviews: [] });
    // Even a focused read that asked for every fact is not a full read.
    expect(check([ages(1.5), focused(20)])).toBeNull();
    // After the focused read, the next read is the routine full one.
    expect(check([focused(1.5, ['pricing']), ages(3), full(20)])).toBeNull();
    const after = planSource(row({ reads: [focused(1.5, ['pricing']), ages(3), full(20)] }), now);
    expect(after).toMatchObject({ due: false, focus: null, limited: null });
    expect(after.next).toBe(Date.parse(ago(1.5)) + 14 * day);
    expect(planSource(row({ lastRead: { model: 'gpt', partial: false, facts: ['pricing'] } }), now).limited)
      .toBe('Rechecked expired facts only');
  });
});
