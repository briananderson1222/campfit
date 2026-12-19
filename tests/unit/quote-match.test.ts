import { expect, it } from 'vitest';
import { extract, type ExtractionProposal, type ExtractionProvider } from '@kontourai/traverse';
import { citingPageText, pageTextForQuote } from '@/lib/ingestion/quote-match';
import { fingerprintPreparedText } from '@/lib/ingestion/content-fingerprint';

const nb = ' ', narrow = ' ', zw = '​';
// Prepared text as page preparation writes it: bold, an escaped dash, a
// link, a heading, a list, and the page's own odd spaces.
const page = [
  '#### 2027 Summer Camp Dates',
  `**Week 1**${nb}-${nb} June 7-12${nb}`,
  '**Week 2** \\- June 14-19',
  `**Cost:**${nb}$295 per week`,
  `Camp runs 9:00${narrow}a.m. to 4:00${narrow}p.m.`,
  'Registration is open! [Register online](https://camp.example/register?a=1), or call us.',
  '- Ages _5 to 12_ in the camp_fees table',
  `Sum${zw}mer Sa${zw}fari`,
  'HOURS',
  '',
  '8:00am - 6:00pm',
].join('\n');

it('cites the page’s exact text for a quote that has its words but not its formatting', () => {
  const cases: Array<[string, string]> = [
    ['Week 1 - June 7-12', `**Week 1**${nb}-${nb} June 7-12`],
    ['Week 2 - June 14-19', '**Week 2** \\- June 14-19'],
    ['**Week 2** - June 14-19', '**Week 2** \\- June 14-19'],
    ['Cost: $295 per week', `**Cost:**${nb}$295 per week`],
    ['Camp runs 9:00 a.m. to 4:00 p.m.', `Camp runs 9:00${narrow}a.m. to 4:00${narrow}p.m.`],
    ['Registration is open! Register online, or call us.', 'Registration is open! [Register online](https://camp.example/register?a=1), or call us.'],
    ['Ages 5 to 12 in the camp_fees table', 'Ages _5 to 12_ in the camp_fees table'],
    ['Summer Safari', `Sum${zw}mer Sa${zw}fari`],
    ['HOURS 8:00am - 6:00pm', 'HOURS\n\n8:00am - 6:00pm'],
    ['2027 Summer Camp Dates', '2027 Summer Camp Dates'],
  ];
  for (const [quote, exact] of cases) {
    expect(pageTextForQuote(page, quote), quote).toBe(exact);
    expect(page, quote).toContain(exact);
  }
});

it('never matches different words, digits or punctuation, or a link’s address', () => {
  for (const quote of ['Week 2 - June 14-20', 'Week 2 – June 14-19', 'Week 2 June 14-19', 'Week 3 - June 14-19', 'Cost: $295 per day',
    'Cost $295 per week', 'Ages 5 to 12 in the campfees table', 'Register here', 'camp.example/register', 'week 2 - june 14-19', '', '  ', '**', '$5', 'x'.repeat(2001)])
    expect(pageTextForQuote(page, quote), JSON.stringify(quote)).toBeUndefined();
});

it('refuses words that appear in differently formatted copies, and accepts identical ones', () => {
  expect(pageTextForQuote('**Full day** $450\nFull day $450 (2026)', 'Full day $450')).toBeUndefined();
  expect(pageTextForQuote('**Full day** $450\nHalf day $250\n**Full day** $450', 'Full day $450')).toBe('**Full day** $450');
});

const html = `<main><h1>Summer Camp</h1>
  <p><strong>Week 1</strong>&nbsp;-&nbsp;June 7-12&nbsp;</p>
  <p><strong>Week 2</strong> - June 14-19</p>
  <p><strong>Cost:</strong>&nbsp;$295 per week</p></main>`;
// The model reads the prepared page and quotes its words, not its markup.
const model = (seen: string[]): ExtractionProvider => ({
  name: 'stub-extraction-provider:quotes',
  async extract({ content }) {
    seen.push(content);
    const proposal = (fieldPath: string, candidateValue: unknown, excerpt: string) => ({
      fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: '' }, extractor: 'stub',
    }) as unknown as ExtractionProposal;
    return {
      proposals: [
        proposal('items[0].name', 'Summer Camp', 'Summer Camp'),
        proposal('items[0].schedules[0].startDate', '2027-06-07', 'Week 1 - June 7-12'),
        proposal('items[0].schedules[1].startDate', '2027-06-14', 'Week 2 - June 14-19'),
        proposal('items[0].pricing[0].amount', 295, 'Cost: $295 per week'),
        proposal('items[0].description', 'Invented', 'A sentence the page never says'),
      ],
      raw: { model: 'quotes', response: '' },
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

it('keeps the weeks and the price that an exact citation check used to drop', async () => {
  const seen: string[] = [];
  const strict = await read(model(seen));
  expect(seen[0]).toContain(`**Week 1**${nb}-${nb}`);
  expect(strict.proposals.map(p => p.candidateValue)).toEqual(['Summer Camp']);
  expect((strict.warnings ?? []).filter(w => w.includes('excerpt not found in prepared content'))).toHaveLength(4);

  const repaired = await read(citingPageText(model([])));
  expect(repaired.proposals.map(p => p.candidateValue)).toEqual(['Summer Camp', '2027-06-07', '2027-06-14', 295]);
  // Each citation is the prepared text at its locator, formatting included.
  for (const proposal of repaired.proposals) {
    const [, start, end] = /^chars:(\d+)-(\d+)$/.exec(proposal.provenance.locator)!;
    expect(seen[0].slice(+start, +end)).toBe(proposal.provenance.excerpt);
  }
  expect(repaired.proposals[1].provenance.excerpt).toBe(`**Week 1**${nb}-${nb}June 7-12`);
  // An invented quote is still refused, and the repair is reported.
  expect((repaired.warnings ?? []).filter(w => w.includes('excerpt not found in prepared content'))).toHaveLength(1);
  expect((repaired.warnings ?? []).some(w => w.includes("cited the page's own text for 3 quote(s)"))).toBe(true);
});

it('leaves a provider’s name, batch support and the unchanged-page fingerprint as they were', async () => {
  const plain = model([]);
  const wrapped = citingPageText(plain);
  expect(wrapped.name).toBe(plain.name);
  expect(wrapped.extractBatch).toBeUndefined();
  const batch = citingPageText({ ...plain, extractBatch: async (inputs) => [
    { status: 'fulfilled', value: await plain.extract(inputs[0]) }, { status: 'rejected', reason: new Error('no') }] });
  const [first, second] = await batch.extractBatch!([{ content: `**Week 1**${nb}-${nb}June 7-12`, contentType: 'text', targetSchema: schema }, { content: '', contentType: 'text', targetSchema: schema }]);
  expect(first.status === 'fulfilled' && first.value.proposals[1].provenance.excerpt).toBe(`**Week 1**${nb}-${nb}June 7-12`);
  expect(second.status).toBe('rejected');
  // These values change only with the fingerprint format or READING_RULES_VERSION (now 10). Either makes every listing read once more.
  const request = { targetSchema: schema, provider: 'stub' };
  expect(fingerprintPreparedText('Week 1 - June 7-12', request)).toBe('sha256:8e2c0320351b9c8f2f3e646518581646dc94ac2e2648ad722d5bffc5f922e33a');
  expect(fingerprintPreparedText(`Week 1${nb}- June 7-12`, request)).toBe('sha256:e3bc456489a8dc9e7f60df11ccdcbc09901b826694254940d55ddc99d85f9330');
});
