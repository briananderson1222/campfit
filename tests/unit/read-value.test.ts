/**
 * The order of the daily batch: how much a listing needs a read, against how
 * often a read of its page works and what one costs. And the pause after
 * three failed reads in a row.
 */
import { expect, it } from 'vitest';
import { failedRun, readNeed, readRecord, readValue, typicalCost, typicalTokens } from '@/lib/admin/read-value';
import { dailyBatch, planSource, readOrder } from '@/lib/admin/refresh-plan';
import { READING_RULES_VERSION } from '@/lib/ingestion/content-fingerprint';

const url = 'https://camp.example/summer';
const day = 86400000;
const now = Date.parse('2026-12-18T18:00:00Z');
const read = (status: string, tokens: number | null, at = url) => ({ at: new Date(now).toISOString(), status, model: 'm', partial: false, url: at, tokens });

it('counts only reads of the current page that reached the model', () => {
  const record = readRecord([
    read('ok', 3000), read('error', 5000), read('no_changes', 1000),
    read('no_changes', null),                    // unchanged page, no model call
    read('error', null),                         // the page could not be fetched
    read('ok', 9000, 'https://camp.example/old'), // another link
  ], url);
  expect(record).toEqual({ reads: 3, worked: 2, tokens: 3000 });
  expect(readRecord(null, url)).toEqual({ reads: 0, worked: 0, tokens: null });
  expect(typicalTokens([record, { reads: 1, worked: 1, tokens: 1000 }, { reads: 0, worked: 0, tokens: null }])).toBe(1000);
  expect(typicalTokens([])).toBe(0);
});

it('measures need as how far past its own interval a listing is', () => {
  const need = (days: number, intervalDays: number) => readNeed({ now, lastAttempt: now - days * day, intervalDays, changed: false, visible: true });
  expect(need(14, 14)).toBe(1);
  expect(need(28, 14)).toBe(2);
  // Ten days late on a weekly listing is later than nineteen on a fortnightly one.
  expect(need(10, 7)).toBeGreaterThan(need(19, 14));
  expect(readNeed({ now, lastAttempt: now - day, intervalDays: 14, changed: true, visible: true })).toBe(3);
  expect(readNeed({ now, lastAttempt: null, intervalDays: 14, changed: false, visible: true })).toBe(2);
  expect(readNeed({ now, lastAttempt: null, intervalDays: 30, changed: false, visible: false })).toBe(1);
});

it('weighs need by the odds a read works and by its cost, within bounds', () => {
  const value = (record: { reads: number; worked: number; tokens: number | null }, need = 1) => readValue({ need, record, typical: 3000 });
  expect(value({ reads: 0, worked: 0, tokens: null })).toMatchObject({ odds: 0.5, cost: 1, score: 0.5 });
  // A page that reads cleanly goes ahead of one that keeps failing.
  expect(value({ reads: 5, worked: 4, tokens: 3000 }).score).toBeGreaterThan(value({ reads: 2, worked: 0, tokens: 3000 }).score);
  // A costly page waits behind a cheap one, but never more than twice as long for its size.
  expect(value({ reads: 3, worked: 3, tokens: 30000 }).cost).toBe(2);
  expect(value({ reads: 3, worked: 3, tokens: 100 }).cost).toBe(0.5);
  // Waiting catches up: the failing, costly page at four times its interval outranks a clean page just due.
  expect(value({ reads: 2, worked: 0, tokens: 12000 }, 4.5).score).toBeGreaterThan(value({ reads: 5, worked: 4, tokens: 3000 }, 1).score * 0.75);
  expect(readValue({ need: 1, record: { reads: 0, worked: 0, tokens: null }, typical: 3000, free: true }).cost).toBe(0.5);
});

it('counts failed reads in a row on the current page', () => {
  expect(failedRun([read('error', 4000), read('error', null), read('error', 2000), read('ok', 1000)], url)).toBe(3);
  expect(failedRun([read('error', 4000), read('ok', 1000), read('error', 2000)], url)).toBe(1);
  expect(failedRun([read('error', 4000), read('error', 4000, 'https://camp.example/old'), read('error', 1)], url)).toBe(1);
  expect(failedRun(undefined, url)).toBe(0);
});

const row = {
  id: '1', name: 'Music', area: 'boulder', websiteUrl: url, draft: false, visible: true, named: true, valid: true,
  eligible: true, changed: false, dates: true, interest: false, pending: false, conflict: false, opens: null as Date | null,
  completed: null, tried: new Date(now - 20 * day), error: null as string | null,
};
const attempt = (id: string, error: string, rules: number | undefined = READING_RULES_VERSION) => ({ id, url, status: 'error', error, skipped: null, rules });
const CUT = 'No usable answer. The response reached its length limit.';
const NO_MATCH = 'traverse-recrawl:ambiguous-multi-item: page has 2 items and 0 name-matched "x"';
const NO_ITEMS = 'traverse-recrawl:no-items: traverse extracted zero items from this page';

it('pauses a listing after three failed reads in a row, whatever went wrong each time', () => {
  // Three different failures never repeat one, so the older rule did not pause.
  const mixed = {
    ...row, error: NO_ITEMS,
    attempts: [attempt('3', NO_ITEMS), attempt('2', NO_MATCH), attempt('1', CUT)],
    reads: [read('error', 4000), read('error', 3900), read('error', 4096)],
  };
  expect(planSource(mixed, now)).toMatchObject({ hold: 'Check source', due: false, failedRun: 3 });
  // Two in a row is not three.
  expect(planSource({ ...mixed, reads: mixed.reads.slice(0, 2).concat(read('ok', 2000)) }, now)).toMatchObject({ hold: null, due: true, failedRun: 2 });
  // Staff corrected the link: read it again.
  expect(planSource({ ...mixed, changed: true }, now)).toMatchObject({ hold: null, due: true });
  // The newest failure came before the reading rules changed: one more read.
  expect(planSource({ ...mixed, attempts: [attempt('3', NO_ITEMS, READING_RULES_VERSION - 1), ...mixed.attempts.slice(1)] }, now).hold).toBeNull();
  // A page that cannot be reached is not a reading failure. New rules do not release it.
  const blocked = { ...row, error: 'http-error: HTTP 403', attempts: [attempt('2', 'http-error: HTTP 403', undefined), attempt('1', 'http-error: HTTP 403', undefined)] };
  expect(planSource(blocked, now).hold).toBe('Check source');
});

it('reports what a page has cost and where that puts it', () => {
  const plan = planSource({ ...row, reads: [read('ok', 6000), read('error', 6000)] }, now, [], 3000);
  expect(plan.record).toEqual({ reads: 2, worked: 1, tokens: 6000 });
  // 20 days on a 14-day interval, even odds, twice the usual cost.
  expect(plan.value.need).toBeCloseTo(20 / 14);
  expect(plan.value).toMatchObject({ odds: 0.5, cost: 2 });
  expect(plan.value.score).toBeCloseTo((20 / 14) * 0.5 / 2);
});

it('reads due listings by value, an opening first, and passes nothing over for good', () => {
  const at = (days: number) => new Date(now - days * day);
  const plan = (id: string, fields: Partial<typeof row> & Record<string, unknown>) => planSource({ ...row, id, ...fields }, now, [], 3000);
  const clean = [read('ok', 3000), read('ok', 3000), read('ok', 3000)];
  const order = (rows: ReturnType<typeof plan>[]) => [...rows].sort(readOrder).map((r) => r.id);
  const rows = [
    // Most overdue by the clock, but a costly page that has failed twice.
    plan('costly', { tried: at(30), reads: [read('error', 12000), read('error', 12000), read('ok', 9000)] }),
    plan('routine', { tried: at(16), reads: clean }),
    // No dates yet and saved by a family: a 3-day interval, so 6 days is twice late.
    plan('wanted', { tried: at(6), dates: false, interest: true, reads: clean }),
    plan('opening', { tried: at(2), opens: new Date(now + day), reads: [read('error', 12000)] }),
    plan('not-due', { tried: at(1), reads: clean }),
  ];
  expect(rows.map((r) => [r.id, r.due])).toEqual([['costly', true], ['routine', true], ['wanted', true], ['opening', true], ['not-due', false]]);
  // Before this change the order after the opening was costly, routine, wanted: oldest due date first.
  expect(order(rows)).toEqual(['opening', 'wanted', 'routine', 'costly', 'not-due']);
  expect(dailyBatch([...rows].sort(readOrder), { priority: 'stale', batchSize: 5 }).map((r) => r.id)).toEqual(['opening', 'wanted', 'routine', 'costly']);
  // Left waiting, the costly page overtakes a routine one that has only just come due.
  const later = [plan('costly', { tried: at(75), reads: [read('error', 12000), read('error', 12000), read('ok', 9000)] }), plan('routine', { tried: at(15), reads: clean })];
  expect(order(later)).toEqual(['costly', 'routine']);
});

it('costs a page in dollars when its model has a price, so a long page with a short answer is not cheap', () => {
  const billed = (tokens: number, input: number, status = 'ok') => ({ ...read(status, tokens), billed: 'glm-5.2', input });
  // The same answer, but one page sends ten times the text.
  const short = readRecord([billed(2000, 1000), billed(2000, 1000)], url);
  const long = readRecord([billed(2000, 10000), billed(2000, 10000)], url);
  expect(short.cost).toBeCloseTo(0.0102);
  expect(long.cost).toBeCloseTo(0.0228);
  expect(short.tokens).toBe(long.tokens);
  const usual = typicalCost([short, long, readRecord([read('ok', 2000)], url)]);
  expect(usual).toBeCloseTo(0.0102);
  const value = (record: typeof short) => readValue({ need: 1, record, typical: 2000, typicalCost: usual });
  // By answer tokens alone the two would tie.
  expect(value(long).cost).toBe(2);
  expect(value(short).cost).toBe(1);
  expect(value(long).score).toBeLessThan(value(short).score);
  // A model with no price on file is still ranked, by answer tokens.
  const unpriced = readRecord([read('ok', 4000)], url);
  expect(unpriced.cost).toBeUndefined();
  expect(value(unpriced).cost).toBe(2);
  expect(typicalCost([unpriced])).toBe(0);
  // The planner passes both through.
  const plan = planSource({ ...row, reads: [billed(2000, 10000)] }, now, [], 2000, usual);
  expect(plan.record.cost).toBeCloseTo(0.0228);
  expect(plan.value.cost).toBe(2);
});

it('reads up to 25 due listings a day, and refuses a size that is not offered', () => {
  const due = Array.from({ length: 30 }, (_, i) => planSource({ ...row, id: 'due-' + i, tried: new Date(now - (20 + i) * day) }, now)).sort(readOrder);
  expect(dailyBatch(due, { priority: 'stale', batchSize: 25 })).toHaveLength(25);
  expect(dailyBatch(due, { priority: 'stale', batchSize: 10 })).toHaveLength(10);
  expect(() => dailyBatch(due, { priority: 'stale', batchSize: 20 })).toThrow('Invalid daily crawl settings');
});

it('reads a listing with registration open more often as its first coming session nears', () => {
  const ahead = (days: number) => new Date(now + days * day).toISOString().slice(0, 10);
  const plan = (selling: string | null, extra = {}) => planSource({ ...row, tried: new Date(now - 4 * day), selling, ...extra }, now);
  expect(plan(null)).toMatchObject({ interval: 14 });
  expect(plan(ahead(200))).toMatchObject({ interval: 14 });
  expect(plan(ahead(90))).toMatchObject({ interval: 7, reason: 'Registration open, sessions soon' });
  expect(plan(ahead(20))).toMatchObject({ interval: 3, due: true, reason: 'Registration open, sessions soon' });
  // Never lengthens a shorter interval, and an unpublished listing keeps its own.
  expect(plan(ahead(90), { interest: true, dates: false })).toMatchObject({ interval: 3 });
  expect(plan(ahead(20), { visible: false })).toMatchObject({ interval: 30 });
});

it('reads once more a day after a review suggests a new registration status, and otherwise waits for the review', () => {
  const plan = (extra = {}) => planSource({ ...row, tried: new Date(now - 2 * day), pending: true, ...extra }, now);
  expect(plan()).toMatchObject({ due: false, reason: 'Finish review' });
  expect(plan({ confirm: true })).toMatchObject({ interval: 1, due: true, reason: 'Confirm registration change' });
});
