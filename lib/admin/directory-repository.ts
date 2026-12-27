import { aftercareEnd } from '@/lib/aftercare';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL, NAMED_CAMP_SQL, PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { WEBSITE_SQL } from './crawl-queue';
import { parseDomain } from './onboarding-validation';

// Shared catalog pages often have many workshops with identical logistics.
// A season-sheet heading can stand in for a title, but two named programs
// need matching titles before we suggest merging their records.
function programTitle(name: string): string {
  const title = name.toLowerCase()
    .replace(/\b20\d\d\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return /^(?:school days? off|school break)(?: camps?)?$/.test(title) ? '' : title;
}

export interface DirectoryRecord {
  id: string;
  kind: 'camp' | 'provider';
  name: string;
  community: string;
  url: string;
  city: string;
  neighborhood: string;
  address: string;
  provider: string;
  type: string;
  draft: boolean;
  visible: boolean;
  version: string;
  count: number;
  verified: boolean;
  upcoming: number;
  missingHours: number;
  missingRates:number;
  firstMissingHours: string | null;
  hasCurrentSessions: boolean;
  prices: number;
  ages: boolean;
  recent: boolean;
  crawlHistory: { status:string; changed:string[]; partial:boolean; day:string }[] | null;
  opens: string | null;
  registration: string;
  reviews: number;
  /** Fingerprint of stated ages and fees. Null when either is missing. */
  offer: string | null;
  matches: string[];
  /** Listings on the same page and address with the same ages and fees. */
  split: string[];
  state: string | null;
  zip: string | null;
  /** The description, read by the venue checks. */
  venueNote: string | null;
}

interface Candidate {
  id: string;
  name: string;
  city: string;
  communitySlug: string;
  websiteUrl: string;
  sourceLabel: string;
  sourceKey: string;
  provenanceExcerpt: string;
  possibleDuplicateOfName: string | null;
  aggregatorSourceId: string | null;
}

export async function getDirectory(scope: string[] | undefined, year: number) {
  const db = getPool();
  const [entries, candidates] = await Promise.all([
    db.query<DirectoryRecord>(
      `
      WITH logs AS (
        SELECT entry->>'campId' camp, entry, cr."startedAt",
          row_number() OVER (PARTITION BY entry->>'campId' ORDER BY cr."startedAt" DESC,cr.id) position
        FROM "CrawlRun" cr CROSS JOIN LATERAL jsonb_array_elements(cr."campLog") entry
        WHERE cr."startedAt" >= now()-interval '45 days'
      ), history AS (
        SELECT camp,json_agg(json_build_object('status',entry->>'status','changed',entry->'fieldsChanged',
          'partial',entry->'incomplete' IS NOT NULL,'day',to_char("startedAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD'))
          ORDER BY position) AS attempts FROM logs WHERE position<=5 GROUP BY camp
      )
      SELECT c.id, 'camp' kind, c.name, c."communitySlug" community, c."websiteUrl" url,
        c.city, c.neighborhood, c.address, p.name provider, c."campType"::text type,
        c."directoryStatus" = 'DRAFT' draft, (c."directoryStatus" = 'PUBLISHED' AND ${NAMED_CAMP_SQL}) visible,
        (c."dataConfidence"='VERIFIED' AND c."lastVerifiedAt" IS NOT NULL) verified,
        c.xmin::text version, c."registrationOpenDate"::text opens, c."registrationStatus"::text registration,
        (SELECT count(*)::int FROM "SavedCamp" WHERE "campId" = c.id) count,
        EXISTS(SELECT FROM "CampAgeGroup" g WHERE g."campId"=c.id AND
          coalesce(g."minAge",g."maxAge",g."minGrade",g."maxGrade") IS NOT NULL) AS ages,
        coalesce(c."lastCrawledAt">=now()-interval '30 days',false) AS recent,
        history.attempts AS "crawlHistory",
        season.upcoming, season."missingRates", season."missingHours", season."firstMissingHours",
        EXISTS (SELECT 1 FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL
          AND s."endDate" >= CURRENT_DATE) AS "hasCurrentSessions",
        (SELECT count(*)::int FROM "CampPricing" WHERE "campId" = c.id) prices,
        (SELECT count(*)::int FROM "CampChangeProposal" WHERE "campId" = c.id AND status = 'PENDING') reviews,
        (SELECT md5(string_agg(g."minAge"||'/'||g."maxAge"||'/'||coalesce(g."minGrade"::text,'')||'/'||coalesce(g."maxGrade"::text,''), ','
            ORDER BY g."minAge", g."maxAge", g."minGrade", g."maxGrade"))
          FROM "CampAgeGroup" g WHERE g."campId"=c.id AND g."minAge" IS NOT NULL AND g."maxAge" IS NOT NULL)
        || (SELECT md5(string_agg(DISTINCT price.amount||'/'||price.unit, ',')) FROM "CampPricing" price WHERE price."campId"=c.id) AS offer,
        c.state, c.zip,
        -- The description tells "venue to be announced" from a plain gap.
        CASE WHEN coalesce(c.address,'') !~* '[0-9][a-z]?[[:space:]]+([a-z]|[0-9]+(st|nd|rd|th))' THEN c.description END AS "venueNote"
      FROM "Camp" c LEFT JOIN "Provider" p ON p.id = c."providerId" AND p."communitySlug" = c."communitySlug"
      LEFT JOIN history ON history.camp=c.id
      CROSS JOIN LATERAL (
        SELECT count(*)::int upcoming, count(*) FILTER (WHERE unpriced)::int AS "missingRates", count(*) FILTER (WHERE incomplete)::int AS "missingHours",
          (array_agg(id ORDER BY "startDate", id) FILTER (WHERE incomplete))[1] AS "firstMissingHours"
        FROM (
          SELECT s.id, s."startDate", NOT EXISTS(SELECT FROM "CampPricing" price WHERE price."campId"=c.id
            AND (price."scheduleId" IS NULL OR price."scheduleId"=s.id)) AS unpriced, c."campType" <> 'SLEEPAWAY'
            AND NOT EXISTS (SELECT 1 FROM "SessionHours" h WHERE h.session=s.id AND h.guidance ? 'start')
            AND (nullif(trim(s."startTime"), '') IS NULL OR nullif(trim(s."endTime"), '') IS NULL) AS incomplete
          FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL
            AND s."endDate" >= make_date($2,1,1) AND s."startDate" < make_date($2+1,1,1)
        ) sessions
      ) season
      WHERE ${ACTIVE_CAMP_SQL} AND ($1::text[] IS NULL OR c."communitySlug" = ANY($1))
      UNION ALL
      SELECT p.id, 'provider', p.name, p."communitySlug", p."websiteUrl", p.city, '', p.address, '', '',
        false, false, false, p.xmin::text, null, null,
        (SELECT count(*)::int FROM "Camp" c WHERE c."providerId" = p.id AND c."communitySlug" = p."communitySlug"),
        false,false,null,0, 0, 0, null, false, 0, (SELECT count(*)::int FROM "ProviderChangeProposal" WHERE "providerId" = p.id AND status = 'PENDING'), null,
        null, null, null
      FROM "Provider" p WHERE p."archivedAt" IS NULL AND ($1::text[] IS NULL OR p."communitySlug" = ANY($1))
      ORDER BY name, id`,
      [scope ?? null, year],
    ),
    db.query<Candidate>(
      `SELECT id,name,city,"communitySlug","websiteUrl","sourceLabel","sourceKey",
      "provenanceExcerpt","possibleDuplicateOfName","aggregatorSourceId" FROM "ProviderCandidate"
      WHERE status='PENDING' AND ($1::text[] IS NULL OR "communitySlug"=ANY($1)) ORDER BY "createdAt" DESC`,
      [scope ?? null],
    ),
  ]);
  const groups = new Map<string, DirectoryRecord[]>();
  for (const row of entries.rows) {
    row.matches = [];
    row.split = [];
    const name = row.name
      .toLowerCase()
      .replace(/\bcamp(s)?\b/g, '')
      .replace(/[^a-z0-9]/g, '');
    const host = parseDomain(row.url);
    // A shared host alone is useful for providers, but not for separate programs.
    const key = row.kind === 'provider' ? host : name.length >= 3 && host ? host + '/' + name : null;
    if (!key) continue;
    const bucket = JSON.stringify([row.kind, row.community, key]);
    const matches = groups.get(bucket) ?? [];
    for (const other of matches) {
      row.matches.push(other.id);
      other.matches.push(row.id);
    }
    matches.push(row);
    groups.set(bucket, matches);
  }
  // Also surface possible season-sheet duplicates with matching offers.
  const offers = new Map<string, DirectoryRecord[]>();
  for (const row of entries.rows) {
    if (row.kind !== 'camp' || row.draft || !row.offer || !row.address?.trim() || !row.url) continue;
    const page = row.url.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[/#?]+$/, '');
    const key = JSON.stringify([row.community, page, row.city?.trim().toLowerCase(), row.address.trim().toLowerCase(), row.offer]);
    const same = offers.get(key) ?? [];
    const title = programTitle(row.name);
    for (const other of same) {
      const otherTitle = programTitle(other.name);
      if (title && otherTitle && title !== otherTitle) continue;
      row.split.push(other.id);
      other.split.push(row.id);
      if (!row.matches.includes(other.id)) {
        row.matches.push(other.id);
        other.matches.push(row.id);
      }
    }
    same.push(row);
    offers.set(key, same);
  }
  return { records: entries.rows, candidates: candidates.rows };
}

export interface Decision {
  id: string;
  kind: string;
  entity: string | null;
  name: string;
  action: string;
  actor: string;
  details: string | null;
  happened: Date | null;
  proposal: string | null;
  source: string | null;
  total: number;
}

export async function getDirectoryHistory(
  scope: string[] | undefined,
  search: string,
  entity: string,
  page: number,
) {
  const { rows } = await getPool().query<Decision>(
    `
    WITH decisions AS (
      SELECT 'camp' kind, c."communitySlug" community, c.id entity, c.name, p.id, p.status::text action,
        p."reviewedBy" actor, p."reviewerNotes" details, coalesce(p."reviewedAt",p."createdAt") happened,
        p.id proposal, p."sourceUrl" source
      FROM "CampChangeProposal" p JOIN "Camp" c ON c.id=p."campId" WHERE p.status <> 'PENDING'
      UNION ALL
      SELECT 'provider', v."communitySlug", v.id, v.name, p.id, p.status::text,
        p."reviewedBy",p."reviewerNotes",coalesce(p."reviewedAt",p."createdAt"),p.id,p."sourceUrl"
      FROM "ProviderChangeProposal" p JOIN "Provider" v ON v.id=p."providerId" WHERE p.status <> 'PENDING'
      UNION ALL
      -- Every complete review includes one website claim. Use it as the
      -- receipt so a camp with many sessions still has one history row.
      SELECT 'camp', c."communitySlug", c.id, c.name, e.id,
        CASE WHEN e.method='provider-review' THEN 'Staff confirmed' ELSE 'Owner confirmed' END,
        e.actor, e.notes, e."createdAt", null, coalesce(src."sourceRef", decision."sourceRef")
      FROM "SurfaceVerificationEvent" e
      JOIN "SurfaceClaimDefinition" d ON d.id=e."claimId" AND d."fieldOrBehavior"='websiteUrl'
      JOIN "Camp" c ON c.id=d."subjectId" AND d.id='camp.' || c.id || '.field.websiteUrl'
      JOIN "SurfaceEvidence" decision ON decision.id=ANY(e."evidenceIds") AND decision."claimId"=d.id
        AND decision."collectedBy"=e.actor AND decision."evidenceType"='human_attestation'
        AND decision.method='attestation'
      LEFT JOIN "SurfaceEvidence" src ON src.id=decision.metadata->>'sourceEvidenceId'
        AND src.id=ANY(e."evidenceIds") AND src."claimId"=d.id AND src."evidenceType"='crawl_observation'
        AND src.metadata->>'reviewKind'='ai-source-review'
        AND src.metadata->>'valueSha256'=decision.metadata->>'valueSha256'
      WHERE e.type='verification' AND (
        (e.method='provider-review' AND e.status='assumed' AND decision.metadata->>'reviewKind'='provider-review')
        OR (e.method='attestation' AND e.status='verified' AND src.id IS NOT NULL
          AND decision.metadata->>'reviewKind'='owner-confirmation'
          AND decision.metadata->>'packetSha256' ~ '^[a-f0-9]{64}$'
          AND decision."integrityRef"='sha256:' || (decision.metadata->>'packetSha256')))
      UNION ALL
      SELECT 'camp', c."communitySlug", c.id, c.name, l.id, l."fieldName", l."changedBy",
        json_build_object('before',l."oldValue",'after',l."newValue")::text, l."changedAt", l."proposalId", null
      FROM "CampChangeLog" l JOIN "Camp" c ON c.id=l."campId"
      UNION ALL
      SELECT 'provider', p."communitySlug", p.id, p.name, l.id, l."fieldName", l."changedBy",
        json_build_object('before',l."oldValue",'after',l."newValue")::text, l."changedAt", null, null
      FROM "ProviderChangeLog" l JOIN "Provider" p ON p.id=l."providerId"
      UNION ALL
      SELECT 'provider', "communitySlug", "approvedProviderId", name, id, status::text,
        "reviewedBy","reviewerNotes","reviewedAt",null,"websiteUrl"
      FROM "ProviderCandidate" WHERE status <> 'PENDING'
      UNION ALL
      SELECT lower(f."entityType"::text), coalesce(c."communitySlug",v."communitySlug"), f."entityId",
        coalesce(c.name,v.name), f.id, 'Flag ' || f.status::text, f."resolvedBy", f.comment, f."resolvedAt",null,null
      FROM "ReviewFlag" f LEFT JOIN "Camp" c ON f."entityType"='CAMP' AND c.id=f."entityId"
      LEFT JOIN "Provider" v ON f."entityType"='PROVIDER' AND v.id=f."entityId"
      WHERE f.status <> 'OPEN' AND coalesce(c.id,v.id) IS NOT NULL
    ) SELECT *, count(*) OVER()::int total FROM decisions
    WHERE ($1::text[] IS NULL OR community=ANY($1)) AND ($3='' OR entity=$3)
      AND strpos(lower(concat_ws(' ', name, action, actor, details, source)),lower($2))>0
    ORDER BY happened DESC NULLS LAST, kind, id LIMIT 30 OFFSET $4`,
    [scope ?? null, search, entity, (page - 1) * 30],
  );
  return rows;
}

export async function getDraftStatus(id: string) {
  const { rows } = await getPool().query<{ version: string; ready: boolean }>(
    `
    SELECT c.xmin::text version, (${NAMED_CAMP_SQL} AND ${WEBSITE_SQL} AND trim(c.city) <> ''
      AND ${ACTIVE_CAMP_SQL}) ready FROM "Camp" c WHERE c.id=$1 AND c."directoryStatus"='DRAFT'`,
    [id],
  );
  return rows[0];
}

export async function missingPickupSessions(scope:string[]|undefined,year:number) {
  const result=await getPool().query<{camp:string;id:string;endTime:string|null;latePickup:string|null}>(`
    SELECT c.id AS camp,s.id,COALESCE(s."endTime", h.guidance->>'end') AS "endTime",s."latePickup"
    FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id LEFT JOIN "SessionHours" h ON h.session=s.id
    WHERE ${PUBLIC_CAMP_SQL} AND c."campType" NOT IN ('SLEEPAWAY','VIRTUAL') AND s."archivedAt" IS NULL
      AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1)) AND s."startDate">=make_date($2,1,1) AND s."startDate"<make_date($2+1,1,1)
    ORDER BY s."startDate",s.id`, [scope??null,year]);
  const gaps=new Map<string,string[]>();
  for(const row of result.rows) {
    if(aftercareEnd(row)) continue;
    if(!gaps.has(row.camp)) gaps.set(row.camp,[]);
    gaps.get(row.camp)!.push(row.id);
  }
  return gaps;
}
