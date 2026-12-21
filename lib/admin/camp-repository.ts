/**
 * lib/admin/camp-repository.ts — admin camp-create repository (campfit#90
 * Wave 2 Task B / R3 / AC3). Mirrors `provider-repository.ts`'s
 * `createProvider`/`makeUniqueSlug` shape. Raw `pg` via `getPool()` only —
 * no ORM. Schema source of truth is the SQL in `prisma/migrations/`, run
 * through node-pg-migrate (see `scripts/test-db-reset.ts`'s header comment).
 */
import { looksLikeArtifactName } from '@/lib/ingestion/content-guards';
import { MISSING_FIELDS_SQL, WEBSITE_SQL } from './crawl-queue';
import { ACTIVE_CAMP_SQL, NAMED_CAMP_SQL } from '@/lib/public-camp';
import { getPool } from '@/lib/db';
import type { Camp, CampType, CampCategory, CampAgeGroup, CampSchedule, CampPricing } from '@/lib/types';
import { isValidHttpUrl } from './onboarding-validation';
import { forgetKeptFields } from './review-kept';
import { writeChangeLogs } from './changelog-repository';
import { RepositoryConnectionError } from './repository-errors';
import { lockCampForClaimWrites, withdrawEditedFields } from './unreviewed-change';
import { refreshCampVerificationCacheOnLockedClient } from './verification-authority';

function db() {
  return getPool();
}

export async function updateCampAttestationAuditTrail(
  campId: string,
  patch: Record<string, unknown>,
  queryable: { query: (text: string, values: unknown[]) => Promise<unknown> } = db(),
): Promise<void> {
  await queryable.query(
    `UPDATE "Camp"
     SET "fieldSources" = COALESCE("fieldSources", '{}') || $1::jsonb,
         "lastVerifiedAt" = now()
     WHERE id = $2`,
    [JSON.stringify(patch), campId],
  );
}

/**
 * Forget which page text these fields were approved from. A crawl withholds a
 * change to a field approved from the same page text (decided-changes.ts);
 * once a person edits the field by hand, the stored value is no longer the
 * approved one, so the page's reading must be proposed again.
 */
export async function clearApprovedPageFingerprints(
  queryable: { query: (text: string, values: unknown[]) => Promise<unknown> },
  campId: string,
  fields: readonly string[],
): Promise<void> {
  if (fields.length === 0) return;
  await queryable.query(
    `UPDATE "Camp" c
        SET "fieldSources" = (
          SELECT COALESCE(jsonb_object_agg(e.key,
                   CASE WHEN e.key = ANY($2::text[]) AND jsonb_typeof(e.value) = 'object' THEN e.value - 'contentFingerprint' ELSE e.value END), '{}'::jsonb)
            FROM jsonb_each(c."fieldSources") AS e)
      WHERE c.id = $1 AND c."fieldSources" IS NOT NULL AND jsonb_typeof(c."fieldSources") = 'object'`,
    [campId, [...fields]],
  );
  // The same goes for a value a reviewer chose to keep: it has now changed.
  await forgetKeptFields(queryable, campId, fields);
}

export const ADMIN_CAMP_EDITABLE_FIELDS: ReadonlySet<string> = new Set([
  'name', 'organizationName', 'providerId', 'websiteUrl', 'description', 'notes', 'interestingDetails', 'paymentTerms',
  'campType', 'category', 'campTypes', 'categories', 'registrationStatus', 'registrationOpenDate', 'registrationOpenTime', 'registrationCloseDate',
  'lunchIncluded', 'city', 'neighborhood', 'address', 'state', 'zip',
  'applicationUrl', 'contactEmail', 'contactPhone', 'socialLinks', 'programHeading', 'registrationSeason', 'morePages',
]);

/** This program's heading as the provider's page prints it, or null to clear. Undefined when unusable. */
export function programHeadingInput(value: unknown): string | null | undefined {
  if (value == null) return null;
  if (typeof value !== 'string') return undefined;
  const heading = value.trim();
  if (!heading) return null;
  return heading.length > 120 || /[\u0000-\u001f\u007f]/.test(heading) || !/[a-z0-9]/i.test(heading) ? undefined : heading;
}

export async function updateAdminCampFields(
  campId: string,
  updates: Array<[string, unknown]>,
  actor = 'admin',
): Promise<{ current: Record<string, unknown>; changes: Array<[string, unknown]> } | null> {
  const client = await db().connect().catch((error) => {
    throw new RepositoryConnectionError(error);
  });
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, campId);
    const result = await updateLockedCampFields(client, campId, updates, actor);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// The caller owns the transaction and holds lockCampForClaimWrites.
export async function updateLockedCampFields(
  client: import('pg').PoolClient,
  campId: string,
  updates: Array<[string, unknown]>,
  actor: string,
) {
  const changes = [...updates];
  for (const [field] of updates) {
    if (!ADMIN_CAMP_EDITABLE_FIELDS.has(field)) throw new Error(`Invalid editable camp field: ${field}`);
  }
  const { rows } = await client.query<Record<string, unknown>>('SELECT * FROM "Camp" WHERE id = $1 FOR UPDATE', [campId]);
  const current = rows[0];
  if (!current) return null;
  // Match review apply. Preserve a primary category/type while it remains selected.
  for (const [list, primary] of [['campTypes', 'campType'], ['categories', 'category']]) {
    const values = updates.find(([field]) => field === list)?.[1];
    if (Array.isArray(values) && values.length && !values.includes(current[primary]) &&
        !updates.some(([field]) => field === primary)) {
      changes.push([primary, values[0]]);
    }
  }
  const fields = changes.map(([field]) => field);
  const setClauses = changes.map(([field], index) => `"${field}" = $${index + 2}`).join(', ');
  await client.query(`UPDATE "Camp" SET ${setClauses}, "updatedAt" = NOW() WHERE id = $1`, [
    campId,
    ...changes.map(([, value]) => value ?? null),
  ]);
  // A website correction makes a failed listing due again through this
  // change log. The edit and the scheduling signal must commit together.
  const before = current;
  await writeChangeLogs(changes.map(([fieldName, newValue]) => ({
    campId, proposalId: null, fieldName, newValue, oldValue: before[fieldName],
    changedBy: actor, changeType: before[fieldName] == null || before[fieldName] === '' ? 'FIELD_POPULATED' : 'UPDATE',
  })), client);
  await clearApprovedPageFingerprints(client, campId, fields);
  // The edited values were not reviewed: none of them reads as verified.
  await withdrawEditedFields(client, campId, fields, {
    actor, method: 'manual-edit', notes: 'Edited by hand; the new value has not been reviewed.',
  });
  await refreshCampVerificationCacheOnLockedClient(client, campId);
  return { current, changes };
}

export interface AgeGroupInput {
  label: string;
  minAge: number | null;
  maxAge: number | null;
  minGrade: number | null;
  maxGrade: number | null;
}

export async function replaceAdminCampAgeGroups(campId: string, ageGroups: AgeGroupInput[], changedBy: string) {
  const client = await db().connect().catch((error) => {
    throw new RepositoryConnectionError(error);
  });
  let previous: unknown[];
  let rows: unknown[];
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, campId);
    previous = (await client.query(
      `SELECT label, "minAge", "maxAge", "minGrade", "maxGrade"
       FROM "CampAgeGroup" WHERE "campId" = $1 ORDER BY "minAge" ASC NULLS LAST`, [campId])).rows;
    await client.query(`DELETE FROM "CampAgeGroup" WHERE "campId" = $1`, [campId]);
    for (const ag of ageGroups) {
      if (!ag.label?.trim()) continue;
      await client.query(
        `INSERT INTO "CampAgeGroup" (id, "campId", label, "minAge", "maxAge", "minGrade", "maxGrade")
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)`,
        [campId, ag.label.trim(), ag.minAge ?? null, ag.maxAge ?? null, ag.minGrade ?? null, ag.maxGrade ?? null]);
    }
    await client.query(`UPDATE "Camp" SET "updatedAt" = now() WHERE id = $1`, [campId]);
    await clearApprovedPageFingerprints(client, campId, ['ageGroups']);
    await withdrawEditedFields(client, campId, ['ageGroups'], {
      actor: changedBy, method: 'manual-edit', notes: 'Edited by hand; the new value has not been reviewed.',
    });
    await refreshCampVerificationCacheOnLockedClient(client, campId);
    const saved = await client.query(
      `SELECT * FROM "CampAgeGroup" WHERE "campId" = $1 ORDER BY "minAge" ASC NULLS LAST`, [campId]);
    // Proposal approval checks this log while holding the same camp lock.
    await writeChangeLogs([{
      campId, proposalId: null, changedBy, fieldName: 'ageGroups', oldValue: previous,
      newValue: ageGroups.filter((row) => row.label?.trim()),
      changeType: previous.length === 0 ? 'FIELD_POPULATED' : 'UPDATE',
    }], client);
    await client.query('COMMIT');
    rows = saved.rows;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return rows;
}

export type AdminCampDetail = { directoryStatus: string; mergedIntoId: string | null } & Omit<Camp, 'organizationName' | 'providerId' | 'fieldSources' | 'registrationCloseDate'> & {
  organizationName: string | null;
  providerId: string | null;
  fieldSources: Exclude<Camp['fieldSources'], undefined>;
  registrationCloseDate: string | null;
  provider?: { id: string; name: string; domain: string | null } | null;
  createdAt: string;
  updatedAt: string;
  ageGroups: CampAgeGroup[];
  schedules: CampSchedule[];
  pricing: CampPricing[];
};

export type AdminCampPendingProposal = {
  id: string;
  createdAt: string;
  overallConfidence: number;
  appliedFields: string[];
  fieldCount: number | null;
};

export interface AdminCampRow {
  directoryStatus?: string;
  id: string;
  name: string;
  slug: string;
  websiteUrl: string | null;
  dataConfidence: string;
  lastVerifiedAt: string | null;
  communitySlug: string;
  registrationStatus: string;
  upcomingCount: number;
  missingFields: string[];
  missingFieldCount: number;
  pendingProposals: number;
  singleProposalId: string | null;
  hasName: boolean;
  hasWebsite: boolean;
}

export async function getAdminCampDetail(campId: string, queryable: Pick<import('pg').PoolClient, 'query'> = db()): Promise<AdminCampDetail | null> {
  type CampDatabaseRow = Omit<AdminCampDetail, 'ageGroups' | 'schedules' | 'pricing' | 'registrationOpenDate' | 'registrationCloseDate'> & {
    registrationOpenDate: string | Date | null;
    registrationCloseDate: string | Date | null;
  };
  const [campRes, ageRes, schedRes, priceRes] = await Promise.all([
    // The three legacy audit columns are timestamp without time zone. Let
    // Postgres apply its own write zone before pg can assume the app host's.
    queryable.query<CampDatabaseRow>(`SELECT c.*,
      c."createdAt"::timestamptz AS "createdAt", c."updatedAt"::timestamptz AS "updatedAt",
      c."lastVerifiedAt"::timestamptz AS "lastVerifiedAt", CASE WHEN p.id IS NOT NULL THEN
      json_build_object('id', p.id, 'name', p.name, 'domain', p.domain) END AS provider
      FROM "Camp" c LEFT JOIN "Provider" p ON p.id = c."providerId" AND p."communitySlug" = c."communitySlug"
      WHERE c.id = $1`, [campId]),
    queryable.query<CampAgeGroup>(`SELECT * FROM "CampAgeGroup" WHERE "campId" = $1 ORDER BY "minAge" ASC NULLS LAST, id`, [campId]),
    queryable.query<CampSchedule>(`
      SELECT s.id, s.xmin::text AS version, s.label, s."startDate"::text AS "startDate", s."endDate"::text AS "endDate",
        s."startTime", s."endTime", s."earlyDropOff", s."latePickup",
        s."minGrade", s."maxGrade", s."minAge", s."maxAge", h.guidance AS "hoursGuide", h.source AS "hoursSource",
        h.xmin::text AS "hoursVersion", to_char(h.observed AT TIME ZONE 'America/Denver','YYYY-MM-DD') AS "hoursObserved"
      FROM "CampSchedule" s LEFT JOIN "SessionHours" h ON h.session=s.id
      WHERE s."campId" = $1 AND s."archivedAt" IS NULL ORDER BY s."startDate" ASC, s.id`, [campId]),
    queryable.query<CampPricing>(`SELECT *, xmin::text AS version FROM "CampPricing" WHERE "campId" = $1 ORDER BY amount ASC, id`, [campId]),
  ]);
  if (!campRes.rows[0]) return null;
  const camp = campRes.rows[0];
  if (camp.registrationOpenDate instanceof Date) {
    camp.registrationOpenDate = camp.registrationOpenDate.toISOString().split('T')[0];
  }
  if (camp.registrationCloseDate instanceof Date) {
    camp.registrationCloseDate = camp.registrationCloseDate.toISOString().split('T')[0];
  }
  if (!camp.campTypes?.length) camp.campTypes = camp.campType ? [camp.campType] : [];
  if (!camp.categories?.length) camp.categories = camp.category ? [camp.category] : [];
  return { ...camp, ageGroups: ageRes.rows, schedules: schedRes.rows, pricing: priceRes.rows } as AdminCampDetail;
}

export async function getAdminCampPendingProposals(campId: string): Promise<AdminCampPendingProposal[]> {
  const { rows } = await db().query<AdminCampPendingProposal>(
    `SELECT id, "createdAt", "overallConfidence", "appliedFields",
            (SELECT count(*)::int FROM jsonb_object_keys("proposedChanges")) AS "fieldCount"
     FROM "CampChangeProposal"
     WHERE "campId" = $1 AND status = 'PENDING'
     ORDER BY priority DESC, "createdAt" DESC`,
    [campId],
  );
  return rows;
}

export async function getAdminCampsWithQuality(
  archived: 'active' | 'archived' = 'active',
  communitySlugs?: string[],
): Promise<AdminCampRow[]> {
  const values: unknown[] = [];
  const communityClause = communitySlugs
    ? `AND c."communitySlug" = ANY($1::text[])`
    : '';
  if (communityClause) values.push(communitySlugs);
  const { rows } = await db().query<AdminCampRow>(`
    SELECT records.*, cardinality("missingFields") AS "missingFieldCount"
    FROM (
      SELECT c."directoryStatus", ${NAMED_CAMP_SQL} AS "hasName", ${WEBSITE_SQL} AS "hasWebsite",
        c.id, c.name, c.slug, c."websiteUrl", c."dataConfidence", c."lastVerifiedAt",
        c."communitySlug", c."registrationStatus",
        (SELECT COUNT(*)::int FROM "CampSchedule" s WHERE s."campId" = c.id AND s."archivedAt" IS NULL
          AND COALESCE(s."endDate", s."startDate") >= CURRENT_DATE) AS "upcomingCount",
        ${MISSING_FIELDS_SQL} || CASE WHEN ${WEBSITE_SQL} THEN ARRAY[]::text[] ELSE ARRAY['website'] END AS "missingFields",
        pending.*
      FROM "Camp" c
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS "pendingProposals",
          CASE WHEN COUNT(*) = 1 THEN MIN(id::text) END AS "singleProposalId"
        FROM "CampChangeProposal" WHERE "campId" = c.id AND status = 'PENDING'
      ) pending
      WHERE ${archived === 'archived' ? 'c."archivedAt" IS NOT NULL' : ACTIVE_CAMP_SQL}
        ${communityClause}
    ) records
    ORDER BY ("pendingProposals" > 0) DESC, "missingFieldCount" DESC, "lastVerifiedAt" ASC NULLS FIRST, name, id
  `, values);
  return rows;
}

/**
 * Thrown for any camp-create input problem the route should surface as a
 * 400: missing/blank `providerId`, a `providerId` that doesn't resolve to an
 * existing non-archived `Provider` (camp create must never orphan a camp —
 * see the plan's "Camp-create bypassing provider linkage" stop-short risk),
 * or an invalid `websiteUrl`.
 */
export class CampCreateValidationError extends Error {}

type CreateCampInput = {
  name: string;
  providerId: string;
  campType: CampType;
  category: CampCategory;
  websiteUrl?: string | null;
  city?: string | null;
  neighborhood?: string | null;
  address?: string | null;
};

/**
 * Inserts a new `Camp` linked to an existing, non-archived `Provider`.
 * `campTypes`/`categories` are set to the single selected value
 * (`[campType]`/`[category]`), matching `onboard-url/route.ts`'s existing
 * single-value convention. New camps are unverified until crawled
 * (`dataConfidence: 'PLACEHOLDER'`), matching onboard-url's convention.
 */
export async function createCamp(input: CreateCampInput): Promise<Camp> {
  const providerId = input.providerId?.trim();
  if (!providerId) {
    throw new CampCreateValidationError('providerId is required');
  }
  if (!input.name?.trim()) {
    throw new CampCreateValidationError('name is required');
  }
  if (looksLikeArtifactName(input.name)) {
    throw new CampCreateValidationError('Enter the program name as shown by the provider.');
  }
  if (input.websiteUrl && !isValidHttpUrl(input.websiteUrl.trim())) {
    throw new CampCreateValidationError('Website URL must be a valid http(s) URL');
  }

  const { rows: providerRows } = await db().query<{ id: string; communitySlug: string }>(
    `SELECT id, "communitySlug" FROM "Provider" WHERE id = $1 AND "archivedAt" IS NULL`,
    [providerId],
  );
  const provider = providerRows[0];
  if (!provider) {
    throw new CampCreateValidationError('providerId must reference an existing, non-archived provider');
  }

  const camp = await insertCampWithUniqueSlug(input, provider);
  return camp;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

/**
 * Inserts the Camp row, retrying with a suffixed slug candidate on a unique-
 * slug conflict. A check-then-insert (`SELECT ... WHERE slug = $1` followed
 * by a plain `INSERT`) has a TOCTOU race: two concurrent creates for the
 * same name could both pass the `SELECT` for the same candidate before
 * either inserts, and the losing `INSERT` would then throw a raw Postgres
 * unique-violation instead of a clean result. Using `INSERT ... ON CONFLICT
 * (slug) DO NOTHING RETURNING *` and retrying with the next candidate on a
 * miss closes that window — mirroring the same pattern `onboard-url/route.ts`
 * already uses for its own Provider/Camp inserts.
 */
async function insertCampWithUniqueSlug(
  input: CreateCampInput,
  provider: { id: string; communitySlug: string },
): Promise<Camp> {
  const base = slugify(input.name);
  let slug = base;
  let attempt = 2;
  while (true) {
    const { rows } = await db().query<Camp>(`
      INSERT INTO "Camp"
        (name, slug, "websiteUrl", "communitySlug", "providerId",
         "campType", category, "campTypes", "categories",
         city, neighborhood, address, "dataConfidence", "directoryStatus")
      VALUES ($1,$2,$3,$4,$5,$6,$7,ARRAY[$6]::"CampType"[],ARRAY[$7]::"CampCategory"[],$8,$9,$10,'PLACEHOLDER','DRAFT')
      ON CONFLICT (slug) DO NOTHING
      RETURNING *
    `, [
      input.name.trim(), slug, input.websiteUrl?.trim() ?? '', provider.communitySlug, provider.id,
      input.campType, input.category,
      input.city?.trim() ?? '', input.neighborhood ?? '', input.address ?? '',
    ]);
    if (rows[0]) return rows[0];
    slug = `${base}-${attempt++}`;
  }
}
