/**
 * Provider insight counting and retention (lib/insight-signals.ts for the
 * rules, migration 066 for storage). Kept light: the public collection route
 * and the daily cleanup import only this.
 *
 * Two switches, both off by default:
 *   CAMPFIT_PROVIDER_INSIGHTS_COLLECT — "on" counts within its listing and
 *     community scope. Any other value counts nothing.
 *   CAMPFIT_PROVIDER_INSIGHTS — who sees the dashboard ("staff" mode with
 *     _ACCOUNTS for pilot directors).
 */
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { inRolloutScope, readRollout, type Rollout } from './rollout';
import { directory } from './communities';
import { CAMP_CATEGORY_OPTIONS } from './enums';
import { summerWeeks, SUMMER_YEAR } from './types';
import { COLLECT_SWITCH, RETENTION_DAYS, type Signal } from './insight-signals';

type Db = Pick<PoolClient, 'query'>;

export const missingTable = (error: unknown) => (error as { code?: string }).code === '42P01';

export const insightsRollout = (env?: Record<string, string | undefined>) => readRollout('CAMPFIT_PROVIDER_INSIGHTS', env);
export const collectRollout = (env?: Record<string, string | undefined>) => readRollout(COLLECT_SWITCH, env);

export function signalAllowlist(year = SUMMER_YEAR) {
  return {
    areas: directory.areas.map((a) => a.slug),
    weeks: summerWeeks(year).map((w) => w.start),
    activities: CAMP_CATEGORY_OPTIONS.map((c) => c.value),
  };
}

/**
 * Record that today was collected, and for which scope. A second, different
 * scope on the same day keeps only what both cover, so a listing added to the
 * pilot mid-day is not counted as covered until its first full day.
 */
export async function markCollected(db: Db, rollout: Rollout) {
  const everywhere = !rollout.listings && !rollout.communities;
  await db.query(
    `INSERT INTO "InsightCollectionDay" AS d (everywhere,listings,communities) VALUES ($1,$2,$3)
    ON CONFLICT (day) DO UPDATE SET
      everywhere = d.everywhere AND EXCLUDED.everywhere,
      listings = CASE WHEN d.everywhere THEN EXCLUDED.listings WHEN EXCLUDED.everywhere THEN d.listings
        ELSE ARRAY(SELECT unnest(d.listings) INTERSECT SELECT unnest(EXCLUDED.listings)) END,
      communities = CASE WHEN d.everywhere THEN EXCLUDED.communities WHEN EXCLUDED.everywhere THEN d.communities
        ELSE ARRAY(SELECT unnest(d.communities) INTERSECT SELECT unnest(EXCLUDED.communities)) END`,
    [everywhere, [...(rollout.listings ?? [])].sort(), [...(rollout.communities ?? [])].sort()],
  );
}

/** Add one validated signal. Returns whether anything was counted. */
export async function recordSignal(signal: Signal, rollout: Rollout = collectRollout(), db: Db = getPool()) {
  if (rollout.mode !== 'on') return false;
  try {
    if (signal.kind === 'referral') {
      const { rows: [camp] } = await db.query<{ id: string; communitySlug: string }>(
        `SELECT c.id,c."communitySlug" FROM "Camp" c WHERE c.slug=$1 AND c."communitySlug"=$2 AND ${PUBLIC_CAMP_SQL}`,
        [signal.listing, signal.area],
      );
      if (!camp || !inRolloutScope(rollout, camp)) return false;
      if (signal.session) {
        const owned = await db.query(
          `SELECT FROM "CampSchedule" WHERE id=$1 AND "campId"=$2 AND "archivedAt" IS NULL`, [signal.session, camp.id],
        );
        if (!owned.rowCount) return false;
      }
      await db.query(
        `INSERT INTO "ListingReferralDaily"(camp,session) VALUES ($1,$2)
        ON CONFLICT (day,camp,session) DO UPDATE SET total="ListingReferralDaily".total+1`,
        [camp.id, signal.session],
      );
    } else {
      if (rollout.communities && !rollout.communities.has(signal.area)) return false;
      if (!rollout.communities && rollout.listings) return false;
      await db.query(
        `INSERT INTO "AreaDemandDaily"(community,week,activity) VALUES ($1,$2,$3)
        ON CONFLICT (day,community,week,activity) DO UPDATE SET total="AreaDemandDaily".total+1`,
        [signal.area, signal.week, signal.activity],
      );
    }
    await markCollected(db, rollout);
    return true;
  } catch (error) {
    if (missingTable(error)) return false;
    throw error;
  }
}

/** Daily cleanup: delete counts past retention and mark today as collected while the switch is on. */
export async function pruneInsights(db: Db = getPool(), rollout: Rollout = collectRollout()) {
  const { rows: [exists] } = await db.query<{ table: string | null }>(`SELECT to_regclass('"ListingReferralDaily"')::text AS table`);
  if (!exists?.table) return;
  const cutoff = `(now() AT TIME ZONE 'America/Denver')::date - ${RETENTION_DAYS - 1}`;
  await db.query(`DELETE FROM "ListingReferralDaily" WHERE day < ${cutoff}`);
  await db.query(`DELETE FROM "AreaDemandDaily" WHERE day < ${cutoff}`);
  await db.query(`DELETE FROM "InsightCollectionDay" WHERE day < ${cutoff}`);
  if (rollout.mode === 'on') await markCollected(db, rollout);
}
