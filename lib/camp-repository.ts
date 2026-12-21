import { outsideColorado, statewide } from './communities';
import { publicAvailability } from './public-availability';
import { COMMUNITY_LABEL_SQL, PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
/**
 * lib/camp-repository.ts — typed queries for the Camp domain
 *
 * All functions use raw pg to avoid Prisma binary requirements on
 * non-x64 platforms. Returns fully typed Camp objects (lib/types.ts).
 */

import { getPool } from "@/lib/db";
import { Camp, CampCategory, CampType, Community } from "@/lib/types";

// ─── SQL ──────────────────────────────────────────────────────────────────

// Aggregate each collection independently to avoid multiplying sessions by
// every age group and price on the Saved page.
export const CAMP_COLLECTIONS_SQL = `
    COALESCE((
      SELECT json_agg(jsonb_build_object(
        'id', ag."id", 'label', ag."label",
        'minAge', ag."minAge", 'maxAge', ag."maxAge",
        'minGrade', ag."minGrade", 'maxGrade', ag."maxGrade"
      ) ORDER BY ag."minAge" ASC NULLS LAST, ag."label" ASC)
      FROM "CampAgeGroup" ag WHERE ag."campId" = c."id"
    ), '[]') AS "ageGroups",
    COALESCE((
      SELECT json_agg(jsonb_build_object(
        'id', s."id", 'label', s."label",
        'startDate', s."startDate"::text, 'endDate', s."endDate"::text,
        'startTime', s."startTime", 'endTime', s."endTime",
        'earlyDropOff', s."earlyDropOff", 'latePickup', s."latePickup",
        'minGrade', s."minGrade", 'maxGrade', s."maxGrade", 'minAge', s."minAge", 'maxAge', s."maxAge"
      ) || CASE WHEN h.session IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('hoursGuide', h.guidance) END
        || CASE WHEN b.session IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('booking', jsonb_build_object(
          'bookable', b.bookable, 'observed', to_char(b.observed AT TIME ZONE 'America/Denver', 'YYYY-MM-DD'))) END
      ORDER BY s."startDate" ASC NULLS LAST, s."label" ASC)
      FROM "CampSchedule" s LEFT JOIN "SessionHours" h ON h.session=s.id LEFT JOIN "SessionBooking" b ON b.session=s.id
        AND b.observed >= now() - interval '3 days'
      WHERE s."campId" = c."id" AND s."archivedAt" IS NULL
    ), '[]') AS "schedules",
    COALESCE((
      SELECT json_agg(jsonb_build_object(
        'id', p."id", 'label', p."label", 'scheduleId', p."scheduleId",
        'amount', p."amount"::float, 'unit', p."unit",
        'durationWeeks', p."durationWeeks",
        'ageQualifier', p."ageQualifier", 'discountNotes', p."discountNotes"
      ) ORDER BY p."amount" ASC NULLS LAST)
      FROM "CampPricing" p WHERE p."campId" = c."id"
    ), '[]') AS "pricing"
`;

// A provider's listings spell its name one way: the spelling most of them use
// ("Dream Big Day Camp", not "Dream BIG Day Camp" on two of them). A listing
// with no organization name is not given one.
const ORGANIZATION_KEY = (column: string) => `lower(regexp_replace(${column}, '[^[:alnum:]]', '', 'g'))`;
const ORGANIZATION_SQL = `COALESCE((
    SELECT trim(o."organizationName") FROM "Camp" o
    WHERE c."providerId" IS NOT NULL AND o."providerId" = c."providerId" AND o."archivedAt" IS NULL
      AND ${ORGANIZATION_KEY('o."organizationName"')} = ${ORGANIZATION_KEY('c."organizationName"')}
    GROUP BY trim(o."organizationName") ORDER BY count(*) DESC, trim(o."organizationName") LIMIT 1
  ), NULLIF(trim(c."organizationName"), ''))`;

// Every place the directory knows: cities, each neighborhood ("Virginia
// Village and Central Park" is two), and street names ("1500 S Broadway").
// A listing carries the ones its name mentions (listing-title.ts).
const NAME_KEY = (column: string) => `lower(regexp_replace(replace(${column}, '&', 'and'), '[^[:alnum:]]', '', 'g'))`;
const DIRECTORY_PLACES_SQL = `directory_places AS MATERIALIZED (
    SELECT DISTINCT place, ${NAME_KEY('place')} AS key FROM (
      SELECT trim(part) AS place FROM "Camp" d, LATERAL regexp_split_to_table(
        concat_ws('|', d.city, d.neighborhood,
          regexp_replace(split_part(d.address, ',', 1), '^[[:space:]]*[0-9]+[[:alpha:]]?[[:space:]]+([NSEW]\\.?[[:space:]]+)?', '')),
        '[[:space:]]+and[[:space:]]+|[|,/()]') AS part
      WHERE d."archivedAt" IS NULL
    ) parts WHERE length(place) > 2 AND place !~ '^[0-9]'
  )`;
const NAME_PLACES_SQL = `ARRAY(SELECT dp.place FROM directory_places dp
    WHERE length(dp.key) > 2 AND strpos(${NAME_KEY('c.name')}, dp.key) > 0 ORDER BY dp.place)`;

const CAMPS_WITH_RELATIONS_SQL = `
  WITH ${DIRECTORY_PLACES_SQL}
  SELECT
    c.id, c.slug, ${PUBLIC_NAME_SQL} AS name, c.description, NULL::text AS notes, c."campType", c.category,
    c."websiteUrl", c."applicationUrl", c."contactEmail", c."contactPhone", c."socialLinks",
    c."interestingDetails", c."paymentTerms", c.city, c.region, c.neighborhood, c.address, c.latitude, c.longitude,
    c."lunchIncluded", c."registrationOpenTime", c."registrationStatus",
    c."dataConfidence", c."lastVerifiedAt", c."sourceUrl", ${ORGANIZATION_SQL} AS "organizationName", c."providerId",
    (SELECT NULLIF(trim(p.name), '') FROM "Provider" p WHERE p.id = c."providerId") AS "providerName",
    ${NAME_PLACES_SQL} AS "namePlaces",
    c."campTypes", c."categories", c.state, c.zip,
    c."communitySlug", ${COMMUNITY_LABEL_SQL} AS "displayName",
    c."registrationOpenDate"::text AS "registrationOpenDate",
    c."registrationCloseDate"::text AS "registrationCloseDate", c."registrationSeason",
    -- What CampFit's last reads of the camp's website found (migration 058).
    -- Down only after two failed reads of the address the listing still uses.
    to_char(c."pageReachedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "pageReachedAt",
    CASE WHEN c."pageDownChecks" >= 2 AND c."pageDownUrl" = c."websiteUrl" THEN to_char(c."pageDownSince" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END AS "pageDownSince",
    c."registrationSeen", to_char(c."registrationSeenAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "registrationSeenAt",
    (SELECT '/provider-icon/' || i.provider || '?v=' || left(i.digest, 12) FROM "ProviderIcon" i
      WHERE i.provider = c."providerId" AND i.image IS NOT NULL) AS "providerIcon",
    ${CAMP_COLLECTIONS_SQL}
  FROM "Camp" c
  WHERE ${PUBLIC_CAMP_SQL}
`;

// ─── Public API ───────────────────────────────────────────────────────────

/**
 * Fetch all camps for a community with their related age groups, schedules, and pricing.
 */
// A public search scope only. Never use a virtual area for staff queries.
export async function getDirectoryCamps(area: string): Promise<Camp[]> {
  if (area !== statewide) return getAllCamps(area);
  // Statewide is every Colorado community, including legacy unconfigured ones.
  const result = await getPool().query<Camp>(
    `${CAMPS_WITH_RELATIONS_SQL} AND c."communitySlug" <> ALL($1::text[]) GROUP BY c."id" ORDER BY c."name", c."id"`,
    [outsideColorado]
  );
  return result.rows.map(camp => publicAvailability(camp));
}

export async function getAllCamps(communitySlug: string): Promise<Camp[]> {
  const pool = getPool();
  const result = await pool.query<Camp>(
    `${CAMPS_WITH_RELATIONS_SQL} AND c."communitySlug" = $1 GROUP BY c."id" ORDER BY c."name"`,
    [communitySlug]
  );
  return result.rows.map(camp => publicAvailability(camp));
}

/**
 * Fetch a single camp by slug, with all related data.
 */
export async function getCampBySlug(slug: string, everySession = false): Promise<Camp | null> {
  const pool = getPool();
  const result = await pool.query<Camp>(
    `${CAMPS_WITH_RELATIONS_SQL} AND (c."slug" = $1 OR c.id = (
      SELECT old."mergedIntoId" FROM "Camp" old WHERE old.slug = $1
        AND old."communitySlug" = c."communitySlug" AND old."archivedAt" IS NOT NULL
        AND old."directoryStatus" = 'PUBLISHED')) GROUP BY c."id"`,
    [slug]
  );
  return result.rows[0] ? publicAvailability(result.rows[0], new Date(), everySession) : null;
}

/**
 * A provider's other public listings in the same community, so its summer
 * and school-break programs read as one provider without being one record.
 */
export async function getProviderListings(
  camp: Pick<Camp, 'id' | 'providerId' | 'communitySlug'>,
): Promise<{ provider: string; listings: Camp[] } | null> {
  if (!camp.providerId || !camp.communitySlug) return null;
  const pool = getPool();
  const [owner, result] = await Promise.all([
    pool.query<{ name: string }>(
      `SELECT trim(name) AS name FROM "Provider" WHERE id = $1 AND "communitySlug" = $2 AND "archivedAt" IS NULL`,
      [camp.providerId, camp.communitySlug]),
    pool.query<Camp>(
      `${CAMPS_WITH_RELATIONS_SQL} AND c."providerId" = $1 AND c."communitySlug" = $2 AND c.id <> $3
       GROUP BY c."id" ORDER BY c."name", c."id"`,
      [camp.providerId, camp.communitySlug, camp.id]),
  ]);
  const provider = owner.rows[0]?.name;
  if (!provider || !result.rows.length) return null;
  return { provider, listings: result.rows.map(row => publicAvailability(row)) };
}

/**
 * Fetch camps filtered by community, category and/or camp type.
 * Full-text and age filtering is done client-side after fetching.
 */
export async function getCampsByType(
  communitySlug: string,
  campType?: CampType,
  category?: CampCategory
): Promise<Camp[]> {
  const pool = getPool();
  const conditions: string[] = [`c."communitySlug" = $1`];
  const params: (string | undefined)[] = [communitySlug];

  if (campType) {
    params.push(campType);
    conditions.push(`$${params.length}::text = ANY(
      CASE WHEN cardinality(c."campTypes") > 0 THEN c."campTypes"
        ELSE ARRAY[c."campType"::text] END)`);
  }
  if (category) {
    params.push(category);
    conditions.push(`$${params.length}::text = ANY(
      CASE WHEN cardinality(c."categories") > 0 THEN c."categories"
        ELSE ARRAY[c."category"::text] END)`);
  }

  const where = `AND ${conditions.join(" AND ")}`;

  const result = await pool.query<Camp>(
    `${CAMPS_WITH_RELATIONS_SQL} ${where} GROUP BY c."id" ORDER BY c."name"`,
    params
  );
  return result.rows.map(camp => publicAvailability(camp));
}

/**
 * Lightweight camp list (no relations) for building metadata or sitemaps.
 */
export async function getCampSlugs(): Promise<{ slug: string; name: string; communitySlug: string }[]> {
  const pool = getPool();
  const result = await pool.query<{ slug: string; name: string; communitySlug: string }>(
    `SELECT "slug", ${PUBLIC_NAME_SQL} AS name, "communitySlug" FROM "Camp" c WHERE ${PUBLIC_CAMP_SQL} ORDER BY "name"`
  );
  return result.rows;
}

/**
 * Returns distinct communities with camp counts, ordered by count descending.
 */
export async function getDistinctCommunities(): Promise<Community[]> {
  const pool = getPool();
  const result = await pool.query<Community>(
    // Camp.displayName defaults to Denver even when staff add camps elsewhere.
    `SELECT "communitySlug", COUNT(*)::int AS count,
       array_remove(array_agg(DISTINCT NULLIF(trim(city), '') ORDER BY NULLIF(trim(city), ''))
         FILTER (WHERE strpos(lower(coalesce(neighborhood, '')), 'outside of ' || lower(trim(city))) = 0), NULL) AS cities,
       COALESCE(mode() WITHIN GROUP (ORDER BY NULLIF(trim("displayName"), ''))
         FILTER (WHERE "communitySlug" = 'denver' OR "displayName" <> 'Denver'),
         initcap(replace("communitySlug", '-', ' '))) AS "displayName"
     FROM "Camp" c WHERE ${PUBLIC_CAMP_SQL}
     GROUP BY "communitySlug"
     ORDER BY count DESC, "communitySlug"`
  );
  return result.rows;
}
