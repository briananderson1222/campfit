import type { Pool, PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { Provider, ProviderWithStats } from '@/lib/types';
import { communityScopeSql } from './community-access';
import type { ProviderChangeProposal } from './types';
import { writeProviderChangeLogs } from './changelog-repository';
import { isDeepStrictEqual } from 'node:util';
import { parseDomain, isProviderDomain } from './onboarding-validation';

function db() {
  return getPool();
}

/**
 * Either a bare `Pool` or an already-checked-out `PoolClient` — both expose
 * `.query()`. Lets `findProviderByDomain`/`createProvider` join an existing
 * transaction (e.g. `onboardProviderCandidate`'s candidate-row lock) instead
 * of always issuing their own implicit-transaction statement against the
 * shared pool singleton. Additive: every existing call site (this file's own
 * exports, `POST /api/admin/providers`) keeps working unchanged because the
 * parameter defaults to `getPool()`. Mirrors `lib/admin/claim-store.ts`'s own
 * `Queryable` precedent.
 */
type Queryable = Pool | PoolClient;

export async function getProviderCrawlContext(providerId: string): Promise<{
  provider: { id: string; crawlRootUrl: string | null; websiteUrl: string | null; requiresRender: boolean } | undefined;
  campIds: string[];
}> {
  const [providerRes, campsRes] = await Promise.all([
    db().query<{ id: string; crawlRootUrl: string | null; websiteUrl: string | null; requiresRender: boolean }>(
      `SELECT id, "crawlRootUrl", "websiteUrl", "requiresRender" FROM "Provider" WHERE id = $1 AND "archivedAt" IS NULL`,
      [providerId]
    ),
    db().query<{ id: string }>(
      `SELECT c.id FROM "Camp" c
       JOIN "Provider" p ON p.id = c."providerId" AND p."communitySlug" = c."communitySlug"
       WHERE p.id = $1 AND c."archivedAt" IS NULL AND c."websiteUrl" IS NOT NULL AND c."websiteUrl" != ''`,
      [providerId]
    ),
  ]);

  return {
    provider: providerRes.rows[0],
    campIds: campsRes.rows.map(r => r.id),
  };
}

/**
 * Average overall confidence of a provider's camp proposals, over only the
 * proposals where some field change reported a confidence, and how many that
 * is. A proposal with none stores 0 as a queue-ordering key (see
 * diff-engine's computeOverallConfidence); averaging those in would report a
 * confidence no extractor gave. Subqueries rather than a join, so each
 * proposal is counted once.
 */
const REPORTED_CONFIDENCE_PROPOSALS = `
  FROM "CampChangeProposal" rc
  JOIN "Camp" rcc ON rcc.id = rc."campId"
  WHERE rcc."providerId" = p.id AND rcc."communitySlug" = p."communitySlug"
    AND EXISTS (
      SELECT 1 FROM jsonb_each(rc."proposedChanges") f
      WHERE jsonb_typeof(f.value -> 'confidence') = 'number'
    )`;
const PROVIDER_CONFIDENCE_COLUMNS = `
      (SELECT ROUND(AVG(rc."overallConfidence")::numeric, 2)::float ${REPORTED_CONFIDENCE_PROPOSALS}) AS "avgConfidence",
      (SELECT COUNT(*)::int ${REPORTED_CONFIDENCE_PROPOSALS}) AS "avgConfidenceCount"`;

/** All providers with rollup stats, ordered by name. */
export async function getProviders(
  communitySlug: string | string[] | null = 'denver',
  archived: 'active' | 'archived' | 'all' = 'active',
): Promise<ProviderWithStats[]> {
  const archivedClause = archived === 'archived'
    ? `AND p."archivedAt" IS NOT NULL`
    : archived === 'all'
      ? ''
      : `AND p."archivedAt" IS NULL`;
  const communitySlugs = communitySlug === null ? undefined : Array.isArray(communitySlug) ? communitySlug : [communitySlug];
  const communityScope = communityScopeSql(communitySlugs, `p."communitySlug"`, 1);
  const { rows } = await db().query<ProviderWithStats>(`
    SELECT
      p.*,
      COUNT(DISTINCT c.id)::int                                          AS "campCount",
      COUNT(DISTINCT c.id) FILTER (WHERE c."archivedAt" IS NULL AND NULLIF(c."websiteUrl", '') IS NOT NULL)::int AS "crawlableCampCount",
      COUNT(DISTINCT cp.id) FILTER (WHERE cp.status = 'PENDING' AND c."archivedAt" IS NULL)::int AS "pendingProposals",
      MAX(c."lastCrawledAt") AS "lastCrawledAt",
      ${PROVIDER_CONFIDENCE_COLUMNS}
    FROM "Provider" p
    LEFT JOIN "Camp" c ON c."providerId" = p.id AND c."communitySlug" = p."communitySlug"
    LEFT JOIN "CampChangeProposal" cp ON cp."campId" = c.id
    WHERE 1 = 1
      ${communityScope.clause}
      ${archivedClause}
    GROUP BY p.id
    ORDER BY p.name ASC
  `, communityScope.values);
  return rows;
}

/** Single provider with rollup stats. */
export async function getProvider(id: string): Promise<ProviderWithStats | null> {
  const { rows } = await db().query<ProviderWithStats>(`
    SELECT
      p.*,
      COUNT(DISTINCT c.id)::int                                          AS "campCount",
      COUNT(DISTINCT c.id) FILTER (WHERE c."archivedAt" IS NULL AND NULLIF(c."websiteUrl", '') IS NOT NULL)::int AS "crawlableCampCount",
      COUNT(DISTINCT cp.id) FILTER (WHERE cp.status = 'PENDING' AND c."archivedAt" IS NULL)::int AS "pendingProposals",
      MAX(c."lastCrawledAt") AS "lastCrawledAt",
      ${PROVIDER_CONFIDENCE_COLUMNS}
    FROM "Provider" p
    LEFT JOIN "Camp" c ON c."providerId" = p.id AND c."communitySlug" = p."communitySlug"
    LEFT JOIN "CampChangeProposal" cp ON cp."campId" = c.id
    WHERE p.id = $1
    GROUP BY p.id
  `, [id]);
  return rows[0] ?? null;
}

/** Camps belonging to a provider, with pending proposal count per camp. */
export async function getProviderCamps(
  providerId: string,
  archived: 'active' | 'archived' | 'all' = 'active',
) {
  const archivedClause = archived === 'archived'
    ? `AND c."archivedAt" IS NOT NULL`
    : archived === 'all'
      ? ''
      : `AND c."archivedAt" IS NULL`;
  const { rows } = await db().query(`
    SELECT
      c.id, c.name, c.slug, c.category, c."registrationStatus",
      c."dataConfidence", c."lastVerifiedAt", c."archivedAt",
      COUNT(cp.id) FILTER (WHERE cp.status = 'PENDING')::int AS "pendingCount"
    FROM "Camp" c
    JOIN "Provider" p ON p.id = c."providerId" AND p."communitySlug" = c."communitySlug"
    LEFT JOIN "CampChangeProposal" cp ON cp."campId" = c.id
    WHERE c."providerId" = $1
      ${archivedClause}
    GROUP BY c.id
    ORDER BY c.name ASC
  `, [providerId]);
  return rows;
}

/** Pending proposals across all camps for a provider. */
export async function getProviderPendingProposals(providerId: string) {
  const { rows } = await db().query(`
    SELECT
      cp.id, cp."campId", cp."createdAt", cp."overallConfidence",
      cp."proposedChanges", cp."appliedFields",
      c.name AS "campName"
    FROM "CampChangeProposal" cp
    JOIN "Camp" c ON c.id = cp."campId"
    JOIN "Provider" p ON p.id = c."providerId" AND p."communitySlug" = c."communitySlug"
    WHERE c."providerId" = $1 AND cp.status = 'PENDING' AND c."archivedAt" IS NULL
    ORDER BY cp.priority DESC, cp."createdAt" DESC
  `, [providerId]);
  return rows;
}

export async function getPendingProviderChangeProposals(providerId: string): Promise<Array<{
  id: string;
  createdAt: string;
  overallConfidence: number | null;
  proposedChanges: Record<string, unknown> | null;
}>> {
  const { rows } = await db().query<{
    id: string; createdAt: string; overallConfidence: number | null; proposedChanges: Record<string, unknown> | null;
  }>(
    `SELECT id, "createdAt", "overallConfidence", "proposedChanges"
     FROM "ProviderChangeProposal"
     WHERE "providerId" = $1 AND status = 'PENDING'
     ORDER BY "createdAt" DESC`,
    [providerId],
  );
  return rows;
}

function pendingProviderScope({ providerId, communitySlugs }: { providerId?: string; communitySlugs?: string[] }) {
  const filters = [`pcp.status = 'PENDING'`, `p."archivedAt" IS NULL`];
  const values: unknown[] = [];
  const communityScope = communityScopeSql(communitySlugs, `p."communitySlug"`, values.length + 1);
  if (communityScope.values.length > 0) values.push(...communityScope.values);

  if (providerId) {
    values.push(providerId);
    filters.push(`pcp."providerId" = $${values.length}`);
  }

  const whereClause = `${filters.join(' AND ')}${communityScope.clause}`;
  return { whereClause, values };
}

const providerOrder = 'pcp."createdAt" DESC, pcp.id';

export async function getPendingProviderProposals(opts: {
  limit?: number;
  offset?: number;
  providerId?: string;
  communitySlugs?: string[];
}): Promise<{ proposals: ProviderChangeProposal[]; total: number }> {
  const { limit = 25, offset = 0, providerId, communitySlugs } = opts;
  const { whereClause, values } = pendingProviderScope({ providerId, communitySlugs });
  const rowValues = [...values, limit, offset];
  const [rows, countRow] = await Promise.all([
    db().query<ProviderChangeProposal>(
      `SELECT pcp.*, p.name AS "providerName", p.slug AS "providerSlug", p."communitySlug"
       FROM "ProviderChangeProposal" pcp
       JOIN "Provider" p ON p.id = pcp."providerId"
       WHERE ${whereClause}
       ORDER BY ${providerOrder}
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      rowValues,
    ),
    db().query(
      `SELECT COUNT(*)
       FROM "ProviderChangeProposal" pcp
       JOIN "Provider" p ON p.id = pcp."providerId"
       WHERE ${whereClause}`,
      values,
    ),
  ]);

  return {
    proposals: rows.rows,
    total: parseInt(countRow.rows[0].count, 10),
  };
}

export async function getProviderProposal(id: string): Promise<ProviderChangeProposal | null> {
  const { rows } = await db().query<ProviderChangeProposal>(
    `SELECT pcp.*, p.name AS "providerName", p.slug AS "providerSlug", p."communitySlug",
            row_to_json(p.*) AS "providerData"
     FROM "ProviderChangeProposal" pcp
     JOIN "Provider" p ON p.id = pcp."providerId"
     WHERE pcp.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

type ProviderProposalForApproval = {
  id: string;
  status: string;
  providerId: string;
  proposedChanges: Record<string, unknown> | null;
  communitySlug: string;
};

export async function getProviderProposalForApproval(id: string): Promise<ProviderProposalForApproval | null> {
  const { rows } = await db().query<ProviderProposalForApproval>(
    `SELECT pcp.*, p."communitySlug"
     FROM "ProviderChangeProposal" pcp
     JOIN "Provider" p ON p.id = pcp."providerId"
     WHERE pcp.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getProviderProposalForRejection(
  id: string,
): Promise<{ id: string; status: string; communitySlug: string } | null> {
  const { rows } = await db().query<{ id: string; status: string; communitySlug: string }>(
    `SELECT pcp.id, pcp.status, p."communitySlug"
     FROM "ProviderChangeProposal" pcp
     JOIN "Provider" p ON p.id = pcp."providerId"
     WHERE pcp.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export const providerReviewFields = new Set([
  'name', 'websiteUrl', 'logoUrl', 'address', 'city', 'neighborhood',
  'contactEmail', 'contactPhone', 'notes', 'crawlRootUrl', 'applicationUrl', 'socialLinks',
]);

export async function approveProviderProposal(
  id: string,
  proposal: ProviderProposalForApproval,
  entries: [string, unknown][],
  reviewer: string,
  notes: string | null,
): Promise<boolean> {
  if (!entries.length || entries.some(([field]) => !providerReviewFields.has(field))) {
    throw new Error('Select a supported provider field.');
  }
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const { rows: [provider] } = await client.query(
      `SELECT * FROM "Provider" WHERE id = $1 AND "communitySlug" = $2 FOR UPDATE`,
      [proposal.providerId, proposal.communitySlug],
    );
    // Proposal decisions must respect the same branch boundary as direct edits.
    const website = entries.find(([field]) => field === 'websiteUrl');
    const domain = website ? parseDomain(website[1] as string | null) : null;
    if (domain && domain !== provider?.domain) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
      if (await findProviderByDomain(domain, client)) {
        await client.query('ROLLBACK');
        return false;
      }
    }
    const stale = entries.some(([field]) => {
      const diff = proposal.proposedChanges?.[field];
      return diff && typeof diff === 'object' && 'old' in diff && !isDeepStrictEqual(provider?.[field], diff.old);
    });
    if (!provider || stale) {
      await client.query('ROLLBACK');
      return false;
    }
    const { rowCount } = await client.query(
      `UPDATE "ProviderChangeProposal"
       SET status = 'APPROVED', "reviewedAt" = now(), "reviewedBy" = $2, "reviewerNotes" = $3
       WHERE id = $1 AND status = 'PENDING' AND "providerId" = $4 AND "proposedChanges" = $5::jsonb`,
      [id, reviewer, notes, proposal.providerId, JSON.stringify(proposal.proposedChanges)],
    );
    if (!rowCount) {
      await client.query('ROLLBACK');
      return false;
    }
    const updates = [...entries];
    if (website) updates.push(['domain', domain]);
    const assignments = updates.map(([key], index) => `"${key}" = $${index + 2}`).join(', ');
    await client.query(
      `UPDATE "Provider" SET ${assignments}, "updatedAt" = now() WHERE id = $1`,
      [proposal.providerId, ...updates.map(([field, value]) => field === 'socialLinks' && value != null ? JSON.stringify(value) : value)],
    );
    await writeProviderChangeLogs(entries.map(([field, value]) => ({
      providerId: proposal.providerId, changedBy: reviewer, fieldName: field,
      oldValue: provider[field], newValue: value, changeType: provider[field] == null ? 'FIELD_POPULATED' : 'UPDATE',
    })), client);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function markProviderProposalRejected(
  id: string,
  reviewedBy: string,
  reviewerNotes: string | null,
): Promise<number | null> {
  const { rowCount } = await db().query(
    `UPDATE "ProviderChangeProposal"
     SET status = 'REJECTED', "reviewedAt" = now(), "reviewedBy" = $2, "reviewerNotes" = $3
     WHERE id = $1 AND status = 'PENDING'`,
    [id, reviewedBy, reviewerNotes],
  );
  return rowCount;
}

export async function getPendingProviderProposalQueue(opts: {
  currentId: string;
  providerId?: string;
  communitySlugs?: string[];
}) {
  const { whereClause, values } = pendingProviderScope(opts);
  const result = await db().query<{ previousId: string | null; nextId: string | null; position: number; total: number }>(`
    SELECT "previousId", "nextId", position, total FROM (
      SELECT pcp.id, lag(pcp.id) OVER queue AS "previousId", lead(pcp.id) OVER queue AS "nextId",
        (row_number() OVER queue)::int AS position, (count(*) OVER ())::int AS total
      FROM "ProviderChangeProposal" pcp JOIN "Provider" p ON p.id = pcp."providerId"
      WHERE ${whereClause}
      WINDOW queue AS (ORDER BY ${providerOrder})
    ) neighbors WHERE id = $${values.length + 1}`, [...values, opts.currentId]);
  return result.rows[0] ?? { previousId: null, nextId: null, position: 0, total: 0 };
}

export async function getPendingProviderProposalCount(communitySlugs?: string[]): Promise<number> {
  const { whereClause, values } = pendingProviderScope({ communitySlugs });
  const result = await db().query<{ total: number }>(`
    SELECT count(*)::int AS total FROM "ProviderChangeProposal" pcp
    JOIN "Provider" p ON p.id = pcp."providerId" WHERE ${whereClause}`, values);
  return result.rows[0].total;
}

type CreateProviderInput = {
  name: string;
  websiteUrl?: string | null;
  address?: string | null;
  city?: string | null;
  neighborhood?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string | null;
  crawlRootUrl?: string | null;
  communitySlug?: string;
  /** campfit#53 — see lib/types.ts's Provider.requiresRender doc. */
  requiresRender?: boolean;
};

/**
 * Finds a non-archived Provider whose normalized domain matches `domain`
 * (see `parseDomain`) — used by `POST /api/admin/providers` to block
 * duplicate-domain manual creates (campfit#90 R2/AC2). Deliberately global:
 * a domain match blocks creation whichever community the existing provider
 * lives in. `communitySlug` is returned so a caller can decide whether the
 * requester may see *which* provider matched without changing whether the
 * match blocks the create.
 *
 * A multi-city provider has one Provider row per community (a "branch"), all
 * on the same domain. Pass `opts.communitySlug` to prefer that community's
 * own branch: the local branch when there is one, otherwise the oldest
 * branch anywhere, so the global block still holds. A caller that links
 * records must still check the returned `communitySlug` before using the id.
 */
export async function findProviderByDomain(
  domain: string,
  executor: Queryable = getPool(),
  opts: { communitySlug?: string | null } = {},
): Promise<{ id: string; name: string; slug: string; communitySlug: string } | null> {
  const { rows } = await executor.query<{ id: string; name: string; slug: string; communitySlug: string }>(
    `SELECT id, name, slug, "communitySlug" FROM "Provider"
     WHERE domain = $1 AND "archivedAt" IS NULL
     ORDER BY ("communitySlug" = $2) DESC NULLS LAST, "createdAt" ASC, id ASC
     LIMIT 1`,
    [domain, opts.communitySlug ?? null],
  );
  return rows[0] ?? null;
}

/** One community's Provider row on a shared domain. */
export interface ProviderBranch {
  id: string;
  name: string;
  slug: string;
  communitySlug: string;
  archivedAt: string | Date | null;
}

/**
 * Every Provider row on a normalized domain, active branches first, oldest
 * first. Archived rows are included only when asked: they are past
 * decisions a new branch must not quietly undo.
 */
export async function listProviderBranches(
  domain: string,
  executor: Queryable = getPool(),
  opts: { includeArchived?: boolean } = {},
): Promise<ProviderBranch[]> {
  const { rows } = await executor.query<ProviderBranch>(
    `SELECT id, name, slug, "communitySlug", "archivedAt" FROM "Provider"
     WHERE domain = $1 ${opts.includeArchived ? '' : 'AND "archivedAt" IS NULL'}
     ORDER BY ("archivedAt" IS NULL) DESC, "createdAt" ASC, id ASC`,
    [domain],
  );
  return rows;
}

/**
 * The other community branches of a provider that a viewer may see. A
 * branch in a community outside `visibleCommunities` is left out entirely —
 * not even counted — so a moderator never learns another area's provider
 * identities. `null` means every community (an admin).
 */
export async function getVisibleProviderBranches(
  provider: { id: string; domain: string | null },
  visibleCommunities: readonly string[] | null,
  executor: Queryable = getPool(),
): Promise<ProviderBranch[]> {
  if (!isProviderDomain(provider.domain)) return [];
  const branches = await listProviderBranches(provider.domain, executor);
  return visibleProviderBranches(branches, provider.id, visibleCommunities);
}

/** Pure filter behind `getVisibleProviderBranches`. */
export function visibleProviderBranches(
  branches: ProviderBranch[],
  providerId: string,
  visibleCommunities: readonly string[] | null,
): ProviderBranch[] {
  return branches.filter(branch =>
    branch.id !== providerId
    && !branch.archivedAt
    && (visibleCommunities === null || visibleCommunities.includes(branch.communitySlug)));
}

export type ProviderBranchRefusal =
  /** The provider to branch from is gone, archived, or on another domain. */
  | { ok: false; reason: 'source-missing' }
  /** This community already has an active provider on the domain. */
  | { ok: false; reason: 'local-exists'; provider: ProviderBranch }
  /** Staff archived this community's provider on the domain. Restore it instead. */
  | { ok: false; reason: 'archived-local'; provider: ProviderBranch }
  /** The website has no domain to share. */
  | { ok: false; reason: 'no-domain' };

/**
 * Whether a new branch of `sourceProviderId` may be added in `communitySlug`.
 * Only one active provider per domain per community, and a community whose
 * branch was archived keeps that decision until someone restores it.
 */
export function decideProviderBranch(input: {
  branches: ProviderBranch[];
  communitySlug: string;
  sourceProviderId: string;
}): { ok: true; source: ProviderBranch } | ProviderBranchRefusal {
  const active = input.branches.filter(branch => !branch.archivedAt);
  const local = active.find(branch => branch.communitySlug === input.communitySlug);
  if (local) return { ok: false, reason: 'local-exists', provider: local };
  const archived = input.branches.find(branch => branch.archivedAt && branch.communitySlug === input.communitySlug);
  if (archived) return { ok: false, reason: 'archived-local', provider: archived };
  const source = active.find(branch => branch.id === input.sourceProviderId);
  if (!source) return { ok: false, reason: 'source-missing' };
  return { ok: true, source };
}

/**
 * Adds a community branch of a provider that already exists elsewhere on the
 * same domain: a new, separate Provider row in `input.communitySlug`. Nothing
 * is copied from or linked to the source row, so no camp, proposal or
 * decision crosses communities. Serialized per domain with the same advisory
 * lock every onboarding path takes, and re-checked under it.
 */
export async function createProviderBranch(
  input: CreateProviderInput & { communitySlug: string },
  sourceProviderId: string,
  pool: Pool = getPool(),
): Promise<{ ok: true; provider: Provider; source: ProviderBranch } | ProviderBranchRefusal> {
  const domain = parseDomain(input.websiteUrl);
  if (!isProviderDomain(domain)) return { ok: false, reason: 'no-domain' };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
    const branches = await listProviderBranches(domain, client, { includeArchived: true });
    const decision = decideProviderBranch({ branches, communitySlug: input.communitySlug, sourceProviderId });
    if (!decision.ok) {
      await client.query('ROLLBACK');
      return decision;
    }
    const provider = await createProvider(input, client);
    await client.query('COMMIT');
    return { ok: true, provider, source: decision.source };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * `executor` defaults to the shared pool singleton (zero behavior change for
 * existing callers, e.g. `POST /api/admin/providers`) but may be an
 * already-checked-out `PoolClient` so the insert joins a caller's own
 * transaction (see `onboardProviderCandidate`, campfit#93 H2).
 */
export async function createProvider(input: CreateProviderInput, executor: Queryable = getPool()): Promise<Provider> {
  const slug = await makeUniqueSlug(input.name, executor);
  const domain = parseDomain(input.websiteUrl);

  const { rows } = await executor.query<Provider>(`
    INSERT INTO "Provider"
      (name, slug, "websiteUrl", domain, address, city, neighborhood,
       "contactEmail", "contactPhone", notes, "crawlRootUrl", "communitySlug")
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    RETURNING *
  `, [
    input.name, slug, input.websiteUrl ?? null, domain,
    input.address ?? null, input.city ?? null, input.neighborhood ?? null,
    input.contactEmail ?? null, input.contactPhone ?? null,
    input.notes ?? null, input.crawlRootUrl ?? null,
    input.communitySlug ?? 'denver',
  ]);
  return rows[0];
}

type UpdateProviderInput = Partial<Omit<CreateProviderInput, 'communitySlug'>>;

export async function updateProvider(id: string, input: UpdateProviderInput): Promise<Provider | null> {
  const allowed = ['name', 'websiteUrl', 'logoUrl', 'address', 'city', 'neighborhood',
                   'contactEmail', 'contactPhone', 'notes', 'crawlRootUrl', 'applicationUrl', 'socialLinks',
                   'requiresRender'] as const;
  const updates = Object.entries(input).filter(([k]) => (allowed as readonly string[]).includes(k));
  if (updates.length === 0) return null;

  // Recompute domain if websiteUrl is being updated
  const domainUpdate = 'websiteUrl' in input
    ? [['domain', parseDomain(input.websiteUrl)]]
    : [];

  const allUpdates = [...updates, ...domainUpdate];
  const setClauses = allUpdates.map(([k], i) => `"${k}" = $${i + 2}`).join(', ');
  const values = [id, ...allUpdates.map(([, v]) => v ?? null)];

  const { rows } = await db().query<Provider>(
    `UPDATE "Provider" SET ${setClauses}, "updatedAt" = now() WHERE id = $1 RETURNING *`,
    values
  );
  return rows[0] ?? null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function makeUniqueSlug(name: string, executor: Queryable = getPool()): Promise<string> {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  let slug = base;
  let attempt = 2;
  while (true) {
    const { rows } = await executor.query('SELECT 1 FROM "Provider" WHERE slug = $1', [slug]);
    if (rows.length === 0) return slug;
    slug = `${base}-${attempt++}`;
  }
}
