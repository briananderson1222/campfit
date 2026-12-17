import { expect, it } from 'vitest';
import type { ExtractionProposal } from '@kontourai/traverse';
import { ownDateLine } from '@/lib/ingestion/session-own-line';
import { runTraverseExtraction } from '@/lib/ingestion/traverse-extractor';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';
import { assembledItemToDiffInputs } from '@/lib/ingestion/traverse-diff-inputs';
import { preparedTextOf } from '@/lib/ingestion/prepared-text';
import { createReplayProvider } from '../fixtures/real-crawl/replay';

const nb = ' ';
const page = [
  '#### 2027 Summer Camp Dates',
  '',
  `**Week 1**${nb}-${nb} June 7-12`,
  '**Week 2** \\- June 14-19',
  '**Week 5** \\- June 28 - July 2',
  'One day only: Aug. 3rd',
  'Week 9: August 9th – 13th and again August 9 - 13',
].join('\n');

it('finds the one line that states a session’s own days', () => {
  const line = (start: string, end: string | null) => ownDateLine(page, start, end);
  expect(line('2027-06-07', '2027-06-12')?.excerpt).toBe(`**Week 1**${nb}-${nb} June 7-12`);
  expect(line('2027-06-14', '2027-06-19')?.excerpt).toBe('**Week 2** \\- June 14-19');
  expect(line('2027-06-28', '2027-07-02')?.excerpt).toBe('**Week 5** \\- June 28 - July 2');
  expect(line('2027-08-03', null)?.excerpt).toBe('One day only: Aug. 3rd');
  // The locator is the line's place in the page.
  for (const found of [line('2027-06-14', '2027-06-19')!, line('2027-06-28', '2027-07-02')!]) {
    const [, from, to] = /^chars:(\d+)-(\d+)$/.exec(found.locator)!;
    expect(page.slice(+from, +to)).toBe(found.excerpt);
  }
});

it('refuses a line that does not state both days, and days stated on two lines', () => {
  const line = (start: string, end: string | null) => ownDateLine(page, start, end);
  expect(line('2027-06-07', '2027-06-13')).toBeUndefined(); // wrong end
  expect(line('2027-06-08', '2027-06-12')).toBeUndefined(); // wrong start
  expect(line('2027-06-01', '2027-06-04')).toBeUndefined(); // "June 1" is not "June 14"
  expect(line('2027-06-28', '2027-06-30')).toBeUndefined(); // end month not named
  expect(ownDateLine(page + '\nAlso June 14-19 for teens', '2027-06-14', '2027-06-19')).toBeUndefined();
  expect(line('2027-13-40', null)).toBeUndefined();
});

const html = `<html><body><main><h1>Maple Gym Camps</h1><h4>2027 Summer Camp Dates</h4>
  <p><strong>Week 1</strong> - June 7-11</p><p><strong>Week 2</strong> - June 14-18</p><p><strong>Week 3</strong> - June 21-25</p></main></body></html>`;
const answer = (fieldPath: string, value: unknown, excerpt: string) => ({ fieldPath, value, excerpt, locator: 'items[0]', occurrenceHint: 1 });
async function sessions(proposals: readonly unknown[]) {
  const { provider } = createReplayProvider(proposals);
  const result = await runTraverseExtraction({ content: html, sourceRef: 'https://maple.example.test/camps', provider });
  expect(result.error).toBeUndefined();
  const [item] = assembleItems(result.proposals as ExtractionProposal[], { preparedText: preparedTextOf(result) });
  return { item: item!, text: preparedTextOf(result)!, schedules: assembledItemToDiffInputs(item!).extracted.schedules ?? [] };
}

it('names each session by its own line when the model cites the heading for all of them', async () => {
  const heading = '2027 Summer Camp Dates';
  const dates = [['2027-06-07', '2027-06-11'], ['2027-06-14', '2027-06-18'], ['2027-06-21', '2027-06-25']];
  const { item, text, schedules } = await sessions([
    answer('items[].name', 'Maple Gym Camps', 'Maple Gym Camps'),
    ...dates.flatMap(([start, end]) => [answer('items[].schedules[].startDate', start, heading), answer('items[].schedules[].endDate', end, heading)]),
  ]);
  expect(schedules.map(s => [s.label, s.startDate, s.endDate])).toEqual([
    ['Week 1 - June 7-11', '2027-06-07', '2027-06-11'], ['Week 2 - June 14-18', '2027-06-14', '2027-06-18'], ['Week 3 - June 21-25', '2027-06-21', '2027-06-25']]);
  // Each session points at its own line, and keeps the heading as the source of its year.
  for (const session of item.schedules) {
    const [, from, to] = /^chars:(\d+)-(\d+)$/.exec(session.locator)!;
    expect(text.slice(+from, +to)).toBe(session.label);
    expect(session.yearCitation?.excerpt).toContain(heading);
  }
  expect(item.operatorWarnings.some(w => w.startsWith('3 sessions cited the same text as another session.'))).toBe(true);
});

it('leaves sessions alone when each already cites its own line', async () => {
  const { schedules, item } = await sessions([
    answer('items[].name', 'Maple Gym Camps', 'Maple Gym Camps'),
    answer('items[].schedules[].startDate', '2027-06-07', '**Week 1** - June 7-11'), answer('items[].schedules[].endDate', '2027-06-11', '**Week 1** - June 7-11'),
    answer('items[].schedules[].startDate', '2027-06-14', '**Week 2** - June 14-18'), answer('items[].schedules[].endDate', '2027-06-18', '**Week 2** - June 14-18'),
  ]);
  expect(schedules.map(s => s.label)).toEqual(['Week 1 - June 7-11', 'Week 2 - June 14-18']);
  expect(item.operatorWarnings.some(w => w.includes('cited the same text'))).toBe(false);
});
