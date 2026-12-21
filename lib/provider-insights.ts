/**
 * Provider insights: the director's read model (lib/insight-store.ts counts,
 * lib/insight-signals.ts holds the rules). Access is read from
 * "ListingAccess" on every request; nothing is cached.
 */
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { active, sameListing } from './listing-scope';
import { rolloutShows } from './rollout';
import { SUMMER_YEAR } from './types';
import { breakdown, covered, demandRows, insightWindow, shown, type CollectionDay } from './insight-signals';
import { insightsRollout, missingTable } from './insight-store';
import { loadSeason, type Member } from './provider-season-repository';
import { missingSummary } from './provider-season';

type Db = Pick<PoolClient, 'query'>;

/** The director's own approved scope, rechecked on every read, with fixed four-week totals. */
export async function providerInsights(member: Member, today: string, db: Db = getPool()) {
  const rollout = insightsRollout();
  if (rollout.mode === 'off') return null;
  const window = insightWindow(today);
  const { rows: scope } = await db.query<{ id: string; name: string; communitySlug: string }>(
    `SELECT c.id,c.name,c."communitySlug" FROM "Camp" c JOIN "ListingAccess" a ON a.camp=c.id
    WHERE a.member=$1 AND a.email=$2 AND a.approved IS NOT NULL AND ${active} AND ${sameListing}
    ORDER BY c.name,c.id`,
    [member.id, member.email],
  );
  const camps = scope.filter((c) => rolloutShows(rollout, { staff: false, userId: member.id }, c));
  if (!camps.length) return { window, camps: [], areas: [], unavailable: false };
  const ids = camps.map((c) => c.id);
  const communities = [...new Set(camps.map((c) => c.communitySlug))];
  try {
    const [coverage, clicks, demand] = await Promise.all([
      db.query<CollectionDay>(
        `SELECT day::text AS day,everywhere,listings,communities FROM "InsightCollectionDay" WHERE day BETWEEN $1 AND $2`,
        [window.start, window.end],
      ),
      db.query<{ camp: string; week: number; total: number }>(
        `SELECT camp,((day-$2::date)/7)::int AS week,sum(total)::int AS total FROM "ListingReferralDaily"
        WHERE camp=ANY($1) AND day BETWEEN $2 AND $3 GROUP BY camp,week`,
        [ids, window.start, window.end],
      ),
      db.query<{ community: string; week: string; activity: string; total: number }>(
        `SELECT community,week,activity,sum(total)::int AS total FROM "AreaDemandDaily"
        WHERE community=ANY($1) AND day BETWEEN $2 AND $3 GROUP BY community,week,activity`,
        [communities, window.start, window.end],
      ),
    ]);
    const season = await loadSeason(db, member, SUMMER_YEAR, { camps: ids, rollout });
    return {
      window,
      unavailable: false,
      camps: camps.map((camp) => {
        const full = covered(coverage.rows, camp, window);
        const weeks = window.weeks.map((_, i) => clicks.rows.find((r) => r.camp === camp.id && r.week === i)?.total ?? 0);
        const total = weeks.reduce((a, b) => a + b, 0);
        const detail = season.find((s) => s.id === camp.id);
        return {
          id: camp.id,
          name: camp.name,
          covered: full,
          clicks: shown(total, full),
          weeks: breakdown(weeks, full),
          missing: detail ? missingSummary(detail) : [],
          confirmedOn: detail?.status.confirmedOn ?? null,
        };
      }),
      areas: communities.map((community) => ({
        community,
        covered: covered(coverage.rows, { communitySlug: community }, window),
        rows: demandRows(demand.rows.filter((r) => r.community === community)),
      })),
    };
  } catch (error) {
    if (missingTable(error)) return { window, camps: [], areas: [], unavailable: true };
    throw error;
  }
}
