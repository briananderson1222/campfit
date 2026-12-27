/**
 * Session times are extracted when the page states them, with a citation, and
 * never filled in when it does not (owner decision: extract everything the
 * page states; what it does not state is called out for a steward).
 *
 * The extractions run through the real Relay extraction provider; only the
 * model runtime replays a written answer (tests/fixtures/real-crawl/replay.ts).
 */
import { describe, expect, it } from 'vitest';
import type { ExtractionProposal } from '@kontourai/traverse';
import { buildRelayExtractionSchema } from '@kontourai/traverse/relay';

import { canonicalTime, textStatesTime, timesStatedIn } from '@/lib/ingestion/session-time';
import { CAMP_TARGET_SCHEMA } from '@/lib/ingestion/traverse-schema';
import { runTraverseExtraction } from '@/lib/ingestion/traverse-extractor';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';
import { fillEmptySessionList } from '@/lib/ingestion/traverse-recrawl-adapter';
import { assembledItemToDiffInputs } from '@/lib/ingestion/traverse-diff-inputs';
import { preparedTextOf } from '@/lib/ingestion/prepared-text';
import { computeDiff, keepUnstatedSessionTimes } from '@/lib/ingestion/diff-engine';
import type { Camp } from '@/lib/types';
import { createReplayProvider } from '../fixtures/real-crawl/replay';

const DATES_W1 = 'Week 1: June 14 - June 18, 2027';
const DATES_W2 = 'Week 2: June 21 - June 25, 2027';
const DAILY = 'Camp runs 9:00 AM - 3:30 PM every day.';
/** A line between a daily-time line and the sessions below it, so the daily line is not right above a session's line. */
const GAP = 'Ask the office about early drop-off.';

function page(lines: readonly string[]): string {
  return `<html><body><main><h1>Larkspur Meadow Day Camp</h1>${lines.map((line) => `<p>${line}</p>`).join('')}</main></body></html>`;
}

function answer(fieldPath: string, value: unknown, excerpt: string) {
  return { fieldPath, value, excerpt, locator: 'items[0]', occurrenceHint: 1 };
}

const SESSION_DATES = [
  answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
  answer('items[].schedules[].startDate', '2027-06-14', DATES_W1),
  answer('items[].schedules[].endDate', '2027-06-18', DATES_W1),
  answer('items[].schedules[].startDate', '2027-06-21', DATES_W2),
  answer('items[].schedules[].endDate', '2027-06-25', DATES_W2),
];

async function extract(lines: readonly string[], proposals: readonly unknown[]) {
  const { provider } = createReplayProvider(proposals);
  const result = await runTraverseExtraction({ content: page(lines), sourceRef: 'https://larkspur.example.test/summer', provider });
  expect(result.error).toBeUndefined();
  const items = assembleItems(result.proposals as ExtractionProposal[], { preparedText: preparedTextOf(result) });
  expect(items).toHaveLength(1);
  return { result, item: items[0]! };
}

describe('reading a time from text', () => {
  it('reads a time only when the text says which half of the day it is in', () => {
    expect([...timesStatedIn('Camp runs 9:00 AM - 3:30 PM every day.')].sort()).toEqual(['3:30 PM', '9:00 AM']);
    expect([...timesStatedIn('Hours: 9-3pm')].sort()).toEqual(['3:00 PM', '9:00 AM']);
    expect([...timesStatedIn('1-4pm workshop')].sort()).toEqual(['1:00 PM', '4:00 PM']);
    expect([...timesStatedIn('9 a.m. to noon')].sort()).toEqual(['12:00 PM', '9:00 AM']);
    expect([...timesStatedIn('15:00–17:30')].sort()).toEqual(['3:00 PM', '5:30 PM']);
    // Not stated: no half of the day, or not a time at all.
    expect([...timesStatedIn('8:30-3:00')]).toEqual([]);
    expect([...timesStatedIn('June 9-13, 2026')]).toEqual([]);
    expect([...timesStatedIn('Ages 5-12, 9 amazing weeks')]).toEqual([]);
  });

  it('stores one spelling and refuses a value with no half of the day', () => {
    expect(canonicalTime('9am')).toBe('9:00 AM');
    expect(canonicalTime('3:30 p.m.')).toBe('3:30 PM');
    expect(canonicalTime('15:00')).toBe('3:00 PM');
    expect(canonicalTime('9:00')).toBeNull();
    expect(canonicalTime('')).toBeNull();
    expect(textStatesTime('9:00 AM', DAILY)).toBe(true);
    expect(textStatesTime('10:00 AM', DAILY)).toBe(false);
  });
});

describe('the extraction schema asks for session times', () => {
  it('declares a start and an end time per session, both in the strict output schema the provider receives', () => {
    const paths = CAMP_TARGET_SCHEMA.map((field) => field.path);
    expect(paths).toContain('items[].schedules[].startTime');
    expect(paths).toContain('items[].schedules[].endTime');
    const schema = JSON.stringify(buildRelayExtractionSchema(CAMP_TARGET_SCHEMA));
    expect(schema).toContain('items[].schedules[].startTime');
    expect(schema).toContain('items[].schedules[].endTime');
  });
});

describe('a crawled session time', () => {
  it('is extracted with its own citation; one daily time stated once applies to every session', async () => {
    // The model gives the daily time on each session; Traverse keeps one copy
    // of a repeated proposal (same field, value and text).
    const { result, item } = await extract([DAILY, GAP, DATES_W1, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', DAILY),
      answer('items[].schedules[].endTime', '3:30 PM', DAILY),
      answer('items[].schedules[].startTime', '9:00 AM', DAILY),
      answer('items[].schedules[].endTime', '3:30 PM', DAILY),
    ]);
    expect(result.proposals.filter((p) => p.fieldPath.endsWith('Time'))).toHaveLength(2);
    expect(item.schedules.map((s) => [s.label, s.startTime, s.endTime, s.timeCitations.map((c) => c.excerpt)])).toEqual([
      [DATES_W1, '9:00 AM', '3:30 PM', [DAILY]],
      [DATES_W2, '9:00 AM', '3:30 PM', [DAILY]],
    ]);

    const inputs = assembledItemToDiffInputs(item);
    expect(inputs.extracted.schedules?.map((s) => [s.startTime, s.endTime])).toEqual([['9:00 AM', '3:30 PM'], ['9:00 AM', '3:30 PM']]);
    expect(inputs.rowCitations.schedules?.map((c) => [c.excerpt, c.times?.map((t) => t.excerpt)])).toEqual([[DATES_W1, [DAILY]], [DATES_W2, [DAILY]]]);
    expect(inputs.rowCitations.schedules?.[0]?.times?.[0]?.locator).toMatch(/^chars:\d+-\d+$/);
  });

  it('is left out, not defaulted, when the page does not state one', async () => {
    const { item } = await extract([DATES_W1, DATES_W2], SESSION_DATES);
    expect(item.schedules.map((s) => [s.startTime, s.endTime, s.timeCitations])).toEqual([[null, null, []], [null, null, []]]);
    const inputs = assembledItemToDiffInputs(item);
    expect(inputs.extracted.schedules?.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
    expect(inputs.rowCitations.schedules?.every((c) => c.times === undefined)).toBe(true);
  });

  it('is refused when its cited text does not state it, and the session is still proposed', async () => {
    const { item } = await extract([DATES_W1, DATES_W2, 'Ages 7 - 11'], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', 'Ages 7 - 11'),
      answer('items[].schedules[].endTime', '3:00 PM', 'Ages 7 - 11'),
    ]);
    expect(item.schedules).toHaveLength(2);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('the time is not stated in the cited text');
  });

  it('is refused with only one end stated', async () => {
    const { item } = await extract([DAILY, GAP, DATES_W1, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', DAILY),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('no end time was extracted');
  });

  it('stated with one session\'s dates goes to that session only, whatever row it arrived on', async () => {
    const w1 = 'Week 1: June 14 - June 18, 2027, 9:00 AM - 12:00 PM';
    const { item } = await extract([w1, DATES_W2], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      // Week 2 is listed first, so the one time pairs positionally with Week 2's row.
      answer('items[].schedules[].startDate', '2027-06-21', DATES_W2),
      answer('items[].schedules[].endDate', '2027-06-25', DATES_W2),
      answer('items[].schedules[].startDate', '2027-06-14', w1),
      answer('items[].schedules[].endDate', '2027-06-18', w1),
      answer('items[].schedules[].startTime', '9:00 AM', w1),
      answer('items[].schedules[].endTime', '12:00 PM', w1),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([
      ['2027-06-21', null, null],
      ['2027-06-14', '9:00 AM', '12:00 PM'],
    ]);
  });

  it('is not assigned when the page states several daily times without saying which session has which', async () => {
    const half = 'Half day: 9:00 AM - 12:00 PM.';
    const full = 'Full day: 9:00 AM - 3:00 PM.';
    const { item } = await extract([half, full, GAP, DATES_W1, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', half),
      answer('items[].schedules[].endTime', '12:00 PM', half),
      answer('items[].schedules[].startTime', '9:00 AM', full),
      answer('items[].schedules[].endTime', '3:00 PM', full),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('different time ranges outside the session lines');
  });
});

describe('a session list with an entry that could not be read', () => {
  it('fills a listing that has no sessions, and never replaces one that has', async () => {
    const UNDATED = 'Week 3: June 28 - July 2';
    const { item } = await extract([DATES_W1, DATES_W2, UNDATED], [
      ...SESSION_DATES,
      answer('items[].schedules[].startDate', 'June 28', UNDATED),
      answer('items[].schedules[].endDate', 'July 2', UNDATED),
    ]);
    // As before: the list is withheld whole.
    expect(item.schedules).toEqual([]);
    expect(item.partialSchedules?.map((s) => s.startDate)).toEqual(['2027-06-14', '2027-06-21']);
    expect(item.operatorWarnings.some((w) => w.startsWith('sessions change withheld:'))).toBe(true);

    const filled = fillEmptySessionList(item, { schedules: [] });
    expect(filled.schedules.map((s) => [s.startDate, s.endDate])).toEqual([['2027-06-14', '2027-06-18'], ['2027-06-21', '2027-06-25']]);
    expect(filled.operatorWarnings.some((w) => w.startsWith('sessions change withheld:'))).toBe(false);
    expect(filled.operatorWarnings).toContain('2 session(s) proposed for a listing that had none. Another entry was dropped, so the list may be missing one.');
    expect(filled.operatorWarnings.some((w) => w.includes('session entry dropped'))).toBe(true);
    expect(filled.droppedEntries.at(-1)).toMatch(/^sessions: 2 proposed, but at least one more entry on the page was left out/);
    const inputs = assembledItemToDiffInputs(filled);
    const empty = { schedules: [], pricing: [], ageGroups: [], campTypes: [], categories: [] } as unknown as Camp;
    const diff = computeDiff(empty, { schedules: inputs.extracted.schedules }, inputs.confidence, inputs.excerpts);
    expect(diff.schedules?.mode).toBe('populate');
    expect(diff.schedules?.new).toHaveLength(2);

    const stored = [{ id: 's1', label: 'Week 1', startDate: '2027-06-14', endDate: '2027-06-18', startTime: null, endTime: null, earlyDropOff: null, latePickup: null }];
    expect(fillEmptySessionList(item, { schedules: stored })).toBe(item);
    // A complete list is left alone.
    const whole = (await extract([DATES_W1, DATES_W2], SESSION_DATES)).item;
    expect(whole.partialSchedules).toBeUndefined();
    expect(fillEmptySessionList(whole, { schedules: [] })).toBe(whole);
  });
});

describe('a time placed by where its text is', () => {
  it('is refused when one text gives several sessions\' times at once', async () => {
    const line = 'June 14 - June 18, 2027: 9:00 AM - 12:00 PM; June 21 - June 25, 2027: 1:00 PM - 4:00 PM';
    const { item } = await extract([line], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', line),
      answer('items[].schedules[].endDate', '2027-06-18', line),
      answer('items[].schedules[].startTime', '9:00 AM', line),
      answer('items[].schedules[].endTime', '12:00 PM', line),
      answer('items[].schedules[].startDate', '2027-06-21', line),
      answer('items[].schedules[].endDate', '2027-06-25', line),
      answer('items[].schedules[].startTime', '1:00 PM', line),
      answer('items[].schedules[].endTime', '4:00 PM', line),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('as its one time range');
  });

  it('stated with one session\'s ordinal dates stays on that session', async () => {
    const w1 = 'Week 1: June 14th - 18th, 2027 from 9:00 AM - 12:00 PM';
    const { item } = await extract([w1, DATES_W2], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', w1),
      answer('items[].schedules[].endDate', '2027-06-18', w1),
      answer('items[].schedules[].startTime', '9:00 AM', w1),
      answer('items[].schedules[].endTime', '12:00 PM', w1),
      answer('items[].schedules[].startDate', '2027-06-21', DATES_W2),
      answer('items[].schedules[].endDate', '2027-06-25', DATES_W2),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', null, null]]);
  });

  it.each([
    'All sessions run 9:00 AM - 3:30 PM.',
    'Hours for all weeks: 9:00 AM - 3:30 PM.',
    'Each week 9 am - 3:30 pm.',
  ])('a daily time stated for every session ("%s") applies to each', async (daily) => {
    const { item } = await extract([daily, GAP, DATES_W1, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', daily),
      answer('items[].schedules[].endTime', '3:30 PM', daily),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([['9:00 AM', '3:30 PM'], ['9:00 AM', '3:30 PM']]);
  });

  it('naming one session on a line of its own is not applied to every session', async () => {
    const hours = 'Week 1 hours: 9:00 AM - 12:00 PM';
    const { item } = await extract([DATES_W1, DATES_W2, hours], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', hours),
      answer('items[].schedules[].endTime', '12:00 PM', hours),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });
});

describe('a time is not guessed', () => {
  async function extractHtml(html: string, proposals: readonly unknown[]) {
    const { provider } = createReplayProvider(proposals);
    const result = await runTraverseExtraction({ content: html, sourceRef: 'https://larkspur.example.test/summer', provider });
    return assembleItems(result.proposals as ExtractionProposal[], { preparedText: preparedTextOf(result) })[0]!;
  }
  const NAME = answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp');

  it('a table row that states a time gives it to its own session only; a "TBD" row gets none', async () => {
    const r1d = 'June 14 - June 18, 2027'; const r1t = '9:00 AM - 12:00 PM'; const r2d = 'June 21 - June 25, 2027';
    const html = `<html><body><h1>Larkspur Meadow Day Camp</h1><table><tr><th>Dates</th><th>Hours</th></tr><tr><td>${r1d}</td><td>${r1t}</td></tr><tr><td>${r2d}</td><td>TBD</td></tr></table></body></html>`;
    const item = await extractHtml(html, [
      NAME,
      answer('items[].schedules[].startDate', '2027-06-14', r1d), answer('items[].schedules[].endDate', '2027-06-18', r1d),
      answer('items[].schedules[].startTime', '9:00 AM', r1t), answer('items[].schedules[].endTime', '12:00 PM', r1t),
      answer('items[].schedules[].startDate', '2027-06-21', r2d), answer('items[].schedules[].endDate', '2027-06-25', r2d),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', null, null]]);
  });

  it('a narrow citation from one session\'s own line stays on that session', async () => {
    const w1 = 'Week 1: June 14 - June 18, 2027 (early start 7:30am-12:30pm)';
    const { item } = await extract([w1, DATES_W2], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', 'Week 1: June 14 - June 18, 2027'),
      answer('items[].schedules[].endDate', '2027-06-18', 'Week 1: June 14 - June 18, 2027'),
      answer('items[].schedules[].startTime', '7:30 AM', '7:30am-12:30pm'),
      answer('items[].schedules[].endTime', '12:30 PM', '7:30am-12:30pm'),
      answer('items[].schedules[].startDate', '2027-06-21', DATES_W2),
      answer('items[].schedules[].endDate', '2027-06-25', DATES_W2),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', '7:30 AM', '12:30 PM'], ['2027-06-21', null, null]]);
  });

  it('a start from one line and an end from another is not a range the page states', async () => {
    const am = 'Morning camp 9:00 AM - 12:00 PM'; const pm = 'Afternoon camp 1:00 PM - 4:00 PM';
    const { item } = await extract([DATES_W1, DATES_W2, am, pm], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', am),
      answer('items[].schedules[].endTime', '4:00 PM', pm),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('cited from different text');
  });

  it('a start and end from one text that states a different range (drop-off to pickup) are refused', async () => {
    const day = 'Drop-off 8:00 AM, camp 9:00 AM - 3:00 PM, pickup by 5:00 PM.';
    const { item } = await extract([DATES_W1, DATES_W2, day], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '8:00 AM', day),
      answer('items[].schedules[].endTime', '5:00 PM', day),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });

  it('a range whose end is not after its start ("09:00 - 03:00") is refused, not read as 9 AM to 3 AM', async () => {
    const daily = 'Camp hours 09:00 - 03:00 daily';
    const { item } = await extract([DATES_W1, DATES_W2, daily], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '09:00', daily),
      answer('items[].schedules[].endTime', '03:00', daily),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });

  it('a daily time between session lines is not applied to every session', async () => {
    const hours = 'Hours: 9:00 AM - 12:00 PM';
    const { item } = await extract([DATES_W1, hours, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', hours),
      answer('items[].schedules[].endTime', '12:00 PM', hours),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });

  it('without the page text, no daily time is applied to every session', async () => {
    const { result } = await extract([DAILY, GAP, DATES_W1, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '9:00 AM', DAILY),
      answer('items[].schedules[].endTime', '3:30 PM', DAILY),
    ]);
    const item = assembleItems(result.proposals as ExtractionProposal[])[0]!;
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });

  it('two different times cited on one session\'s line leave that session without a time', async () => {
    const w1 = 'Week 1: June 14 - June 18, 2027. Mon 9:00 AM - 12:00 PM; Fri 1:00 PM - 4:00 PM';
    const { item } = await extract([w1, DATES_W2], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', 'Week 1: June 14 - June 18, 2027'),
      answer('items[].schedules[].endDate', '2027-06-18', 'Week 1: June 14 - June 18, 2027'),
      answer('items[].schedules[].startTime', '9:00 AM', 'Mon 9:00 AM - 12:00 PM'),
      answer('items[].schedules[].endTime', '12:00 PM', 'Mon 9:00 AM - 12:00 PM'),
      answer('items[].schedules[].startDate', '2027-06-21', DATES_W2),
      answer('items[].schedules[].endDate', '2027-06-25', DATES_W2),
      answer('items[].schedules[].startTime', '1:00 PM', 'Fri 1:00 PM - 4:00 PM'),
      answer('items[].schedules[].endTime', '4:00 PM', 'Fri 1:00 PM - 4:00 PM'),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('its line states other times too');
  });

  it('a time cited from a line whose other times are an aside in parentheses is that line\'s own', async () => {
    const times = 'Times: 9 a.m. to 4 p.m. (optional before and/or after care 7:30-9 a.m. and/or 4-5:30 p.m.)';
    const cited = [answer('items[].schedules[].startTime', '9:00 AM', 'Times: 9 a.m. to 4 p.m.'), answer('items[].schedules[].endTime', '4:00 PM', 'Times: 9 a.m. to 4 p.m.')];
    const above = await extract([times, GAP, DATES_W1, DATES_W2], [...SESSION_DATES, ...cited]);
    expect(above.item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([['9:00 AM', '4:00 PM'], ['9:00 AM', '4:00 PM']]);
    // An aside cited as the session's own time is not.
    const care = await extract([times, GAP, DATES_W1, DATES_W2], [
      ...SESSION_DATES,
      answer('items[].schedules[].startTime', '7:30 AM', '7:30-9 a.m.'),
      answer('items[].schedules[].endTime', '9:00 AM', '7:30-9 a.m.'),
    ]);
    expect(care.item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });

  it('a time on the line under the one line that carries every session is the time of all of them', async () => {
    const dates = 'Dates: June 14-18 or June 21-25, 2027';
    const both = [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', dates), answer('items[].schedules[].endDate', '2027-06-18', dates),
      answer('items[].schedules[].startDate', '2027-06-21', dates), answer('items[].schedules[].endDate', '2027-06-25', dates),
      answer('items[].schedules[].startTime', '9:00 AM', 'Times: 9 a.m. to 4 p.m.'), answer('items[].schedules[].endTime', '4:00 PM', 'Times: 9 a.m. to 4 p.m.'),
    ];
    const under = await extract([dates, 'Times: 9 a.m. to 4 p.m. (optional after care 4-5:30 p.m.)', 'Location: Northwest Denver Campus'], both);
    expect(under.item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', '9:00 AM', '4:00 PM'], ['2027-06-21', '9:00 AM', '4:00 PM']]);
    // Further down the page it may be about something else.
    const below = await extract([dates, 'Location: Northwest Denver Campus', 'Times: 9 a.m. to 4 p.m.'], both);
    expect(below.item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null], [null, null]]);
  });

});

describe('a time belongs to a session only when the page text settles it', () => {
  async function fromHtml(body: string, proposals: readonly unknown[]) {
    const { provider } = createReplayProvider(proposals);
    const result = await runTraverseExtraction({ content: `<html><body><main><h1>Larkspur Meadow Day Camp</h1>${body}</main></body></html>`, sourceRef: 'https://larkspur.example.test/summer', provider });
    return assembleItems(result.proposals as ExtractionProposal[], { preparedText: preparedTextOf(result) })[0]!;
  }
  const NAME = answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp');
  const D1 = 'June 14 - June 18, 2027'; const D2 = 'June 21 - June 25, 2027';
  const dates = [
    answer('items[].schedules[].startDate', '2027-06-14', D1), answer('items[].schedules[].endDate', '2027-06-18', D1),
    answer('items[].schedules[].startDate', '2027-06-21', D2), answer('items[].schedules[].endDate', '2027-06-25', D2),
  ];
  const time = (start: string, end: string, text: string) => [answer('items[].schedules[].startTime', start, text), answer('items[].schedules[].endTime', end, text)];
  const shape = (item: Awaited<ReturnType<typeof fromHtml>>) => item.schedules.map((s) => [s.startDate, s.startTime, s.endTime]);

  // The layout a review found leaking: each card a run of paragraphs, its time on a line of its own.
  const CARDS = `<p>${D1}</p><p>Morning explorers</p><p>9:00 AM - 12:00 PM</p><p>${D2}</p><p>Afternoon makers</p><p>1:00 PM - 4:00 PM</p>`;

  // One card's position does not say whose time it is. The whole page does:
  // no time above the first session and one range under each is a list of
  // sessions with their hours under them. That is read from the page text,
  // so it holds whichever times the model returned.
  it('H1: cards with each time under its dates: each session gets the time under it', async () => {
    const item = await fromHtml(CARDS, [NAME, ...dates, ...time('9:00 AM', '12:00 PM', '9:00 AM - 12:00 PM'), ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', '1:00 PM', '4:00 PM']]);
  });

  it('H1: the same cards with only the first card\'s time extracted: the first card gets its own, never the next card\'s', async () => {
    const item = await fromHtml(CARDS, [NAME, ...dates, ...time('9:00 AM', '12:00 PM', '9:00 AM - 12:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', null, null]]);
  });

  it('H1: cards with each time above its dates give no session a time, whichever times were extracted', async () => {
    const D3 = 'June 28 - July 2, 2027';
    const above = `<p>9:00 AM - 12:00 PM</p><p>${D1}</p><p>1:00 PM - 4:00 PM</p><p>${D2}</p><p>8:30 AM - 3:00 PM</p><p>${D3}</p>`;
    const three = [...dates, answer('items[].schedules[].startDate', '2027-06-28', D3), answer('items[].schedules[].endDate', '2027-07-02', D3)];
    const none = [['2027-06-14', null, null], ['2027-06-21', null, null], ['2027-06-28', null, null]];
    // With the first time missing from the answer, the other two sit under sessions that are not theirs.
    expect(shape(await fromHtml(above, [NAME, ...three, ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM'), ...time('8:30 AM', '3:00 PM', '8:30 AM - 3:00 PM')]))).toEqual(none);
    expect(shape(await fromHtml(above, [NAME, ...three, ...time('9:00 AM', '12:00 PM', '9:00 AM - 12:00 PM'), ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM'), ...time('8:30 AM', '3:00 PM', '8:30 AM - 3:00 PM')]))).toEqual(none);
  });

  it('H1: two times under one session settle nothing for any session', async () => {
    const item = await fromHtml(`<p>${D1}</p><p>Half day 9:00 AM - 12:00 PM</p><p>Full day 9:00 AM - 3:00 PM</p><p>${D2}</p><p>1:00 PM - 4:00 PM</p>`,
      [NAME, ...dates, ...time('9:00 AM', '12:00 PM', 'Half day 9:00 AM - 12:00 PM'), ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('H1: a card with its time above its dates gives it to no session', async () => {
    const item = await fromHtml(`<h2>Week 1</h2><p>9:00 AM - 12:00 PM</p><p>${D1}</p><h2>Week 2</h2><p>${D2}</p><p>Times to be announced</p>`,
      [NAME, ...dates, ...time('9:00 AM', '12:00 PM', '9:00 AM - 12:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('H1: a header-less table laid out cell by cell gives each row the time after its dates', async () => {
    const item = await fromHtml(`<table><tr><td>${D1}</td><td>9:00 AM - 12:00 PM</td></tr><tr><td>${D2}</td><td>1:00 PM - 4:00 PM</td></tr></table>`,
      [NAME, ...dates, ...time('9:00 AM', '12:00 PM', '9:00 AM - 12:00 PM'), ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', '1:00 PM', '4:00 PM']]);
  });

  it('a 24-hour model answer counts when the cited text states that time with am/pm, and not otherwise', async () => {
    const w1 = `Week 1: ${D1}, 9:00 AM - 12:00 PM`;
    const w2 = `Week 2: ${D2}, 13:00 - 16:00`;
    const item = await fromHtml(`<ul><li>${w1}</li><li>${w2}</li></ul>`, [
      NAME,
      answer('items[].schedules[].startDate', '2027-06-14', w1), answer('items[].schedules[].endDate', '2027-06-18', w1),
      ...time('09:00', '12:00', w1),
      answer('items[].schedules[].startDate', '2027-06-21', w2), answer('items[].schedules[].endDate', '2027-06-25', w2),
      ...time('13:00', '16:00', w2),
    ]);
    // Week 2's text states 24-hour times only; 16:00 reads as 4 PM but 13:00 - 16:00 is a stated range, so both count.
    expect(shape(item)).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', '1:00 PM', '4:00 PM']]);
    const unstated = await fromHtml(`<ul><li>Week 1: ${D1}, 9 - 12</li></ul>`, [
      NAME,
      answer('items[].schedules[].startDate', '2027-06-14', `Week 1: ${D1}, 9 - 12`), answer('items[].schedules[].endDate', '2027-06-18', `Week 1: ${D1}, 9 - 12`),
      ...time('09:00', '12:00', `Week 1: ${D1}, 9 - 12`),
    ]);
    expect(shape(unstated)).toEqual([['2027-06-14', null, null]]);
  });

  it('a time on the session\'s own date line is that session\'s only', async () => {
    const w1 = `Week 1: ${D1}, 9:00 AM - 12:00 PM`;
    const item = await fromHtml(`<p>${w1}</p><h3>Next</h3><p>${D2}</p>`, [
      NAME,
      answer('items[].schedules[].startDate', '2027-06-14', w1), answer('items[].schedules[].endDate', '2027-06-18', w1),
      answer('items[].schedules[].startDate', '2027-06-21', D2), answer('items[].schedules[].endDate', '2027-06-25', D2),
      ...time('9:00 AM', '12:00 PM', w1),
    ]);
    expect(shape(item)).toEqual([['2027-06-14', '9:00 AM', '12:00 PM'], ['2027-06-21', null, null]]);
    expect(item.schedules[0]!.timePageWideLine).toBeUndefined();
  });

  // The layout a review found leaking: the last card's own time, two lines after the last session line.
  it('H1 (round 5): the last card\'s own time below the session list is never every session\'s', async () => {
    const page = `<h2>Sessions</h2><p>${D1}</p><p>Morning explorers. Times TBA.</p><p>${D2}</p><p>Afternoon makers</p><p>1:00 PM - 4:00 PM</p>`;
    const item = await fromHtml(page, [NAME, ...dates, ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
    const variant = `<h2>Sessions</h2><p>${D1}</p><p>Morning explorers. Times TBA.</p><p>${D2}</p><p>Afternoon makers</p><p>Ages 8-12</p><p>1:00 PM - 4:00 PM</p>`;
    expect(shape(await fromHtml(variant, [NAME, ...dates, ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM')]))).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('H1 (round 5): no page-wide time when no session\'s dates could be placed on the page', () => {
    const text = '# Camp\n\nCamp runs 9:00 AM - 3:00 PM.\n\nMore below.';
    const at = (excerpt: string) => { const i = text.indexOf(excerpt); return `chars:${i}-${i + excerpt.length}`; };
    const proposal = (fieldPath: string, candidateValue: unknown, excerpt: string, locator: string): ExtractionProposal =>
      ({ fieldPath, candidateValue, provenance: { excerpt, locator }, extractor: 'test' } as ExtractionProposal);
    // The dates' citations point past the end of this text: no session line can be placed.
    const item = assembleItems([
      proposal('items[].name', 'Camp', 'Camp', at('Camp')),
      proposal('items[].schedules[].startDate', '2027-06-14', D1, 'chars:900-923'),
      proposal('items[].schedules[].endDate', '2027-06-18', D1, 'chars:900-923'),
      proposal('items[].schedules[].startTime', '9:00 AM', 'Camp runs 9:00 AM - 3:00 PM.', at('Camp runs 9:00 AM - 3:00 PM.')),
      proposal('items[].schedules[].endTime', '3:00 PM', 'Camp runs 9:00 AM - 3:00 PM.', at('Camp runs 9:00 AM - 3:00 PM.')),
    ], { preparedText: text })[0]!;
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([[null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('no session\'s dates could be placed');
  });

  it('a time whose line carries several sessions\' dates is refused', async () => {
    const line = `${D1} and ${D2}: 9:00 AM - 3:00 PM`;
    const item = await fromHtml(`<p>${line}</p>`, [
      NAME,
      answer('items[].schedules[].startDate', '2027-06-14', D1), answer('items[].schedules[].endDate', '2027-06-18', D1),
      answer('items[].schedules[].startDate', '2027-06-21', D2), answer('items[].schedules[].endDate', '2027-06-25', D2),
      ...time('9:00 AM', '3:00 PM', '9:00 AM - 3:00 PM'),
    ]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
    expect(item.operatorWarnings.join('\n')).toContain('carries several sessions');
  });

  it('M2: office hours are not the camp day, on the line or under its heading', async () => {
    for (const body of [`<p>Office hours 9am-5pm</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`, `<h2>Contact us</h2><p>Monday to Friday 9am-5pm</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`]) {
      const text = body.includes('Office') ? 'Office hours 9am-5pm' : 'Monday to Friday 9am-5pm';
      const item = await fromHtml(body, [NAME, ...dates, ...time('9:00 AM', '5:00 PM', text)]);
      expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
    }
  });

  it('M2: a page-wide time carries its line, and the proposal row says so', async () => {
    const item = await fromHtml(`<p>Camp runs 9:00 AM - 3:00 PM.</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`,
      [NAME, ...dates, ...time('9:00 AM', '3:00 PM', 'Camp runs 9:00 AM - 3:00 PM.')]);
    expect(item.schedules.map((s) => s.timePageWideLine)).toEqual(['Camp runs 9:00 AM - 3:00 PM.', 'Camp runs 9:00 AM - 3:00 PM.']);
    expect(assembledItemToDiffInputs(item).rowCitations.schedules?.map((c) => c.timePageWide)).toEqual(['Camp runs 9:00 AM - 3:00 PM.', 'Camp runs 9:00 AM - 3:00 PM.']);
  });

  it('H1: a daily time is not applied when the page states another range anywhere outside the session lines (even one not extracted)', async () => {
    const item = await fromHtml(`<p>Camp runs 9:00 AM - 3:00 PM.</p><p>Extended care 3:00 PM - 5:30 PM is extra.</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`,
      [NAME, ...dates, ...time('9:00 AM', '3:00 PM', 'Camp runs 9:00 AM - 3:00 PM.')]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('H1: a daily time stated once, away from the session lines, still applies to every session', async () => {
    const item = await fromHtml(`<p>Camp runs 9:00 AM - 3:00 PM.</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`,
      [NAME, ...dates, ...time('9:00 AM', '3:00 PM', 'Camp runs 9:00 AM - 3:00 PM.')]);
    expect(shape(item)).toEqual([['2027-06-14', '9:00 AM', '3:00 PM'], ['2027-06-21', '9:00 AM', '3:00 PM']]);
  });

  it('H2: a narrow citation of one of two ranges on a line ("half-day 9am-12pm / full-day 9am-3pm") is refused', async () => {
    const line = 'Half-day 9am-12pm / full-day 9am-3pm';
    const item = await fromHtml(`<p>${line}</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`, [NAME, ...dates, ...time('9:00 AM', '3:00 PM', '9am-3pm')]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('H2: "Morning camp 9-12; afternoon camp 1-4" cited as "1:00 PM - 4:00 PM" is refused', async () => {
    const line = 'Morning camp 9:00 AM - 12:00 PM; afternoon camp 1:00 PM - 4:00 PM';
    const item = await fromHtml(`<p>${line}</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`, [NAME, ...dates, ...time('1:00 PM', '4:00 PM', '1:00 PM - 4:00 PM')]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('H2: a session\'s own line offering half-day or full-day, narrowly cited, is refused', async () => {
    const w1 = `Week 1: ${D1}, half-day 9am-12pm or full-day 9am-3pm`;
    const item = await fromHtml(`<p>${w1}</p><h3>Next</h3><p>${D2}</p>`, [
      NAME,
      answer('items[].schedules[].startDate', '2027-06-14', `Week 1: ${D1}`), answer('items[].schedules[].endDate', '2027-06-18', `Week 1: ${D1}`),
      answer('items[].schedules[].startDate', '2027-06-21', D2), answer('items[].schedules[].endDate', '2027-06-25', D2),
      ...time('9:00 AM', '3:00 PM', 'full-day 9am-3pm'),
    ]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

  it('F4: a time line that states other dates ("Summer hours ..., July 5 - August 20, 2027") is not applied to June sessions', async () => {
    const line = 'Summer hours 9am-3pm, July 5 - August 20, 2027';
    const item = await fromHtml(`<p>${line}</p><h2>Sessions</h2><p>${D1}</p><h3>Next</h3><p>${D2}</p>`, [NAME, ...dates, ...time('9:00 AM', '3:00 PM', line)]);
    expect(shape(item)).toEqual([['2027-06-14', null, null], ['2027-06-21', null, null]]);
  });

});

describe('one session listed twice', () => {
  it('a summary line and a card with the time are one session with that time', async () => {
    const summary = 'At a glance: June 14 - June 18, 2027';
    const card = 'Week 1: June 14 - June 18, 2027, 9:00 AM - 3:00 PM';
    const { item } = await extract([summary, card], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', summary), answer('items[].schedules[].endDate', '2027-06-18', summary),
      answer('items[].schedules[].startDate', '2027-06-14', card), answer('items[].schedules[].endDate', '2027-06-18', card),
      answer('items[].schedules[].startTime', '9:00 AM', card), answer('items[].schedules[].endTime', '3:00 PM', card),
    ]);
    expect(item.schedules.map((s) => [s.startDate, s.startTime, s.endTime])).toEqual([['2027-06-14', '9:00 AM', '3:00 PM']]);
  });

  it('a morning and an afternoon session on the same dates stay two sessions', async () => {
    const am = 'Morning: June 14 - June 18, 2027, 9:00 AM - 12:00 PM';
    const pm = 'Afternoon: June 14 - June 18, 2027, 1:00 PM - 4:00 PM';
    const { item } = await extract([am, pm], [
      answer('items[].name', 'Larkspur Meadow Day Camp', 'Larkspur Meadow Day Camp'),
      answer('items[].schedules[].startDate', '2027-06-14', am), answer('items[].schedules[].endDate', '2027-06-18', am),
      answer('items[].schedules[].startTime', '9:00 AM', am), answer('items[].schedules[].endTime', '12:00 PM', am),
      answer('items[].schedules[].startDate', '2027-06-14', pm), answer('items[].schedules[].endDate', '2027-06-18', pm),
      answer('items[].schedules[].startTime', '1:00 PM', pm), answer('items[].schedules[].endTime', '4:00 PM', pm),
    ]);
    expect(item.schedules.map((s) => [s.startTime, s.endTime])).toEqual([['9:00 AM', '12:00 PM'], ['1:00 PM', '4:00 PM']]);
  });
});

describe('a later crawl and a stored session time', () => {
  const stored = [{ id: 's1', label: DATES_W1, startDate: '2027-06-14', endDate: '2027-06-18', startTime: '9:00 AM', endTime: '3:00 PM', earlyDropOff: null, latePickup: null }];
  const crawled = (startTime: string | null, endTime: string | null) => [{ label: DATES_W1, startDate: '2027-06-14', endDate: '2027-06-18', startTime, endTime, earlyDropOff: null, latePickup: null }];
  const camp = { schedules: stored } as unknown as Camp;

  it('keeps the stored time when the page does not state one, so nothing is proposed', () => {
    expect(keepUnstatedSessionTimes(stored, crawled(null, null))).toEqual(crawled('9:00 AM', '3:00 PM'));
    expect(computeDiff(camp, { schedules: crawled(null, null) } as never, {}).schedules).toBeUndefined();
  });

  it('proposes a different stated time for review', () => {
    const changes = computeDiff(camp, { schedules: crawled('8:30 AM', '2:30 PM') } as never, {});
    expect((changes.schedules?.new as { startTime: string }[])[0]!.startTime).toBe('8:30 AM');
  });

  it.each([
    ['Gear-Up', '2027 Program Dates: 6/14/2027 - 6/18/2027'],
    ['Competitive Skills full-day camp', 'June 14–18, 2027'],
    ['Gear-Up', 'June session'],
    ['Gear-Up', 'Date June 14th to June 18th, 2027'],
    ['Week 1', 'Week 01: *June 14-18 (5-day camp week)'],
    ['Session I', 'Session I: June 14th - June 18th, 2027'],
  ])('preserves the title and hours of %s when the week is unambiguous', (title, label) => {
    const current = { schedules: [{ ...stored[0], label: title }] } as unknown as Camp;
    const read = { ...crawled(null, null)[0], label };
    expect(computeDiff(current, { schedules: [read] } as never, {}).schedules).toBeUndefined();
    const changed = { ...read, startTime: '8:30 AM', endTime: '2:30 PM' };
    const changes = computeDiff(current, { schedules: [changed] } as never, {}, {}, {}, '', {},
      { schedules: [{ excerpt: label }] });
    expect(changes.schedules?.new).toEqual([{ ...changed, label: title }]);
    expect(changes.schedules?.rowCitations).toEqual([{ excerpt: label }]);
  });

  it('withholds a single date summary for simultaneous tracks without copying hours to a new track', () => {
    const morning = { ...stored[0], label: 'Morning', endTime: '12:00 PM' };
    const afternoon = { ...stored[0], label: 'Afternoon', startTime: '1:00 PM' };
    const current = { schedules: [morning, afternoon] } as unknown as Camp;
    const read = { ...crawled(null, null)[0], label: 'June 14–18, 2027' };
    const warnings: string[] = [];
    expect(computeDiff(current, { schedules: [read] } as never, {}, {}, {}, '', {}, {}, warnings).schedules).toBeUndefined();
    expect(warnings.join(' ')).toContain('Session change withheld');
    const other = { ...read, label: 'Other: June 14–18' };
    expect(computeDiff(camp, { schedules: [other] } as never, {}).schedules?.new).toEqual([other]);
  });
});

describe('a session’s own grades in a crawl', () => {
  it('compare only when a session has them, and stay when a crawl states none', async () => {
    const { scheduleDomainIdentity } = await import('@/lib/ingestion/diff-policy');
    const plain = { label: 'Week 1', startDate: '2027-06-07', endDate: '2027-06-11', startTime: null, endTime: null, earlyDropOff: null, latePickup: null };
    // A session without grades compares exactly as before grades existed.
    expect(scheduleDomainIdentity({ ...plain, minGrade: null, maxGrade: null })).toEqual(scheduleDomainIdentity(plain));
    expect(scheduleDomainIdentity({ ...plain, minGrade: 2, maxGrade: 6 })).not.toEqual(scheduleDomainIdentity(plain));
    const stored = [{ ...plain, minGrade: 2, maxGrade: 6 }];
    expect(keepUnstatedSessionTimes(stored, [plain])).toEqual([{ ...plain, minGrade: 2, maxGrade: 6 }]);
    expect(keepUnstatedSessionTimes(stored, [{ ...plain, minGrade: 3, maxGrade: 5 }])).toEqual([{ ...plain, minGrade: 3, maxGrade: 5 }]);
  });
});
