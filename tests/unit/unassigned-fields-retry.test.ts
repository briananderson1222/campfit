import { expect, it } from 'vitest';
import type { ExtractionProvider } from '@kontourai/traverse';
import { createInMemorySnapshotStore, type FetchSourceOptions } from '@kontourai/traverse/fetch';
import type { EgressResponseOracle, EgressResolver } from '@/lib/security/egress-url-policy';
import { runTraverseFetchAndAssemble } from '@/lib/ingestion/traverse-pipeline';
import { MIXED_ITEM_MESSAGE } from '@/lib/ingestion/traverse-item-indices';

const html = `<html><body><main><h1>Larkspur Meadow Day Camp</h1><p>Week 1: June 14 - June 18, 2027</p><p>Held in Golden.</p></main></body></html>`;
const fetchOptions = {
  sleep: async () => {},
  egressResolver: (async () => [{ address: '93.184.216.34', family: 4 }]) as EgressResolver,
  egressResponseOracle: { responses: [
    { urlSuffix: '/robots.txt', body: 'User-agent: *\nDisallow:', headers: { 'content-type': 'text/plain' }, repeat: true },
    { body: html, headers: { 'content-type': 'text/html; charset=utf-8' }, repeat: true },
  ] } as EgressResponseOracle,
} as FetchSourceOptions;

const cite = (fieldPath: string, candidateValue: unknown, excerpt: string) => ({
  fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: 'provisional:0' }, extractor: 'scripted',
});
const tied = [
  cite('items[0].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
  cite('items[0].city', 'Golden', 'Held in Golden.'),
];
// The second field names no program: the whole answer is unusable.
const untied = [tied[0], cite('items[].city', 'Golden', 'Held in Golden.')];

function scripted(answers: unknown[][]) {
  let calls = 0;
  const provider = {
    name: 'scripted',
    async extract() {
      const proposals = answers[Math.min(calls, answers.length - 1)];
      calls++;
      return { proposals, raw: { response: '', model: 'scripted', tokensUsed: 100 } };
    },
  } as unknown as ExtractionProvider;
  return { provider, calls: () => calls };
}
const read = (provider: ExtractionProvider) =>
  runTraverseFetchAndAssemble(
    { key: 'camp-1', name: 'Larkspur Meadow Day Camp', url: 'https://larkspur.example.test/summer' },
    { provider, store: createInMemorySnapshotStore(), sink: async () => null, mode: 'live-with-capture', fetchOptions, log: () => {} },
  );

it('asks once more when the first answer leaves a field without a program, and uses a clean second answer', async () => {
  const model = scripted([untied, tied]);
  const result = await read(model.provider);
  expect(model.calls()).toBe(2);
  expect(result).toMatchObject({ ok: true, extractionError: null, providerCalls: 2, tokensUsed: 200 });
  expect(result.items).toHaveLength(1);
  expect(result.items[0]!.scalars.city?.candidateValue).toBe('Golden');
  expect(result.warnings).toContain('The first answer left fields without a program or row number. Asked once more and used the second answer.');
});

it('stops after one more ask, reports the failure as before, and counts both answers', async () => {
  const model = scripted([untied]);
  const result = await read(model.provider);
  expect(model.calls()).toBe(2);
  expect(result).toMatchObject({ ok: false, providerCalls: 2, tokensUsed: 200 });
  expect(result.extractionError).toBe(`traverse-recrawl:ambiguous-multi-item: ${MIXED_ITEM_MESSAGE}`);
  expect(result.items).toEqual([]);
});

it('does not ask again after a usable first answer', async () => {
  const model = scripted([tied, untied]);
  const result = await read(model.provider);
  expect(model.calls()).toBe(1);
  expect(result).toMatchObject({ ok: true, providerCalls: 1, tokensUsed: 100 });
});
