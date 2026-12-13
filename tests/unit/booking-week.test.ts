import { describe, expect, it } from 'vitest';
import { runTraverseExtraction } from '@/lib/ingestion/traverse-extractor';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';
import { assembledItemToDiffInputs } from '@/lib/ingestion/traverse-diff-inputs';
import { preparedTextOf } from '@/lib/ingestion/prepared-text';
import { createReplayProvider } from '../fixtures/real-crawl/replay';

const dates = '06/21/2027-06/25/2027';
const title = 'Larkspur Camp';
const options = [
  ['Full Day', '9:00 am - 4:00 pm'],
  ['Morning', '9:00 am - 12:00 pm'],
  ['Afternoon', '1:00 - 4:00 pm'],
];
const grid = '<h1>Larkspur Camp</h1><h2>Schedules</h2>' + options.map(([option, hours]) =>
  `<h3>${option} Camp (${dates})</h3><ul>` +
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(day => `<li>${day}${hours}</li>`).join('') +
  '</ul><h2>Registration period</h2><p>Registration ends 06/17/2027</p>',
).join('');

async function readGrid(html: string, end = '2027-06-25', minAge = 4.92) {
  const field = (path: string, value: string | number, excerpt = `Full Day Camp (${dates})`) =>
    ({ fieldPath: 'items[].' + path, value, excerpt, locator: 'items[0]', occurrenceHint: 1 });
  const { provider } = createReplayProvider([
    field('name', title, title),
    ...(html.includes('Registration for this schedule starts on') ? [
      field('registrationOpenDate', '2026-12-04', 'Registration for this schedule starts on 12/04/2026'),
      field('registrationCloseDate', '2027-06-17', 'ends on 06/17/2027'),
    ] : []),
    ...(html.includes('4 years and 11 months') ? [
      field('ageGroups[].minAge', minAge, '4 years and 11 months to 12 years old'),
      field('ageGroups[].maxAge', 12, '4 years and 11 months to 12 years old'),
    ] : []),
    field('schedules[].startDate', '2027-06-21'),
    field('schedules[].endDate', end),
  ]);
  const result = await runTraverseExtraction({
    content: `<html><body><main>${html}</main></body></html>`,
    sourceRef: 'https://larkspur.example.test/booking', provider,
  });
  const preparedText = preparedTextOf(result)!;
  const [item] = assembleItems(result.proposals, { preparedText });
  return { ...assembledItemToDiffInputs(item!), item, preparedText };
}

describe('one booking week with separate attendance options', () => {
  it('keeps three distinct time slots with reproducible citations even when the model returns only one', async () => {
    const { extracted, rowCitations, preparedText, confidence } = await readGrid(grid);
    expect(extracted.schedules?.map(row => [row.startDate, row.endDate, row.startTime, row.endTime])).toEqual([
      ['2027-06-21', '2027-06-25', '9:00 AM', '4:00 PM'],
      ['2027-06-21', '2027-06-25', '9:00 AM', '12:00 PM'],
      ['2027-06-21', '2027-06-25', '1:00 PM', '4:00 PM'],
    ]);
    expect(extracted.schedules?.map(row => row.label)).toEqual(['Full day', 'Morning', 'Afternoon']);
    expect(rowCitations.schedules?.map(row => row.excerpt)).toEqual(options.map(([name]) => `${name} Camp (${dates})`));
    expect(confidence.schedules).toBeUndefined();
    expect(rowCitations.schedules).toHaveLength(3);
    for (const row of rowCitations.schedules!) {
      expect(row.times).toHaveLength(5);
      for (const citation of [row, ...row.times!]) {
        const [, start, end] = /^chars:(\d+)-(\d+)$/.exec(citation.locator!)!;
        expect(preparedText.slice(Number(start), Number(end))).toBe(citation.excerpt);
      }
    }
  });

  it.each([4.92, 4, 5])('withholds an age of %s when the provider has a month cutoff', async minAge => {
    const { extracted, item } = await readGrid(grid + '<p>4 years and 11 months to 12 years old</p>', undefined, minAge);
    expect(extracted.ageGroups).toBeUndefined();
    expect(item!.operatorWarnings.join(' ')).toContain('month cutoff');
    expect(extracted.schedules).toHaveLength(3);
  });

  it('withholds partial options if the model lists the bookings as separate programs', async () => {
    const { item, preparedText } = await readGrid(grid.replaceAll('Registration ends',
      'Registration for this schedule starts on 12/04/2026 and ends on'));
    const program = (index: number) => item!.allProposals.map(proposal => ({
      ...proposal, pathIndices: proposal.fieldPath.includes('schedules[]') ? [index, 0] : [index],
    }));
    const items = assembleItems([...program(0), ...program(1)], { preparedText });
    expect(items).toHaveLength(2);
    for (const program of items) {
      expect(program.schedules).toEqual([]);
      expect(program.scalars.registrationOpenDate).toBeUndefined();
    }
  });

  it('keeps a relative enrollment link out of review without losing the schedules', async () => {
    const { item, preparedText } = await readGrid(grid);
    const link = { ...item!.allProposals[0]!, fieldPath: 'items[].applicationUrl', candidateValue: '/Register' };
    const absolute = { ...link, candidateValue: 'https://example.org/book' };
    for (const links of [[link], [link, absolute]]) {
      const [program] = assembleItems([...item!.allProposals, ...links], { preparedText });
      expect(program!.scalars.applicationUrl).toBeUndefined();
      expect(program!.refusedValues.applicationUrl).toEqual(['/Register']);
      expect(program!.schedules).toHaveLength(3);
    }
  });

  it('keeps booking-specific enrollment windows out of camp-wide alerts', async () => {
    const { extracted, item } = await readGrid(grid.replaceAll('Registration ends',
      'Registration for this schedule starts on 12/04/2026 and ends on'));
    expect(extracted.schedules).toHaveLength(3);
    expect(extracted.registrationOpenDate).toBeUndefined();
    expect(extracted).not.toHaveProperty('registrationCloseDate');
    expect(item!.refusedValues.registrationOpenDate).toEqual(['2026-12-04']);
    expect(item!.refusedValues.registrationCloseDate).toEqual(['2027-06-17']);
  });

  it.each([
    ['a missing weekday', grid.replace('<li>Tue9:00 am - 4:00 pm</li>', '')],
    ['different Friday hours', grid.replace('Fri9:00 am - 4:00 pm', 'Fri9:00 am - 3:00 pm')],
    ['duplicate hours for two choices', grid.replaceAll('1:00 - 4:00 pm', '9:00 am - 4:00 pm')],
    ['a separate program', grid + '<h1>Another program</h1>'],
    ['a different week', grid.replace('Morning Camp (' + dates, 'Morning Camp (06/28/2027-07/02/2027')],
    ['an extra attendance option', grid + '<h3>Evening Camp</h3>'],
  ])('withholds a replacement schedule for %s', async (_, html) => {
    const { item, extracted } = await readGrid(html);
    expect(extracted.schedules).toBeUndefined();
    expect(item!.operatorWarnings.join(' ')).toContain('Schedule change withheld');
  });

  it('does not project a model date that disagrees with the heading', async () => {
    expect((await readGrid(grid, '2027-06-24')).extracted.schedules).toBeUndefined();
  });
});
