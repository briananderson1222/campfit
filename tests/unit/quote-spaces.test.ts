import { expect, it } from 'vitest';
import { extract, type ExtractionProposal, type ExtractionProvider } from '@kontourai/traverse';
import { citingExactSpaces, hasOddSpaces, pageTextForQuote } from '@/lib/ingestion/quote-spaces';
import { fingerprintPreparedText } from '@/lib/ingestion/content-fingerprint';

const nb = ' ', narrow = ' ', zw = '​';

it('finds the page’s own text when only the kind of space differs', () => {
  const page = `**Week 1**${nb}-${nb} June 7-12${nb}\n**Week 2** - June 14-19\nCamp runs 9:00${narrow}a.m. to 4:00${narrow}p.m.\nSum${zw}mer Sa${zw}fari${zw}`;
  expect(pageTextForQuote(page, '**Week 1** - June 7-12')).toBe(`**Week 1**${nb}-${nb} June 7-12`);
  expect(pageTextForQuote(page, 'Camp runs 9:00 a.m. to 4:00 p.m.')).toBe(`Camp runs 9:00${narrow}a.m. to 4:00${narrow}p.m.`);
  // Hidden characters inside a word, and none left on the end of the quote.
  expect(pageTextForQuote(page, 'Summer Safari')).toBe(`Sum${zw}mer Sa${zw}fari`);
  // A quote that already carries the page's spacing still resolves to it.
  expect(pageTextForQuote(page, `June 7-12${nb}`)).toBe('June 7-12');
});

it('never matches different words, digits, punctuation or line breaks', () => {
  const page = `**Week 1**${nb}-${nb} June 7-12${nb}\n**Week 2** - June 14-19`;
  for (const quote of ['**Week 1** - June 7-13', '**Week 1** – June 7-12', 'Week 1 - June 7-12', '**Week 1** - June 7-12 **Week 2**',
    'June 7-12\n\n**Week 2**', 'week 1', '', '   ', 'x'.repeat(2001)])
    expect(pageTextForQuote(page, quote), JSON.stringify(quote)).toBeUndefined();
  // Regular-expression characters in a quote are literal.
  expect(pageTextForQuote('Fee: $295 (per week) [K-6]', 'Fee: $295 (per week) [K-6]')).toBe('Fee: $295 (per week) [K-6]');
  expect(pageTextForQuote('Fee: $295 per week', 'Fee: .295 per week')).toBeUndefined();
});

const html = `<main><h1>Summer Camp</h1>
  <p><strong>Week 1</strong>&nbsp;-&nbsp;June 7-12&nbsp;</p>
  <p><strong>Week 2</strong> - June 14-19</p>
  <p><strong>Cost:</strong>&nbsp;$295 per week</p></main>`;
// The model reads the page and quotes it with ordinary spaces.
const model = (seen: string[]): ExtractionProvider => ({
  name: 'stub-extraction-provider:spaces',
  async extract({ content }) {
    seen.push(content);
    const proposal = (fieldPath: string, candidateValue: unknown, excerpt: string) => ({
      fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: '' }, extractor: 'stub',
    }) as unknown as ExtractionProposal;
    return {
      proposals: [
        proposal('items[0].name', 'Summer Camp', 'Summer Camp'),
        proposal('items[0].schedules[0].startDate', '2027-06-07', '**Week 1** - June 7-12'),
        proposal('items[0].schedules[1].startDate', '2027-06-14', '**Week 2** - June 14-19'),
        proposal('items[0].pricing[0].amount', 295, '**Cost:** $295 per week'),
        proposal('items[0].description', 'Invented', 'A sentence the page never says'),
      ],
      raw: { model: 'spaces', response: '' },
    };
  },
});
const schema = [
  { path: 'items[].name', type: 'string' as const, description: 'name' },
  { path: 'items[].schedules[].startDate', type: 'string' as const, description: 'start' },
  { path: 'items[].pricing[].amount', type: 'number' as const, description: 'amount' },
  { path: 'items[].description', type: 'string' as const, description: 'description' },
];
const read = (provider: ExtractionProvider) =>
  extract({ content: html, contentType: 'html', targetSchema: schema, provider, sourceRef: 'https://camp.example/' });

it('keeps the first week and the price a strict citation check used to drop', async () => {
  const seen: string[] = [];
  const strict = await read(model(seen));
  expect(seen[0]).toContain(`**Week 1**${nb}-${nb}`);
  expect(strict.proposals.map(p => p.candidateValue)).toEqual(['Summer Camp', '2027-06-14']);
  expect((strict.warnings ?? []).filter(w => w.includes('excerpt not found in prepared content'))).toHaveLength(3);

  const repaired = await read(citingExactSpaces(model([])));
  expect(repaired.proposals.map(p => p.candidateValue)).toEqual(['Summer Camp', '2027-06-07', '2027-06-14', 295]);
  // Each citation is the page's exact text at its locator, spaces included.
  for (const proposal of repaired.proposals) {
    const [, start, end] = /^chars:(\d+)-(\d+)$/.exec(proposal.provenance.locator)!;
    expect(seen[0].slice(+start, +end)).toBe(proposal.provenance.excerpt);
  }
  expect(repaired.proposals[1].provenance.excerpt).toBe(`**Week 1**${nb}-${nb}June 7-12`);
  // An invented quote is still refused, and the repair is reported.
  expect((repaired.warnings ?? []).filter(w => w.includes('excerpt not found in prepared content'))).toHaveLength(1);
  expect((repaired.warnings ?? []).some(w => w.includes("cited the page's own text for 2 quote(s)"))).toBe(true);
});

it('leaves a provider’s name and batch support as they were', async () => {
  const plain = model([]);
  const wrapped = citingExactSpaces(plain);
  expect(wrapped.name).toBe(plain.name);
  expect(wrapped.extractBatch).toBeUndefined();
  const batch = citingExactSpaces({ ...plain, extractBatch: async (inputs) => [
    { status: 'fulfilled', value: await plain.extract(inputs[0]) }, { status: 'rejected', reason: new Error('no') }] });
  const [first, second] = await batch.extractBatch!([{ content: `**Week 1**${nb}-${nb}June 7-12`, contentType: 'text', targetSchema: schema }, { content: '', contentType: 'text', targetSchema: schema }]);
  expect(first.status === 'fulfilled' && first.value.proposals[1].provenance.excerpt).toBe(`**Week 1**${nb}-${nb}June 7-12`);
  expect(second.status).toBe('rejected');
});

it('reads a page with such spaces once more and leaves every other page’s fingerprint alone', () => {
  expect(hasOddSpaces('Week 1 - June 7-12\n\tindented')).toBe(false);
  for (const char of [nb, narrow, zw, '\u00ad', '\ufeff', '\u2009']) expect(hasOddSpaces('June' + char + '7'), JSON.stringify(char)).toBe(true);
  const request = { targetSchema: schema, provider: 'stub' };
  // Pinned: the fingerprint of an ordinary page must not move.
  expect(fingerprintPreparedText('Week 1 - June 7-12', request)).toBe('sha256:ad6dfa7436267be4d5303103d5c93e89a5e87056e38e059d02ce059b6c10cee3');
  expect(fingerprintPreparedText(`Week 1${nb}- June 7-12`, request)).not.toBe(fingerprintPreparedText('Week 1 - June 7-12', request));
});
