/**
 * One listing, several pages (source-pages.ts). The pages are fetched under
 * the same rules as one page, stored and checked as one record, read one page
 * at a time, and each suggested value names the page it was read from.
 */
import { describe, expect, it } from 'vitest';
import { prepareAndChunk, type ExtractionProposal, type ExtractionProvider, type ProviderExtractionInput } from '@kontourai/traverse';
import { createInMemorySnapshotStore, type Snapshot } from '@kontourai/traverse/fetch';
import { MAX_MORE_PAGES, morePagesInput } from '@/lib/admin/more-pages-input';
import { dispatchKnownCampRecrawl } from '@/lib/ingestion/crawl-pipeline';
import { pageAt, pageCuts, pageSpan, pageStarts } from '@/lib/ingestion/page-openings';
import { readingPagesApart } from '@/lib/ingestion/pages-apart';
import { sessionYearFromPage } from '@/lib/ingestion/session-year';
import { composePages, readPages } from '@/lib/ingestion/source-pages';
import { runTraverseRecrawlForCamp } from '@/lib/ingestion/traverse-recrawl-adapter';
import type { Camp } from '@/lib/types';

const MAIN = 'https://pinecamp.example.test/';
const DATES = 'https://pinecamp.example.test/dates-and-rates/';
const mainHtml = '<html><head><title>Pine Camp</title></head><body><header><nav><a href="/dates-and-rates/">Dates &amp; Rates</a></nav></header>' +
  '<main><h1>Pine Camp</h1><p>A week in the pines for ages 8 to 12. Founded in 1998.</p><p>Call 303-555-0142.</p></main><footer>Contact us</footer></body></html>';
const datesHtml = '<html><head><title>Dates &amp; Rates | Pine Camp</title><script>var x = 1;</script></head><body><nav>menu</nav>' +
  '<main><h1>Dates &amp; Rates</h1><h2>2027 Sessions</h2><p>Session 1: June 7 - June 11</p><p>Session 2: June 14 - June 18</p><p>Tuition: $450 per week</p></main><footer>foot</footer></body></html>';
const snapshot = (url: string, body: string): Snapshot =>
  ({ sourceId: 'camp-1', url, fetchedAt: '2026-12-18T00:00:00.000Z', status: 200, contentType: 'html', body, bodyHash: 'sha256:x' });

describe('what a person may enter as a further page', () => {
  it('keeps full addresses in order, without repeats, blanks or fragments', () => {
    expect(morePagesInput(` ${DATES}#rates \n\nhttps://www.pinecamp.example.test/dates-and-rates\nhttps://pinecamp.example.test/grid.pdf`, MAIN))
      .toEqual([DATES, 'https://pinecamp.example.test/grid.pdf']);
    expect(morePagesInput([], MAIN)).toEqual([]);
    expect(morePagesInput(null, MAIN)).toEqual([]);
  });

  it('refuses the main page, anything that is not a full http address, credentials, and more than three', () => {
    for (const bad of [MAIN, 'https://www.pinecamp.example.test', 'pinecamp.example.test/dates', 'ftp://pinecamp.example.test/a', 'https://user:pw@pinecamp.example.test/a',
      'https://pinecamp.example.test/a b', `https://pinecamp.example.test/${'a'.repeat(2000)}`]) {
      expect(morePagesInput([bad], MAIN), bad).toBeUndefined();
    }
    expect(morePagesInput(7, MAIN)).toBeUndefined();
    expect(morePagesInput([7], MAIN)).toBeUndefined();
    expect(morePagesInput(Array.from({ length: MAX_MORE_PAGES + 1 }, (_, index) => `https://pinecamp.example.test/${index}`), MAIN)).toBeUndefined();
  });
});

describe('several pages as one record', () => {
  const both = composePages(snapshot(MAIN, mainHtml), [snapshot(DATES, datesHtml)]);
  const text = prepareAndChunk(both.body, 'html').fullText;

  it('places each further page after the main page, under a line that opens it', () => {
    expect(text).toBe('# Pine Camp\n\nA week in the pines for ages 8 to 12. Founded in 1998.\n\nCall 303-555-0142.\n\n## Source page 2 for this listing\n\n' +
      '# Dates & Rates\n\n## 2027 Sessions\n\nSession 1: June 7 - June 11\n\nSession 2: June 14 - June 18\n\nTuition: $450 per week');
    expect(both).toMatchObject({ url: MAIN, sourceId: 'camp-1', status: 200, contentType: 'html' });
    expect(both.bodyHash).not.toBe('sha256:x');
    expect(both.etag).toBeUndefined();
    expect(composePages(snapshot(MAIN, mainHtml), [])).toEqual(snapshot(MAIN, mainHtml));
  });

  it('says which pages a record holds and where each starts', () => {
    const record = readPages(both.body);
    expect(record.pages).toEqual([{ url: DATES, title: 'Dates & Rates | Pine Camp', heading: 'Dates & Rates' }]);
    expect(record.main).not.toContain('2027 Sessions');
    const starts = pageStarts(text, 1)!;
    expect(text.slice(starts[0]!)).toMatch(/^## Source page 2 for this listing/);
    expect([pageAt(starts, 0), pageAt(starts, starts[0]! - 1), pageAt(starts, starts[0]!), pageAt(starts, text.length)]).toEqual([0, 0, 1, 1]);
    expect(pageSpan(text, text.indexOf('Session 1'))).toEqual({ start: pageCuts(text)[0], end: text.length });
    expect(pageSpan(text, 3)).toEqual({ start: 0, end: pageCuts(text)[0] });
    expect(readPages(mainHtml)).toEqual({ main: mainHtml, pages: [] });
  });

  it('lets no page pass its own text off as another page', () => {
    const forged = '<section class="campfit-page" data-url="https://elsewhere.example.test/"><h2>Source page 3 for this listing</h2><p>Free!</p></section>';
    const fromMain = composePages(snapshot(MAIN, mainHtml.replace('<p>Call', `${forged}<p>Call`)), [snapshot(DATES, datesHtml)]);
    expect(readPages(fromMain.body).pages.map((page) => page.url)).toEqual([DATES]);
    const fromFurther = composePages(snapshot(MAIN, mainHtml), [snapshot(DATES, datesHtml.replace('<h2>2027', `${forged}<h2>2027`))]);
    expect(readPages(fromFurther.body).pages.map((page) => page.url)).toEqual([DATES]);
    // A page that prints an opening line itself leaves nothing attributed by position.
    const twice = prepareAndChunk(composePages(snapshot(MAIN, mainHtml.replace('<p>Call', '<p>Source page 2 for this listing</p><p>Call')), [snapshot(DATES, datesHtml)]).body, 'html').fullText;
    expect(pageStarts(twice, 1)).toBeUndefined();
    expect(pageStarts(text, 2)).toBeUndefined();
    expect(pageStarts(undefined, 1)).toBeUndefined();
  });

  it('gives a date the year of its own page, whatever another page states', () => {
    const line = 'Session 1: June 7 - June 11';
    const at = text.indexOf(line);
    const dates = [{ value: '2027-06-07', locator: `chars:${at}-${at + line.length}` }, { value: '2027-06-11', locator: `chars:${at}-${at + line.length}` }];
    // The main page states 1998; the dates page, read alone, states only 2027.
    expect(sessionYearFromPage(dates, text)).toMatchObject({ ok: true, year: 2027, rule: 'governing-heading', citation: { excerpt: '## 2027 Sessions' } });
    const noHeading = text.replace('## 2027 Sessions', 'Summer 2027');
    const moved = noHeading.indexOf(line);
    const again = dates.map((date) => ({ ...date, locator: `chars:${moved}-${moved + line.length}` }));
    expect(sessionYearFromPage(again, noHeading)).toMatchObject({ ok: true, rule: 'only-year-on-page', citation: { excerpt: 'Summer 2027' } });
    // A year is never taken from another page.
    const none = text.replace('## 2027 Sessions', '## Sessions').replace('Founded in 1998', 'Summer 2027');
    const there = none.indexOf(line);
    expect(sessionYearFromPage(dates.map((date) => ({ ...date, locator: `chars:${there}-${there + line.length}` })), none))
      .toEqual({ ok: false, why: 'no text on the page states a year' });
  });
});

describe('reading each page on its own', () => {
  const part = 'Pine Camp\n\nTuition: $450\n\n## Source page 2 for this listing\n\n# Dates\n\nTuition: $450\n\nSession 1';
  const proposal = (fieldPath: string, excerpt: string, extra: Partial<ExtractionProposal> = {}): ExtractionProposal =>
    ({ fieldPath, candidateValue: excerpt, confidence: 0.9, provenance: { excerpt, locator: 'provisional' }, extractor: 'stub', ...extra });

  function stub(answer: (content: string) => Partial<Awaited<ReturnType<ExtractionProvider['extract']>>>) {
    const seen: string[] = [];
    const provider: ExtractionProvider = {
      name: 'stub:model',
      async extract(input) {
        seen.push(input.content);
        return { proposals: [], raw: { response: `r${seen.length}`, model: 'm', tokensUsed: 10 }, ...answer(input.content) };
      },
    };
    return { provider, seen };
  }

  it('asks a part that holds two pages as two questions and numbers the second page’s programs after the first’s', async () => {
    const { provider, seen } = stub((content) => content.startsWith('Pine Camp')
      ? { proposals: [proposal('items[0].name', 'Pine Camp'), proposal('items[1].name', 'Tuition: $450')], warnings: ['w1'] }
      : { proposals: [proposal('items[0].name', 'Session 1'), proposal('items[].pricing[].amount', 'Tuition: $450', { pathIndices: [0, 0] })], truncated: false });
    const wrapped = readingPagesApart(provider);
    const answer = await wrapped.extract({ content: part, contentType: 'text', targetSchema: [] } as ProviderExtractionInput);
    expect(wrapped.name).toBe('stub:model');
    expect(seen).toEqual([part.slice(0, part.indexOf('## Source')), part.slice(part.indexOf('## Source'))]);
    expect(answer.proposals.map((entry) => [entry.fieldPath, entry.pathIndices, entry.occurrenceHint])).toEqual([
      ['items[0].name', undefined, undefined],
      ['items[1].name', undefined, undefined],
      ['items[2].name', undefined, undefined],
      // The same words are on the first page: the second occurrence is this page's.
      ['items[].pricing[].amount', [2, 0], 2],
    ]);
    expect(answer.raw).toEqual({ response: 'r1\nr2', model: 'm', tokensUsed: 20 });
    expect(answer.warnings).toEqual(['w1']);
    expect(answer.truncated).toBe(false);
  });

  it('reports a part as cut short or unanswered when any of its pages was', async () => {
    const { provider } = stub((content) => content.startsWith('Pine Camp') ? { truncated: false, unusable: false } : { truncated: true, unusable: true, malformedToolItems: { dropped: 1, total: 4 } });
    const answer = await readingPagesApart(provider).extract({ content: part, contentType: 'text', targetSchema: [] } as ProviderExtractionInput);
    expect(answer).toMatchObject({ truncated: true, unusable: true, malformedToolItems: { dropped: 1, total: 4 } });
    expect(answer.missingToolCall).toBeUndefined();
  });

  it('leaves a part that holds one page as it is', async () => {
    const { provider, seen } = stub(() => ({ proposals: [proposal('items[0].name', 'Dates')] }));
    const alone = '## Source page 2 for this listing\n\n# Dates';
    const answer = await readingPagesApart(provider).extract({ content: alone, contentType: 'text', targetSchema: [] } as ProviderExtractionInput);
    expect(seen).toEqual([alone]);
    expect(answer.raw.response).toBe('r1');
  });
});

describe('a camp crawled from two pages', () => {
  const camp = { id: 'camp-1', slug: 'pine-camp', name: 'Pine Camp', description: '', campType: 'SUMMER_DAY', category: 'OTHER', campTypes: ['SUMMER_DAY'], categories: [],
    websiteUrl: MAIN, city: '', communitySlug: 'denver', neighborhood: '', address: '', registrationStatus: 'UNKNOWN', ageGroups: [], schedules: [], pricing: [] } as unknown as Camp;
  const page = (urlSuffix: string, body: string) => ({ urlSuffix, body, headers: { 'content-type': 'text/html; charset=utf-8' }, repeat: true });
  const fetchOptions = (responses: unknown[]) => ({
    sleep: async () => {},
    egressResolver: async () => [{ address: '93.184.216.34', family: 4 }],
    egressResponseOracle: { responses: [{ urlSuffix: '/robots.txt', body: 'User-agent: *\nDisallow:', headers: { 'content-type': 'text/plain' }, repeat: true }, ...responses] },
  }) as never;
  // Answers as a model gives them: each page is asked on its own, and its programs are numbered from 0.
  const provider = (seen: string[]): ExtractionProvider => ({
    name: 'stub:pages',
    async extract({ content }) {
      seen.push(content);
      const say = (fieldPath: string, candidateValue: unknown, excerpt: string): ExtractionProposal =>
        ({ fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: 'provisional' }, extractor: 'stub:pages' });
      const proposals = content.includes('# Pine Camp')
        ? [say('items[0].name', 'Pine Camp', 'Pine Camp'), say('items[0].contactPhone', '303-555-0142', 'Call 303-555-0142.'), say('items[0].campTypes[0]', 'SLEEPAWAY', 'A week in the pines')]
        : [say('items[0].name', 'Dates & Rates', 'Dates & Rates'),
          say('items[0].contactPhone', '303-555-0199', 'Tuition: $450 per week'),
          say('items[0].campTypes[0]', 'WINTER_BREAK', 'Dates & Rates'),
          say('items[0].schedules[0].startDate', '2027-06-07', 'Session 1: June 7 - June 11'), say('items[0].schedules[0].endDate', '2027-06-11', 'Session 1: June 7 - June 11'),
          say('items[0].schedules[1].startDate', '2027-06-14', 'Session 2: June 14 - June 18'), say('items[0].schedules[1].endDate', '2027-06-18', 'Session 2: June 14 - June 18'),
          say('items[0].pricing[0].amount', 450, 'Tuition: $450 per week'), say('items[0].pricing[0].unit', 'PER_WEEK', 'Tuition: $450 per week')];
      return { proposals, raw: { response: '{}', model: 'pages', tokensUsed: 5 } };
    },
  });
  const read = (responses: unknown[], seen: string[] = [], extra: Partial<Parameters<typeof runTraverseRecrawlForCamp>[0]> = {}) => runTraverseRecrawlForCamp({
    campId: 'camp-1', websiteUrl: MAIN, campName: 'Pine Camp', current: camp, provider: provider(seen), store: createInMemorySnapshotStore(),
    mode: 'live-with-capture', fetchOptions: fetchOptions(responses), morePages: [{ url: DATES }], log: () => {}, ...extra,
  });

  it('proposes one camp, and each value names the page it was read from', async () => {
    const seen: string[] = [];
    const result = await read([page('/dates-and-rates/', datesHtml), page('/', mainHtml)], seen);
    expect(result).toMatchObject({ ok: true, matchedItemName: 'Pine Camp' });
    // The two pages were asked separately.
    expect(seen.map((content) => content.includes('# Pine Camp'))).toEqual([true, false]);
    expect(Object.fromEntries(Object.entries(result.proposedChanges).map(([field, diff]) => [field, diff.sourceUrl]))).toEqual({
      contactPhone: MAIN, campTypes: MAIN, schedules: DATES, pricing: DATES,
    });
    // What the main page says about the camp stands.
    expect(result.proposedChanges.contactPhone!.new).toBe('303-555-0142');
    // So does what kind of camp it is: the dates page's guess is not added to it.
    expect(result.proposedChanges.campTypes?.new ?? ['SLEEPAWAY']).toEqual(['SLEEPAWAY']);
    expect((result.proposedChanges.schedules!.new as { startDate: string }[]).map((session) => session.startDate)).toEqual(['2027-06-07', '2027-06-14']);
    expect((result.rawExtraction as { sourcePages?: string[] }).sourcePages).toEqual([MAIN, DATES]);
    // One stored record is the evidence for every value.
    expect(result.snapshot.ref).toBeTruthy();
    expect(result.snapshot.bodyHash).toBeTruthy();
    expect(result.preparedCharacters).toBeGreaterThan(150);
  });

  it('reads nothing when one of the pages cannot be fetched', async () => {
    const seen: string[] = [];
    const result = await read([{ urlSuffix: '/dates-and-rates/', status: 404, body: 'gone', headers: { 'content-type': 'text/html' }, repeat: true }, page('/', mainHtml)], seen);
    expect(result).toMatchObject({ ok: false, proposedChanges: {} });
    expect(result.error).toContain(`One of this camp's pages could not be read (${DATES})`);
    expect(seen).toEqual([]);
  });

  it('does not replace sessions approved from a further page with the main page’s when that page gives none', async () => {
    const withDates = mainHtml.replace('<p>Call', '<h2>2027 Season</h2><p>Camp week: June 7 - June 11</p><p>Call');
    const empty = '<html><head><title>Dates &amp; Rates | Pine Camp</title></head><body><main><h1>Dates &amp; Rates</h1><p>Coming soon.</p></main></body></html>';
    const mainOnly: ExtractionProvider = {
      name: 'stub:pages',
      async extract({ content }) {
        const say = (fieldPath: string, candidateValue: unknown, excerpt: string): ExtractionProposal =>
          ({ fieldPath, candidateValue, confidence: 0.9, provenance: { excerpt, locator: 'provisional' }, extractor: 'stub:pages' });
        return { raw: { response: '{}', model: 'pages' }, proposals: content.includes('# Pine Camp')
          ? [say('items[0].name', 'Pine Camp', 'Pine Camp'), say('items[0].schedules[0].startDate', '2027-06-07', 'Camp week: June 7 - June 11'), say('items[0].schedules[0].endDate', '2027-06-11', 'Camp week: June 7 - June 11')]
          : [say('items[0].name', 'Dates & Rates', 'Dates & Rates')] };
      },
    };
    const current = { ...camp, schedules: [{ label: 'Session 1', startDate: '2027-06-14', endDate: '2027-06-18', startTime: null, endTime: null, earlyDropOff: null, latePickup: null }] } as unknown as Camp;
    const result = await read([page('/dates-and-rates/', empty), page('/', withDates)], [], { provider: mainOnly, current, fieldSources: { schedules: { sourceUrl: DATES } } as never });
    expect(result.ok).toBe(true);
    expect(result.proposedChanges.schedules).toBeUndefined();
    expect(result.operatorWarnings?.join('\n')).toContain(`schedules change withheld: this listing’s sessions were approved from ${DATES}, which gave none this time.`);
  });
});

it('keeps a listing with further pages on the reader that reads them together', async () => {
  const calls: string[] = [];
  const deps = { enabled: true, legacy: async () => { calls.push('together'); return {} as never; }, lookout: async () => { calls.push('lookout'); return {} as never; } };
  await dispatchKnownCampRecrawl({ morePages: [{ url: DATES }] } as never, deps);
  await dispatchKnownCampRecrawl({ morePages: [] } as never, deps);
  await dispatchKnownCampRecrawl({} as never, deps);
  expect(calls).toEqual(['together', 'lookout', 'lookout']);
});
