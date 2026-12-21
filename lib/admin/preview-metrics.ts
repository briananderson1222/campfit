/**
 * Registration preview adoption (docs/growth-analytics.md): whether families
 * use Premium while every signed-in family has it free, Jan 1 through Feb 28
 * 2027 in Denver (lib/registration-preview.ts). Every figure is bounded to the
 * preview window, so it never mixes with the rolling paid metrics.
 *
 * - verified: read from saved records that still exist. Distinct accounts
 *   that are not on paid or complimentary Premium now. Removed saves and
 *   deleted accounts drop out, so these are lower bounds.
 * - browser: daily totals of allowlisted steps ("GrowthActivity") for the
 *   window's Denver days. Attempts, not people, and they include paid members.
 *
 * Only counts leave this module: no account, email or identifier.
 */
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { growthTotalsBetween } from '@/lib/growth-store';
import { GROWTH_RETENTION_DAYS, type GrowthEvent } from '@/lib/growth-events';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { connectionsSql } from '@/lib/tier';
import { FREE_SAVE_LIMIT, MAX_FREE_SAVE_LIMIT, REFERRAL_BONUS } from '@/lib/save-limits';
import { PROMOTION_START } from '@/lib/registration-campaign';
import { PREVIEW_END, PREVIEW_START, previewPhase, type PreviewPhase } from '@/lib/registration-preview';

type Db = Pick<PoolClient, 'query'>;

/** Browser steps shown for the preview. */
export const PREVIEW_STEPS = [
  'preview_seen',
  'preview_open',
  'planner_suggestion_used',
  'planner_conflict_opened',
  'bulk_watch_success',
  'limit_reached',
] as const satisfies readonly GrowthEvent[];

/**
 * Paid or complimentary Premium, read straight from billing records so the
 * preview's free Premium never counts as paid (premiumSql() may include it).
 */
const PAID_SQL = `(u.tier = 'PREMIUM' OR EXISTS (
  SELECT 1 FROM "BillingSeasonPass" bsp
  WHERE bsp."userId" = u.id AND bsp.status = 'paid' AND bsp."endsAt" > now()))`;

export type PreviewSaves = {
  /** Distinct non-paid accounts with a save of a public camp made in the window. */
  savers: number;
  /** Of those, accounts with a save beyond their referral-adjusted free limit made in the window. */
  aboveLimit: number;
  /** Saves made in the window beyond those accounts' free limits. */
  savesAboveLimit: number;
};

/**
 * Saves are ranked per account by time, counting only public camps (as the
 * save limit does). A save ranked past the account's free limit (5, plus 5 per
 * qualified referral connection, up to 25) and made in [from, to) is one only
 * Premium allowed. The limit uses today's connections, which only grow, so a
 * family that earned a reward later can be undercounted, never overcounted.
 */
export async function previewSaves(from: string, to: string, db: Db = getPool()): Promise<PreviewSaves> {
  const { rows: [row] } = await db.query(`
    WITH ranked AS (
      SELECT sc."userId", sc."savedAt",
        row_number() OVER (PARTITION BY sc."userId" ORDER BY sc."savedAt", sc.id) AS n
      FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId"
      WHERE ${PUBLIC_CAMP_SQL} AND sc."savedAt" < ($2::timestamptz AT TIME ZONE 'UTC')),
    families AS (
      SELECT u.id, least($5::int, $3::int + $4::int * ${connectionsSql('u')}) AS "limit"
      FROM "User" u WHERE NOT ${PAID_SQL}),
    windowed AS (
      SELECT r."userId", r.n > f."limit" AS beyond FROM ranked r JOIN families f ON f.id = r."userId"
      WHERE r."savedAt" >= ($1::timestamptz AT TIME ZONE 'UTC'))
    SELECT count(DISTINCT "userId")::int AS savers,
      count(DISTINCT "userId") FILTER (WHERE beyond)::int AS "aboveLimit",
      count(*) FILTER (WHERE beyond)::int AS "savesAboveLimit"
    FROM windowed
  `, [from, to, FREE_SAVE_LIMIT, REFERRAL_BONUS, MAX_FREE_SAVE_LIMIT]);
  return row as PreviewSaves;
}

export type PreviewMetrics = {
  promotion?: Partial<Record<GrowthEvent, number>>;
  phase: PreviewPhase;
  start: string;
  end: string;
  /** End of the counted window: now while it runs, PREVIEW_END after. null before it starts. */
  through: string | null;
  saves: PreviewSaves | null;
  signals: Partial<Record<GrowthEvent, number>>;
  /** Browser totals older than the retention period are gone; true once that reaches the window. */
  trimmed: boolean;
};

/** Everything the admin preview section shows, bounded to the preview window. */
export async function previewMetrics(now: Date = new Date(), db: Db = getPool()): Promise<PreviewMetrics> {
  const phase = previewPhase(now);
  const started = now.getTime() >= Date.parse(PREVIEW_START);
  const promotion = now.getTime() >= Date.parse(PROMOTION_START)
    ? await growthTotalsBetween(PROMOTION_START, new Date(Math.min(now.getTime(), Date.parse(PREVIEW_END))).toISOString(), db) : {};
  const base = { phase, start: PREVIEW_START, end: PREVIEW_END, promotion };
  if (!started) return { ...base, through: null, saves: null, signals: {}, trimmed: false };
  const through = new Date(Math.min(now.getTime(), Date.parse(PREVIEW_END))).toISOString();
  const [saves, signals] = await Promise.all([
    previewSaves(PREVIEW_START, through, db),
    growthTotalsBetween(PREVIEW_START, through, db),
  ]);
  const trimmed = now.getTime() - Date.parse(PROMOTION_START) > (GROWTH_RETENTION_DAYS - 1) * 86_400_000;
  return { ...base, through, saves, signals, trimmed };
}
