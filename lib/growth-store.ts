/**
 * Storage for growth counts (lib/growth-events.ts, migration 068): one daily
 * total per allowlisted event name. Nothing identifies a family or a visit.
 */
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { GROWTH_RETENTION_DAYS, type GrowthEvent } from './growth-events';

type Db = Pick<PoolClient, 'query'>;

const missing = (error: unknown) => ['42P01', '42703'].includes((error as { code?: string }).code ?? '');

/** Add one to today's total. Before migration 068 is applied, counts nothing. */
export async function recordGrowth(event: GrowthEvent, db: Db = getPool()) {
  try {
    await db.query(
      `INSERT INTO "GrowthActivity"(event) VALUES ($1)
       ON CONFLICT (day,event) DO UPDATE SET total="GrowthActivity".total+1`, [event]);
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

/** Totals per event over the last `days` Denver days, today included. */
export async function growthTotals(days = 30, db: Db = getPool()): Promise<Partial<Record<GrowthEvent, number>>> {
  try {
    const { rows } = await db.query<{ event: GrowthEvent; total: number }>(
      `SELECT event, sum(total)::int AS total FROM "GrowthActivity"
       WHERE day > (now() AT TIME ZONE 'America/Denver')::date - $1::int GROUP BY event`, [days]);
    return Object.fromEntries(rows.map((row) => [row.event, row.total]));
  } catch (error) {
    if (missing(error)) return {};
    throw error;
  }
}

/**
 * Totals per event for the Denver days touched by [from, to): `from` and `to`
 * are instants (ISO strings). The last day is the one holding the instant just
 * before `to`, so an exclusive midnight end stops at the day before.
 */
export async function growthTotalsBetween(from: string, to: string, db: Db = getPool()): Promise<Partial<Record<GrowthEvent, number>>> {
  try {
    const { rows } = await db.query<{ event: GrowthEvent; total: number }>(
      `SELECT event, sum(total)::int AS total FROM "GrowthActivity"
       WHERE day >= ($1::timestamptz AT TIME ZONE 'America/Denver')::date
         AND day <= (($2::timestamptz - interval '1 microsecond') AT TIME ZONE 'America/Denver')::date
       GROUP BY event`, [from, to]);
    return Object.fromEntries(rows.map((row) => [row.event, row.total]));
  } catch (error) {
    if (missing(error)) return {};
    throw error;
  }
}

/** Daily cleanup. */
export async function pruneGrowth(db: Db = getPool()) {
  try {
    await db.query(`DELETE FROM "RegistrationSignup" WHERE "createdAt" <= now() - $1::int * interval '1 day'`, [GROWTH_RETENTION_DAYS]);
    await db.query(`DELETE FROM "GrowthActivity" WHERE day <= (now() AT TIME ZONE 'America/Denver')::date - $1::int`, [GROWTH_RETENTION_DAYS]);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}
