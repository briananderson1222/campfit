import { expect, it } from 'vitest';
import { extract, type ExtractionProposal, type ExtractionProvider } from '@kontourai/traverse';
import { fingerprintPreparedText } from '@/lib/ingestion/content-fingerprint';

// A model often quotes a page's words without the formatting that preparation
// adds, or with an ordinary space where the page has a non-breaking one.
// Traverse finds the words and cites the page's exact text. A camp's weeks and
// price depend on it, so these cases stay with us.
const html = `<main><h1>2027 Summer Camp Dates</h1>
  <p><strong>Week 1</strong>&nbsp;-&nbsp;June 7-12&nbsp;</p>
  <p><strong>Week 2</strong> - June 14-19</p>
  <p><strong>Cost:</strong>&nbsp;$295 per week</p>
  <p>Camp runs 9:00&#8239;a.m. to 4:00&#8239;p.m.</p>
  <p>Registration is open! <a href="https://camp.example/register?a=1">Register online</a>, or call us.</p>
  <ul><li>Ages <em>5 to 12</em> in the camp_fees table</li></ul>
  <p>Sum&#8203;mer Sa&#8203;fari</p>
  <h3>HOURS</h3><p>8:00am - 6:00pm</p></main>`;

async function cite(quote: string, content = html) {
  let seen = '';
  const provider: ExtractionProvider = {
    name: 'stub-extraction-provider:quotes',
    async extract(input) {
      seen = input.content;
      return {
        proposals: [{ fieldPath: 'x', candidateValue: 'x', confidence: 0.9, provenance: { excerpt: quote, locator: '' }, extractor: 'stub' } as unknown as ExtractionProposal],
        raw: { model: 'quotes', response: '' },
      };
    },
  };
  const result = await extract({ content, contentType: 'html', targetSchema: [{ path: 'x', type: 'string', description: 'x' }], provider, sourceRef: 'https://camp.example/' });
  return { seen, cited: result.proposals[0]?.provenance };
}

it.each([
  'Week 1 - June 7-12', 'Week 2 - June 14-19', '**Week 2** - June 14-19', 'Cost: $295 per week',
  'Camp runs 9:00 a.m. to 4:00 p.m.', 'Registration is open! Register online, or call us.',
  'Ages 5 to 12 in the camp_fees table', 'Summer Safari', 'HOURS 8:00am - 6:00pm', '2027 Summer Camp Dates',
])('keeps a fact quoted as "%s", citing the page’s exact text', async quote => {
  const { seen, cited } = await cite(quote);
  const [, start, end] = /^chars:(\d+)-(\d+)$/.exec(cited!.locator)!;
  expect(seen.slice(+start!, +end!)).toBe(cited!.excerpt);
});

it.each([
  'Week 2 - June 14-20', 'Week 2 – June 14-19', 'Week 2 June 14-19', 'Week 3 - June 14-19', 'Cost: $295 per day',
  'Cost $295 per week', 'Ages 5 to 12 in the campfees table', 'Register here', 'week 2 - june 14-19', '', '  ',
  'A sentence the page never says',
])('drops a fact quoted as "%s", which the page does not say', async quote => {
  expect((await cite(quote)).cited).toBeUndefined();
});

it('does not read an unchanged page again', () => {
  const request = { targetSchema: [
    { path: 'items[].name', type: 'string' as const, description: 'name' },
    { path: 'items[].schedules[].startDate', type: 'string' as const, description: 'start' },
    { path: 'items[].pricing[].amount', type: 'number' as const, description: 'amount' },
    { path: 'items[].description', type: 'string' as const, description: 'description' },
  ], provider: 'stub' };
  // These values change only with the fingerprint format or READING_RULES_VERSION (now 10). Either makes every listing read once more.
  expect(fingerprintPreparedText('Week 1 - June 7-12', request)).toBe('sha256:8e2c0320351b9c8f2f3e646518581646dc94ac2e2648ad722d5bffc5f922e33a');
  expect(fingerprintPreparedText('Week 1\u00a0- June 7-12', request)).toBe('sha256:e3bc456489a8dc9e7f60df11ccdcbc09901b826694254940d55ddc99d85f9330');
});
