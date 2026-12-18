import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { denverDate } from '@/lib/types';
import { readCost } from './model-prices';

// What the crawler's model calls cost, from the usage each read already logs
// (CrawlRun.campLog[].budget). Counts only: no page text, no model output.
// Dollars are those counts at the model's list price (model-prices.ts).

/** One listing read that called the model. */
export type UsageRead = {
  run: string;
  started: string;
  campId: string;
  name: string;
  url: string;
  status: string;
  limit: number;
  calls: number;
  cutoffs: number;
  output: number;
  /** Null on reads logged before input tokens were recorded. */
  input: number | null;
  /** The model the calls were billed for. */
  model?: string | null;
  /** Input tokens the provider served from its cache. Null when it did not report them. */
  cached?: number | null;
  cacheWrites?: number | null;
};

type Sum = {
  reads: number; calls: number; output: number; input: number; inputReads: number; cutReads: number; failedReads: number;
  /** Dollars for the reads whose model has a price, and how many reads that is. */
  cost: number; priced: number;
};
const empty = (): Sum => ({ reads: 0, calls: 0, output: 0, input: 0, inputReads: 0, cutReads: 0, failedReads: 0, cost: 0, priced: 0 });
function add(sum: Sum, read: UsageRead) {
  sum.reads++;
  sum.calls += read.calls;
  sum.output += read.output;
  if (read.input !== null) {
    sum.input += read.input;
    sum.inputReads++;
  }
  const cost = readCost(read);
  if (cost !== null) {
    sum.cost += cost;
    sum.priced++;
  }
  if (read.cutoffs) sum.cutReads++;
  if (read.status === 'error' || read.status === 'review_preserved') sum.failedReads++;
}

export function siteOf(url: string) {
  return URL.parse(url)?.hostname.replace(/^www\./, '') ?? 'unknown';
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
}

/** A read stands out when it used at least three times the usual answer tokens, and at least this many. */
const UNUSUAL_FLOOR = 4000;

export function summarizeUsage(reads: readonly UsageRead[], now = new Date()) {
  const total = empty();
  const days = new Map<string, Sum>();
  const runs = new Map<string, Sum & { started: string }>();
  const sites = new Map<string, Sum>();
  const listings = new Map<string, Sum & { name: string; site: string }>();
  for (const read of reads) {
    add(total, read);
    const day = denverDate(new Date(read.started));
    const at = days.get(day) ?? empty();
    add(at, read);
    days.set(day, at);
    const run = runs.get(read.run) ?? { ...empty(), started: read.started };
    add(run, read);
    runs.set(read.run, run);
    const site = sites.get(siteOf(read.url)) ?? empty();
    add(site, read);
    sites.set(siteOf(read.url), site);
    // Reads arrive newest first, so the first one seen carries the listing's current name.
    const listing = listings.get(read.campId) ?? { ...empty(), name: read.name, site: siteOf(read.url) };
    add(listing, read);
    listings.set(read.campId, listing);
  }
  const usual = median(reads.filter((r) => r.output > 0).map((r) => r.output));
  const today = denverDate(now);
  const month = today.slice(0, 7);
  const thisMonth = empty();
  for (const [day, sum] of days) if (day.startsWith(month)) {
    thisMonth.reads += sum.reads;
    thisMonth.calls += sum.calls;
    thisMonth.output += sum.output;
    thisMonth.input += sum.input;
    thisMonth.inputReads += sum.inputReads;
    thisMonth.cost += sum.cost;
    thisMonth.priced += sum.priced;
  }
  // Pace is measured from the first day this month that has a read. Counting
  // the days before measurement began would understate it.
  const first = [...days.keys()].filter((day) => day.startsWith(month)).sort()[0];
  const measuredDays = first ? Number(today.slice(8)) - Number(first.slice(8)) + 1 : 0;
  const length = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const remaining = length - Number(today.slice(8));
  const costs = reads.flatMap((read) => readCost(read) ?? []);
  return {
    total,
    usual,
    /** Median dollars for one listing's read, among reads with a price. Null when none has one. */
    usualCost: costs.length ? median(costs) : null,
    /** Reads whose cached input the provider reported. Until all do, the dollar figures leave that part out. */
    cachedReads: reads.filter((read) => typeof read.cached === 'number').length,
    days: [...days].sort(([a], [b]) => b.localeCompare(a)).slice(0, 14).map(([day, sum]) => ({ day, ...sum })),
    runs: [...runs].map(([run, sum]) => ({ run, ...sum })).sort((a, b) => b.started.localeCompare(a.started)).slice(0, 12),
    sites: [...sites]
      .map(([site, sum]) => ({ site, ...sum, perRead: Math.round(sum.output / sum.reads) }))
      .sort((a, b) => b.output - a.output)
      .slice(0, 12),
    // What each listing's reads cost against what they produced. A read that
    // failed bought nothing, so its tokens count toward the cost of the ones
    // that worked. Null when none did.
    listings: [...listings]
      .map(([campId, sum]) => {
        const worked = sum.reads - sum.failedReads;
        return {
          campId, ...sum, worked,
          perUseful: worked ? Math.round(sum.output / worked) : null,
          costPerUseful: worked && sum.priced ? sum.cost / worked : null,
        };
      })
      .sort((a, b) => b.output - a.output)
      .slice(0, 15),
    unusual: reads
      .filter((r) => usual > 0 && r.output >= Math.max(3 * usual, UNUSUAL_FLOOR))
      .sort((a, b) => b.started.localeCompare(a.started) || b.output - a.output)
      .slice(0, 12),
    month: {
      label: month,
      ...thisMonth,
      measuredDays,
      // The total so far plus the same daily pace for the days left. Batches vary, so read it as a guide.
      projectedOutput: measuredDays ? Math.round(thisMonth.output + (thisMonth.output / measuredDays) * remaining) : 0,
      projectedCost: measuredDays ? thisMonth.cost + (thisMonth.cost / measuredDays) * remaining : 0,
    },
  };
}
export type UsageSummary = ReturnType<typeof summarizeUsage>;

/** Every read in the last 30 days that called the model, newest first. */
export async function usageReads(db: Pick<PoolClient, 'query'> = getPool()): Promise<UsageRead[]> {
  const { rows } = await db.query<UsageRead>(`
    SELECT run.id AS run, run."startedAt" AS started, item->>'campId' AS "campId",
      COALESCE(item->>'campName','') AS name, COALESCE(item->>'url','') AS url, COALESCE(item->>'status','') AS status,
      (item#>>'{budget,limit}')::int AS "limit", (item#>>'{budget,calls}')::int AS calls,
      (item#>>'{budget,cutoffs}')::int AS cutoffs, (item#>>'{budget,tokens}')::int AS output,
      (item#>>'{budget,input}')::int AS input, item#>>'{budget,model}' AS model,
      (item#>>'{budget,cached}')::int AS cached, (item#>>'{budget,cacheWrites}')::int AS "cacheWrites"
    FROM "CrawlRun" run
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(run."campLog")='array'
      THEN run."campLog" ELSE '[]'::jsonb END) AS log(item)
    WHERE run."startedAt" > now() - interval '30 days'
      AND jsonb_typeof(item->'budget')='object'
      AND item#>>'{budget,calls}' ~ '^[0-9]{1,6}$' AND (item#>>'{budget,calls}')::int > 0
      AND item#>>'{budget,tokens}' ~ '^[0-9]{1,9}$' AND item#>>'{budget,cutoffs}' ~ '^[0-9]{1,6}$'
      AND item#>>'{budget,limit}' ~ '^[0-9]{1,6}$'
      AND (NOT item->'budget' ? 'input' OR item#>>'{budget,input}' ~ '^[0-9]{1,9}$')
      AND (NOT item->'budget' ? 'cached' OR item#>>'{budget,cached}' ~ '^[0-9]{1,9}$')
      AND (NOT item->'budget' ? 'cacheWrites' OR item#>>'{budget,cacheWrites}' ~ '^[0-9]{1,9}$')
    ORDER BY run."startedAt" DESC LIMIT 5000`);
  return rows.map((row) => ({ ...row, started: new Date(row.started).toISOString() }));
}
