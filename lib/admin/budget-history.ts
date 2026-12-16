import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { Sample } from '@/lib/ingestion/response-budget';

// Bound the query and project only the anonymous usage counters and the
// source key. Do not return page URLs or run logs to the settings client.
// A focused fact recheck (any `facts` key) asked for a smaller schema, so it
// never teaches the full read's limit or suggests one.
export async function budgetHistory(db: Pick<PoolClient, 'query'> = getPool()): Promise<Sample[]> {
  const { rows } = await db.query<Sample>(`
    SELECT item->>'url' AS url,item->'budget' AS budget
    FROM (SELECT "campLog","startedAt" FROM "CrawlRun"
          WHERE "startedAt" > now()-interval '30 days' AND "completedAt" IS NOT NULL
          ORDER BY "startedAt" DESC LIMIT 100) recent
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(recent."campLog")='array'
      THEN recent."campLog" ELSE '[]'::jsonb END) WITH ORDINALITY AS log(item,n)
    WHERE jsonb_typeof(item->'budget')='object' AND NOT item ? 'facts'
    ORDER BY recent."startedAt" DESC,n DESC LIMIT 2000`);
  return rows.filter(
    ({ url, budget }) =>
      typeof url === 'string' &&
      !!url &&
      typeof budget.model === 'string' &&
      typeof budget.focused === 'boolean' &&
      ['learn', 'auto', 'environment', 'fixed'].includes(budget.mode) &&
      [
        budget.calls,
        budget.limit,
        budget.cutoffs,
        budget.errors,
        budget.peak,
        budget.reported,
        budget.tokens,
      ].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      budget.calls > 0 &&
      budget.limit > 0 &&
      budget.reported <= budget.calls &&
      budget.cutoffs <= budget.calls,
  );
}
