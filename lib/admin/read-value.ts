// Which due listing to read first: how much it needs a read, against what a
// read of its page has cost and how often one has worked. Nothing here stops a
// read. Every due listing is still read; this only decides the order, and a
// listing's need keeps growing while it waits, so none is passed over for good.

import { readCost } from './model-prices';

const day = 86400000;

/** One earlier read of a listing's page, from the crawl log. */
export type PastRead = {
  url: string | null;
  status: string | null;
  /** Answer tokens the read used. Null when it did not reach the model. */
  tokens?: number | null;
  /** The model the read was billed for, and the input tokens it reported, for its cost in dollars. */
  billed?: string | null;
  input?: number | null;
  cached?: number | null;
  cacheWrites?: number | null;
};

/** What reading this page has cost, and how often it produced something usable. */
export type ReadRecord = {
  /** Reads of the current page that reached the model, of the last eight attempts. */
  reads: number;
  worked: number;
  /** Usual answer tokens for one of them. Null when none was measured. */
  tokens: number | null;
  /** Usual dollars for one of them: input and answer tokens at the model's list price. Absent when the model has no price on file. */
  cost?: number;
};

function middle(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
}

/** Only reads of the page the listing points at now count. A corrected link starts over. */
export function readRecord(reads: readonly PastRead[] | null | undefined, url: string | null): ReadRecord {
  const measured = (reads ?? []).filter((read) => read.url === url && typeof read.tokens === 'number' && read.tokens > 0);
  const cost = middle(measured.flatMap((read) => readCost({ ...read, model: read.billed, output: read.tokens! }) ?? []));
  return {
    reads: measured.length,
    worked: measured.filter((read) => read.status === 'ok' || read.status === 'no_changes').length,
    tokens: middle(measured.map((read) => read.tokens!)),
    ...(cost === null ? {} : { cost }),
  };
}

/** The usual cost of a read across listings, to compare one listing against. */
export function typicalTokens(records: readonly ReadRecord[]) {
  return middle(records.flatMap((record) => (record.tokens === null ? [] : [record.tokens]))) ?? 0;
}

/** The same in dollars, over the listings whose model has a price. 0 when none has. */
export function typicalCost(records: readonly ReadRecord[]) {
  return middle(records.flatMap((record) => record.cost ?? [])) ?? 0;
}

/**
 * How much a listing needs a read now.
 *
 * The plan already says how often each listing should be read: daily before
 * registration opens, every 3 or 7 days while it has no dates or families
 * have saved it, every 14 to 28 days otherwise. Need is how far past that the
 * listing is: 1 when a read is just due, 2 when it has waited twice as long
 * as it should. A listing whose link staff corrected is waiting on a person,
 * and one never read has nothing to show, so both start above a routine read.
 */
export function readNeed(input: { now: number; lastAttempt: number | null; intervalDays: number; changed: boolean; visible: boolean }) {
  if (input.changed) return 3;
  if (input.lastAttempt === null) return input.visible ? 2 : 1;
  return Math.max(0, (input.now - input.lastAttempt) / (input.intervalDays * day));
}

/**
 * Need, weighed by the chance a read works and by what it costs.
 *
 *  - Odds: (worked + 1) / (reads + 2). Even with no history; 4 of 5 gives
 *    0.71, 0 of 2 gives 0.25. A page that keeps failing waits behind one that
 *    reads cleanly, and comes back up as it gets later.
 *  - Cost: what a read of this page usually costs over the usual for all
 *    listings, held between half and double so no page waits more than twice
 *    as long for its size alone. Dollars when the model has a price on file
 *    (input and answer tokens at their own prices), answer tokens when it
 *    has not. A check that uses no model counts as half.
 */
export function readValue(input: { need: number; record: ReadRecord; typical: number; typicalCost?: number; free?: boolean }) {
  const { need, record, typical, typicalCost = 0 } = input;
  const odds = (record.worked + 1) / (record.reads + 2);
  const against = record.cost !== undefined && typicalCost > 0 ? record.cost / typicalCost
    : record.tokens !== null && typical > 0 ? record.tokens / typical
      : 1;
  const cost = input.free ? 0.5 : Math.min(2, Math.max(0.5, against));
  return { need, odds, cost, score: (need * odds) / cost };
}
export type ReadValue = ReturnType<typeof readValue>;

/** Failed reads in a row on the listing's current page, newest first. Any other result ends the run. */
export function failedRun(reads: readonly PastRead[] | null | undefined, url: string | null) {
  let run = 0;
  for (const read of reads ?? []) {
    if (read.url !== url || read.status !== 'error') break;
    run++;
  }
  return run;
}
