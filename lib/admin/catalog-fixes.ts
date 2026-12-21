import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import type { AdminAccess } from './access';
import { updateLockedCampFields } from './camp-repository';
import {
  FIX_ACTIONS,
  suggestFixes,
  type CatalogFix,
  type FixAction,
  type FixFacts,
  type FixProvider,
} from './catalog-fix-rules';
import { lockCampForClaimWrites } from './unreviewed-change';
import { loadVenueFills, type VenueFill } from './venue-hints';

type Queryable = Pick<Pool | PoolClient, 'query'>;

/** What the reviewer saw. Any change to the camp or the chosen provider makes it stale. */
export function fixVersion(facts: Pick<FixFacts, 'id' | 'updatedAt'>, fix: CatalogFix) {
  return createHash('sha256')
    .update(JSON.stringify([fix.action, facts.id, facts.updatedAt, fix.basis]))
    .digest('hex')
    .slice(0, 32);
}

/**
 * The saved facts the fix rules read, for public, unmerged camps only. With
 * `lock`, the camp rows are locked for update and the candidate providers
 * for share, so neither can change before the caller commits; venue hints
 * are then always recomputed under that lock. A caller that already loaded
 * venue hints for a report passes them as `fills` to avoid a second read.
 */
export async function loadFixFacts(
  db: Queryable,
  campIds: string[],
  lock = false,
  fills?: Map<string, VenueFill>,
  year = summerYear(new Date()),
): Promise<Map<string, FixFacts>> {
  const out = new Map<string, FixFacts>();
  if (!campIds.length) return out;
  const { rows } = await db.query<Omit<FixFacts, 'providers'>>(
    `SELECT c.id, c."communitySlug" area, c."updatedAt"::text "updatedAt", c."websiteUrl", c."applicationUrl",
       json_build_object('slug', c.slug, 'city', c.city, 'address', c.address, 'state', c.state, 'zip', c.zip,
         'edited', ARRAY(SELECT DISTINCT l."fieldName" FROM "CampChangeLog" l WHERE l."campId" = c.id
           AND l."fieldName" IN ('address','state','zip')),
         'flags', ARRAY(SELECT f.comment FROM "ReviewFlag" f WHERE f."entityType" = 'CAMP' AND f."entityId" = c.id
           AND f.status = 'OPEN' ORDER BY f."createdAt", f.id)
       ) AS venue,
       c."organizationName", c."providerId", p.name "providerName", p."communitySlug" "providerArea",
       EXISTS (SELECT FROM "ListingAccess" a WHERE a.camp=c.id AND a.closed IS NULL) "hasAccess",
       ARRAY(SELECT DISTINCT k FROM "CampChangeProposal" cp
         CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(cp."proposedChanges")='object'
           THEN cp."proposedChanges" ELSE '{}'::jsonb END) k
         WHERE cp."campId"=c.id AND cp.status='PENDING') pending,
       ARRAY(SELECT DISTINCT extract(year FROM s."startDate")::int FROM "CampSchedule" s
         WHERE s."campId"=c.id AND s."archivedAt" IS NULL
           AND coalesce(s."endDate", s."startDate") >= (now() AT TIME ZONE 'America/Denver')::date) "upcomingYears"
     FROM "Camp" c LEFT JOIN "Provider" p ON p.id=c."providerId"
     WHERE c.id=ANY($1) AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}
     ORDER BY c.id ${lock ? 'FOR UPDATE OF c' : ''}`,
    [campIds],
  );
  if (!rows.length) return out;
  const areas = [...new Set(rows.map((r) => r.area))];
  const hints = lock || !fills ? await loadVenueFills(db, rows.map((r) => r.id), lock, year) : fills;
  const providers = await db.query<FixProvider & { area: string }>(
    `SELECT id, name, "websiteUrl", domain, "updatedAt"::text "updatedAt", "communitySlug" area
       FROM "Provider" WHERE "communitySlug"=ANY($1) AND "archivedAt" IS NULL AND "mergedIntoId" IS NULL
      ORDER BY id ${lock ? 'FOR SHARE' : ''}`,
    [areas],
  );
  for (const row of rows) {
    out.set(row.id, {
      ...row,
      pending: row.pending ?? [],
      upcomingYears: row.upcomingYears ?? [],
      providers: providers.rows.filter((p) => p.area === row.area).map(({ area: _area, ...p }) => p),
      ...(hints.has(row.id) ? { hint: hints.get(row.id) } : {}),
    });
  }
  return out;
}

export type FixResult = { status: 'applied' | 'forbidden' | 'missing' | 'stale' | 'held' | 'invalid' };

type Request = { campId: unknown; action: unknown; version: unknown };
type Actor = Pick<AdminAccess, 'email' | 'isAdmin' | 'communities'>;

class Abort {
  constructor(readonly status: FixResult['status']) {}
}

/**
 * Apply one suggested fix as a hand edit by `actor`. The fix is recomputed
 * from the locked record and must match what the reviewer approved; the
 * write goes through updateLockedCampFields, so the change log, the claim
 * withdrawal and the verification cache refresh are those of any edit.
 */
export async function applyCatalogFix(
  actor: Actor,
  request: Request,
  year = summerYear(new Date()),
  db: Pick<Pool, 'connect'> = getPool(),
): Promise<FixResult> {
  const { campId, action, version } = request;
  if (
    typeof campId !== 'string' || !campId || campId.length > 200 ||
    !FIX_ACTIONS.includes(action as FixAction) ||
    typeof version !== 'string' || !/^[0-9a-f]{32}$/.test(version)
  )
    return { status: 'invalid' };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, campId);
    const facts = (await loadFixFacts(client, [campId], true, undefined, year)).get(campId);
    if (!facts) throw new Abort('missing');
    if (!actor.isAdmin && !actor.communities.includes(facts.area)) throw new Abort('forbidden');
    const fix = suggestFixes(facts, year).find((f) => f.action === action);
    if (!fix || fixVersion(facts, fix) !== version) throw new Abort('stale');
    if (fix.held) throw new Abort('held');
    const updates: Array<[string, unknown]> =
      fix.action === 'fill-venue' ? fix.fields :
      fix.action === 'link-provider' ? [['providerId', fix.providerId]] : [['applicationUrl', null]];
    const result = await updateLockedCampFields(client, campId, updates, actor.email);
    if (!result) throw new Abort('missing');
    await client.query('COMMIT');
    return { status: 'applied' };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof Abort) return { status: error.status };
    if ((error as { code?: string })?.code === '55P03') return { status: 'stale' };
    throw error;
  } finally {
    client.release();
  }
}
