import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ExtractionProvider, ProviderExtractionInput } from '@kontourai/traverse';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { programHeadingInput } from '@/lib/admin/camp-repository';
import { programMatchIssue } from '@/lib/admin/program-match-issue';
import { specialReader } from '@/lib/ingestion/fact-scope';
import { runTraverseRecrawlForCamp, staffHeading } from '@/lib/ingestion/traverse-recrawl-adapter';
import { createStubProvider, type StubProposalSpec } from '../fixtures/traverse/stub-provider';
import type { Camp } from '@/lib/types';

const url = 'https://avid4.com/day-camps/colorado/';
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
// The provider's page names two programs. Neither is the listing's name.
const specs: StubProposalSpec[] = [
  { fieldPath: 'items[0].name', candidateValue: 'Mountain Explorers Day Camp', needle: 'Mountain Explorers Day Camp' },
  { fieldPath: 'items[1].name', candidateValue: 'Junior Rangers Day Camp', needle: 'Junior Rangers Day Camp' },
  { fieldPath: 'items[0].pricing[0].amount', candidateValue: 425, needle: '$425 per week' },
  { fieldPath: 'items[0].pricing[0].unit', candidateValue: 'PER_WEEK', needle: '$425 per week' },
  { fieldPath: 'items[0].city', candidateValue: 'Boulder', needle: 'Boulder, Colorado' },
];
const listing = 'Avid4 Adventure Boulder';
const camp = (programHeading?: string | null) => ({
  id: 'camp-1', slug: 'avid4-boulder', name: listing, description: '', programHeading,
  campType: 'SUMMER_DAY', category: 'OTHER', campTypes: [], categories: [], websiteUrl: url,
  city: '', communitySlug: 'denver', neighborhood: '', address: '', registrationStatus: 'UNKNOWN',
  ageGroups: [], schedules: [], pricing: [],
}) as unknown as Camp;
function read(programHeading?: string | null, extra: Partial<Parameters<typeof runTraverseRecrawlForCamp>[0]> = {}) {
  const seen: ProviderExtractionInput[] = [];
  const stub = createStubProvider(specs, { model: 'stub-heading' });
  const provider: ExtractionProvider = { name: stub.name, extract: (input) => { seen.push(input); return stub.extract(input); } };
  return runTraverseRecrawlForCamp({
    campId: 'camp-1', websiteUrl: url, campName: listing, current: camp(programHeading), provider,
    store: createInMemorySnapshotStore(), mode: 'live-with-capture', fetchOptions, log: () => {}, ...extra,
  }).then((result) => ({ result, seen }));
}

it('refuses to guess a program when the listing name is not on the page', async () => {
  const { result } = await read();
  expect(result).toMatchObject({ ok: false, proposedChanges: {} });
  expect(result.error).toContain('page has 2 items and 0 name-matched');
  expect(programMatchIssue(result.error!).detail).toContain('save it under Details changed');
});

it('reads the program under the staff heading and keeps the listing name', async () => {
  const { result, seen } = await read('  Mountain Explorers Day Camp ', { sharedPage: true });
  expect(result).toMatchObject({ ok: true, matchedItemName: 'Mountain Explorers Day Camp', itemCount: 2 });
  expect(Object.keys(result.proposedChanges).sort()).toEqual(['city', 'pricing']);
  expect(result.operatorWarnings).toContain('Matched the provider heading “Mountain Explorers Day Camp” and kept the listing name.');
  // The model is told which heading to report on its own.
  expect(JSON.stringify(seen[0].fieldHints)).toContain('headed “Mountain Explorers Day Camp”');
});

it('fails with a controlled reason when the heading is not one program on the page', async () => {
  for (const heading of ['Explorers', 'Day Camps']) {
    const { result } = await read(heading);
    expect(result).toMatchObject({ ok: false, proposedChanges: {} });
    expect(result.error).toBe(`traverse-recrawl:ambiguous-multi-item: Expected one separate program headed “${heading}”. Check the program heading and link before retrying.`);
    expect(programMatchIssue(result.error!)).toMatchObject({ label: 'Heading not found' });
  }
});

it('never narrows a heading read to a few facts', async () => {
  await expect(read('Mountain Explorers Day Camp', { facts: ['pricing'] })).rejects.toThrow('Unsupported fact recheck scope');
  expect(specialReader({ websiteUrl: url, area: 'denver', slug: 'avid4-boulder', name: listing, heading: 'Mountain Explorers Day Camp' })).toBe(true);
  expect(specialReader({ websiteUrl: url, area: 'denver', slug: 'avid4-boulder', name: listing, heading: ' ' })).toBe(false);
});

it('accepts one printable heading and clears an empty one', () => {
  expect(programHeadingInput('  Summer Safari  ')).toBe('Summer Safari');
  expect(programHeadingInput('')).toBeNull();
  expect(programHeadingInput(null)).toBeNull();
  for (const bad of [7, 'x'.repeat(121), 'Camp\nOther', '—']) expect(programHeadingInput(bad)).toBeUndefined();
  expect(staffHeading(' — ')).toBeUndefined();
  expect(staffHeading(null)).toBeUndefined();
});
