import { providerReport, pickupReport } from './provider-attention';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import { entityHref } from './flag-repository';
import { refreshPlan } from './refresh-plan';
import { sourceReviewIds } from './source-decisions';
import { active } from '@/lib/listing-scope';
import type {
  Deferred,
  OpenCorrection,
  OpenDraft,
  OpenFlag,
  OpenLead,
  OpenRequest,
  PendingProposal,
  PendingProviderProposal,
  Resolution,
  WorkInput,
} from './work-queue';

type Db = Pick<PoolClient, 'query'>;
export const RESOLVED_DAYS = 14;
// Every automatic review closure (review-resolution, proposal-retirement,
// program-recovery) marks the proposal SKIPPED with no reviewer and a note
// that starts with this prefix. Other system skips are not resolutions.
export const AUTOMATIC_CHECK_NOTE = '[Automatic check]';

// Every query takes the caller's community scope. Undefined means a site
// admin. An empty list matches nothing.

/** Every pending camp proposal on an active listing, one row per proposal. */
export async function pendingProposals(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<PendingProposal>(
    `SELECT p.id, p."campId", c.name, c."communitySlug" AS area, p."createdAt", r."startedAt" AS "runStarted",
       ARRAY(SELECT k FROM jsonb_object_keys(CASE WHEN jsonb_typeof(p."proposedChanges")='object'
         THEN p."proposedChanges" ELSE '{}' END) k
         WHERE NOT k = ANY(coalesce(p."appliedFields",'{}')) ORDER BY k) AS fields,
       (cardinality(coalesce(p."appliedFields",'{}')) > 0
         OR EXISTS (SELECT FROM "SurveyReviewEvent" e WHERE e."proposalId"=p.id)) AS started
     FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
     LEFT JOIN "CrawlRun" r ON r.id=p."crawlRunId"
     WHERE p.status='PENDING' AND ${ACTIVE_CAMP_SQL}
       AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ORDER BY p."createdAt", p.id`,
    [scope ?? null],
  );
  return rows;
}

export async function pendingProviderProposals(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<PendingProviderProposal>(
    `SELECT pcp.id, pcp."providerId", p.name, p."communitySlug" AS area, pcp."createdAt",
       ARRAY(SELECT k FROM jsonb_object_keys(CASE WHEN jsonb_typeof(pcp."proposedChanges")='object'
         THEN pcp."proposedChanges" ELSE '{}' END) k ORDER BY k) AS fields
     FROM "ProviderChangeProposal" pcp JOIN "Provider" p ON p.id=pcp."providerId"
     WHERE pcp.status='PENDING' AND p."archivedAt" IS NULL
       AND ($1::text[] IS NULL OR p."communitySlug"=ANY($1))
     ORDER BY pcp."createdAt", pcp.id`,
    [scope ?? null],
  );
  return rows;
}

export async function openCorrections(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<OpenCorrection>(
    `SELECT r.id, r."campId", c.name, c."communitySlug" AS area, r.type::text AS type, r."createdAt",
       ${providerReport} AS provider, ${pickupReport} AS pickup, r."recrawlRequest", r."providerProposal" IS NOT NULL AS feedback
     FROM "CampReport" r JOIN "Camp" c ON c.id=r."campId"
     WHERE r.status='PENDING' AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ORDER BY r."createdAt", r.id`,
    [scope ?? null],
  );
  return rows;
}

// Matches the Staff flags page. Only an unscoped site admin sees people and
// flags whose record was deleted.
export async function openFlags(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<Omit<OpenFlag, 'href'> & { entityId: string }>(
    `SELECT f.id, f."entityType"::text AS "entityType", f."entityId", f.comment, f."createdAt",
       coalesce(c.name, p.name, person."fullName") AS name, coalesce(c."communitySlug", p."communitySlug") AS area
     FROM "ReviewFlag" f
     LEFT JOIN "Camp" c ON f."entityType"='CAMP' AND c.id=f."entityId"
     LEFT JOIN "Provider" p ON f."entityType"='PROVIDER' AND p.id=f."entityId"
     LEFT JOIN "Person" person ON f."entityType"='PERSON' AND person.id=f."entityId"
     WHERE f.status='OPEN' AND ($1::text[] IS NULL OR coalesce(c."communitySlug",p."communitySlug") = ANY($1))
     ORDER BY f."createdAt", f.id`,
    [scope ?? null],
  );
  return rows.map(({ entityId, ...flag }) => ({ ...flag, href: entityHref(flag.entityType, entityId) }));
}

/**
 * Camps hidden from families until staff publish or decline them. The same
 * set as the Camp drafts tab, without loading the whole directory.
 */
export async function openDrafts(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<OpenDraft>(
    `SELECT c.id, c.name, c."communitySlug" AS area, c."createdAt", nullif(trim(c.city),'') IS NOT NULL AS city,
       (SELECT count(*)::int FROM "CampChangeProposal" p WHERE p."campId"=c.id AND p.status='PENDING') AS pending
     FROM "Camp" c
     WHERE ${ACTIVE_CAMP_SQL} AND c."directoryStatus"='DRAFT'
       AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ORDER BY c."createdAt", c.id`,
    [scope ?? null],
  );
  return rows;
}

/** Providers found by discovery that staff have not added or declined. */
export async function openLeads(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<OpenLead>(
    `SELECT id, name, "communitySlug" AS area, "createdAt", "sourceLabel" AS source,
       "possibleDuplicateOfName" IS NOT NULL AS duplicate
     FROM "ProviderCandidate"
     WHERE status='PENDING' AND ($1::text[] IS NULL OR "communitySlug"=ANY($1))
     ORDER BY "createdAt", id`,
    [scope ?? null],
  );
  return rows;
}

/**
 * Private requests waiting for a site admin: pending access requests and
 * messages kept for 30 days. Site admins only, so there is no community
 * scope. Callers must not run this for a moderator. Neither the sender nor
 * the message is selected.
 */
export async function openRequests(db: Db = getPool()) {
  const { rows } = await db.query<OpenRequest>(
    `SELECT * FROM (
       SELECT a.id::text AS id, 'access' AS kind, c.name AS camp, a.area, 'Access' AS topic, a.requested AS "createdAt"
       FROM "ListingAccess" a JOIN "Camp" c ON c.id=a.camp
       WHERE ${active} AND a.approved IS NULL
       UNION ALL
       SELECT r.id::text, 'message', NULL, NULL, r.topic, r."createdAt"
       FROM "PrivateRequest" r WHERE r."createdAt" >= now() - interval '30 days'
     ) requests ORDER BY "createdAt", id`,
  );
  return rows;
}

/**
 * Everything the board classifies, loaded once with the caller's scope. The
 * Work page, Insights and Ask CampFit all build their list from this, so
 * their counts agree. Private requests are loaded for site admins only.
 */
export async function workInput(scope?: string[]): Promise<WorkInput> {
  const [plan, checks, proposals, providers, corrections, flags, deferred, failing, drafts, leads, requests] =
    await Promise.all([
      refreshPlan(scope),
      sourceReviewIds(scope),
      pendingProposals(scope),
      pendingProviderProposals(scope),
      openCorrections(scope),
      openFlags(scope),
      deferredChecks(scope),
      failingSince(scope),
      openDrafts(scope),
      openLeads(scope),
      scope === undefined ? openRequests() : [],
    ]);
  return {
    plan,
    checks: new Set(checks),
    year: summerYear(new Date()),
    proposals,
    providers,
    corrections,
    flags,
    deferred,
    failing,
    drafts,
    leads,
    requests,
  };
}

/** Staff reminders that have not come due. */
export async function deferredChecks(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<Deferred>(
    `SELECT DISTINCT ON (d.camp) d.camp, d.revisit, d.actor
     FROM "CampSourceDecision" d JOIN "Camp" c ON c.id=d.camp AND c."communitySlug"=d.area
     WHERE ($1::text[] IS NULL OR d.area=ANY($1))
     ORDER BY d.camp, d.decided DESC, d.id DESC`,
    [scope ?? null],
  );
  return rows.filter((row) => row.revisit && row.revisit.getTime() > Date.now());
}

// The first failure after the latest successful read. Preserved reviews are
// neither a success nor a failure. History is bounded like the refresh plan.
export async function failingSince(scope?: string[], db: Db = getPool()) {
  const { rows } = await db.query<{ camp: string; since: Date }>(
    `WITH log AS (
       SELECT e->>'campId' AS camp, r."startedAt" AS at, e->>'status' AS status
       FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") e
       WHERE r."startedAt" >= now() - interval '45 days'
         AND e->>'status' IN ('ok','no_changes','error')
         AND coalesce(e->>'error','') NOT ILIKE 'review-preserved:%'
     ), marked AS (
       SELECT log.*, max(at) FILTER (WHERE status<>'error') OVER (PARTITION BY camp) AS ok
       FROM log JOIN "Camp" c ON c.id=log.camp
       WHERE ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     )
     SELECT camp, min(at) AS since FROM marked
     WHERE status='error' AND at > coalesce(ok, '-infinity') GROUP BY camp`,
    [scope ?? null],
  );
  return new Map(rows.map((row) => [row.camp, row.since]));
}

type ResolutionRow = Omit<Resolution, 'evidence' | 'trail' | 'automatic' | 'by'> & {
  by: string | null;
  ref: string;
  source: string | null;
  run: string | null;
};

const sourceOutcomes: Record<string, string> = {
  checked: 'Listing confirmed correct',
  corrected: 'Listing details corrected',
  hidden: 'Returned to drafts',
};

/**
 * Recent decisions and automatic fixes, newest first. Only events with a
 * recorded time and outcome are included. A superseded proposal and a
 * "check later" reminder are not resolutions.
 */
export async function recentResolutions(scope?: string[], db: Db = getPool(), limit = 60) {
  const { rows } = await db.query<ResolutionRow>(
    `WITH log AS (
       SELECT r.id AS run, r."startedAt" AS at, r.trigger, e->>'campId' AS camp, e->>'status' AS status, x.pos,
         e->>'url' AS url
       FROM "CrawlRun" r CROSS JOIN LATERAL jsonb_array_elements(r."campLog") WITH ORDINALITY x(e, pos)
       JOIN "Camp" c ON c.id = e->>'campId'
       WHERE r."startedAt" >= now() - make_interval(days => $2 + 45)
         AND e->>'status' IN ('ok','no_changes','error')
         AND coalesce(e->>'error','') NOT ILIKE 'review-preserved:%'
         AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ), ordered AS (
       SELECT log.*, lag(status) OVER w AS "prevStatus", lag(run) OVER w AS "prevRun", lag(at) OVER w AS "prevAt"
       FROM log WINDOW w AS (PARTITION BY camp ORDER BY at, run, pos)
     ), recoveries AS (
       -- A success whose previous attempt failed, with no staff decision,
       -- manual crawl or source edit in between.
       SELECT s.camp, s.run, s.at, s."prevRun" AS failed, s.url FROM ordered s
       WHERE s.status<>'error' AND s."prevStatus"='error' AND s.trigger<>'MANUAL'
         AND s.at >= now() - make_interval(days => $2)
         AND NOT EXISTS (SELECT FROM "CampSourceDecision" d WHERE d.camp=s.camp
           AND d.decided > s."prevAt" AND d.decided <= s.at)
         AND NOT EXISTS (SELECT FROM "CampChangeLog" l WHERE l."campId"=s.camp AND l."fieldName" IN ('websiteUrl','name','programHeading','morePages')
           AND l."changedAt" > s."prevAt" AND l."changedAt" <= s.at)
     )
     SELECT * FROM (
       SELECT 'proposal:'||p.id AS key, 'proposal' AS kind, c.name AS title, c."communitySlug" AS area,
         CASE p.status WHEN 'APPROVED' THEN 'Approved' WHEN 'REJECTED' THEN 'Rejected' ELSE 'Closed' END
           || CASE WHEN cardinality(coalesce(p."appliedFields",'{}'))>0
             THEN ' · ' || cardinality(p."appliedFields")
               || CASE WHEN cardinality(p."appliedFields")=1 THEN ' field applied' ELSE ' fields applied' END
             ELSE '' END AS outcome,
         p."reviewedBy" AS by, p."reviewedAt" AS at, nullif(trim(p."reviewerNotes"),'') AS detail,
         p.id AS ref, p."sourceUrl" AS source, NULL AS run
       FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId"
       WHERE p.status IN ('APPROVED','REJECTED','SKIPPED')
         AND (p."reviewedBy" IS NOT NULL OR (p.status='SKIPPED' AND left(p."reviewerNotes", $4)=$5))
         AND p."reviewedAt" >= now() - make_interval(days => $2)
         AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
       UNION ALL
       SELECT 'provider:'||pcp.id, 'provider', p.name, p."communitySlug",
         CASE pcp.status WHEN 'APPROVED' THEN 'Approved' ELSE 'Rejected' END,
         pcp."reviewedBy", pcp."reviewedAt", nullif(trim(pcp."reviewerNotes"),''), pcp.id, pcp."sourceUrl", NULL
       FROM "ProviderChangeProposal" pcp JOIN "Provider" p ON p.id=pcp."providerId"
       WHERE pcp.status IN ('APPROVED','REJECTED') AND pcp."reviewedBy" IS NOT NULL
         AND pcp."reviewedAt" >= now() - make_interval(days => $2)
         AND ($1::text[] IS NULL OR p."communitySlug"=ANY($1))
       UNION ALL
       SELECT 'correction:'||r.id, 'correction', c.name, c."communitySlug",
         CASE r.status WHEN 'REVIEWED' THEN 'Correction reviewed' ELSE 'Correction dismissed' END,
         NULL, r."updatedAt", nullif(trim(r."adminNotes"),''), c.id, NULL, NULL
       FROM "CampReport" r JOIN "Camp" c ON c.id=r."campId"
       WHERE r.status IN ('REVIEWED','DISMISSED') AND r."updatedAt" >= now() - make_interval(days => $2)
         AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
       UNION ALL
       SELECT 'flag:'||f.id, 'flag', coalesce(c.name,p.name,person."fullName",'Deleted record'),
         coalesce(c."communitySlug",p."communitySlug"),
         CASE f.status::text WHEN 'RESOLVED' THEN 'Flag fixed' WHEN 'DISMISSED' THEN 'No change needed'
           ELSE 'Flag closed' END,
         f."resolvedBy", f."resolvedAt", f.comment, f.id, NULL, NULL
       FROM "ReviewFlag" f
       LEFT JOIN "Camp" c ON f."entityType"='CAMP' AND c.id=f."entityId"
       LEFT JOIN "Provider" p ON f."entityType"='PROVIDER' AND p.id=f."entityId"
       LEFT JOIN "Person" person ON f."entityType"='PERSON' AND person.id=f."entityId"
       WHERE f.status<>'OPEN' AND f."resolvedAt" >= now() - make_interval(days => $2)
         AND ($1::text[] IS NULL OR coalesce(c."communitySlug",p."communitySlug") = ANY($1))
       UNION ALL
       SELECT 'source:'||d.id, 'source', c.name, d.area, d.outcome, d.actor, d.decided, d.note, c.id, d.website, d.run
       FROM "CampSourceDecision" d JOIN "Camp" c ON c.id=d.camp
       WHERE d.outcome<>'later' AND d.decided >= now() - make_interval(days => $2)
         -- Both the recorded and the current area, so a listing that moved
         -- out of a moderator's areas takes its history with it.
         AND ($1::text[] IS NULL OR (d.area=ANY($1) AND c."communitySlug"=ANY($1)))
       UNION ALL
       SELECT 'recovery:'||x.run||':'||x.camp, 'recovery', c.name, c."communitySlug",
         'Crawl succeeded after a failure', NULL, x.at, NULL, c.id, x.url, x.run || ' ' || x.failed
       FROM recoveries x JOIN "Camp" c ON c.id=x.camp
       WHERE ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
       UNION ALL
       SELECT 'dates:'||w.id, 'dates', c.name, c."communitySlug",
         'Session dates added automatically', NULL, w.happened, NULL, c.id, w.proof->0->>'url', NULL
       FROM "DateWatch" w JOIN "Camp" c ON c.id=w.camp
       WHERE w.kind='publish' AND w.happened >= now() - make_interval(days => $2)
         AND NOT EXISTS (SELECT FROM "DateWatch" u WHERE u.camp=w.camp AND u.binding=w.binding
           AND u.kind='undo' AND u.id>w.id)
         AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
     ) events ORDER BY at DESC, key LIMIT $3`,
    [scope ?? null, RESOLVED_DAYS, limit, AUTOMATIC_CHECK_NOTE.length, AUTOMATIC_CHECK_NOTE],
  );
  return rows.map(resolution);
}

function safeHttp(url: string | null) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

export function resolution({ ref, source, run, ...row }: ResolutionRow): Resolution {
  const id = encodeURIComponent(ref);
  const page = safeHttp(source);
  const evidence = page ? { label: 'Source page', href: page } : null;
  switch (row.kind) {
    case 'proposal':
      // The query admits a proposal without a reviewer only as an automatic check.
      if (row.by === null)
        return { ...row, by: 'Automatic check', automatic: true, evidence, trail: { label: 'Decision record', href: '/admin/changes/' + id } };
      return { ...row, by: row.by, automatic: false, evidence, trail: { label: 'Decision record', href: '/admin/changes/' + id } };
    case 'provider':
      return { ...row, by: row.by ?? 'Staff', automatic: false, evidence, trail: { label: 'Decision record', href: '/admin/provider-changes/' + id } };
    case 'correction':
      return { ...row, by: 'Staff · name not recorded', automatic: false, evidence: null, trail: { label: 'Listing history', href: '/admin/camps/' + id } };
    case 'flag':
      return { ...row, by: row.by ?? 'Staff', automatic: false, evidence: null, trail: { label: 'Closed flags', href: '/admin/flags?view=closed' } };
    case 'source':
      return {
        ...row,
        outcome: sourceOutcomes[row.outcome] ?? row.outcome,
        by: row.by ?? 'Staff',
        automatic: false,
        evidence: run ? { label: 'Failed crawl', href: '/admin/crawls?runId=' + encodeURIComponent(run) } : evidence,
        trail: { label: 'Recent decisions', href: '/admin/source-checks' },
      };
    case 'recovery': {
      const [success, failed] = (run ?? '').split(' ');
      return {
        ...row,
        by: 'Automatic refresh',
        automatic: true,
        evidence: { label: 'Successful crawl', href: '/admin/crawls?runId=' + encodeURIComponent(success) },
        trail: { label: 'Earlier failure', href: '/admin/crawls?runId=' + encodeURIComponent(failed) },
      };
    }
    case 'dates':
      return {
        ...row,
        by: 'Automatic date check',
        automatic: true,
        evidence,
        trail: { label: 'Auto-added dates', href: '/admin/crawls/refresh?view=added' },
      };
  }
}
