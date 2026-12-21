import type { PoolClient } from 'pg';
import { updateLockedCampFields } from '../lib/admin/camp-repository';
import { writeProviderChangeLogs } from '../lib/admin/changelog-repository';
import { parseDomain } from '../lib/admin/onboarding-validation';
import { createProvider } from '../lib/admin/provider-repository';
import { lockCampForClaimWrites } from '../lib/admin/unreviewed-change';
import { PUBLIC_CAMP_SQL } from '../lib/public-camp';

const actor = 'campfit-provider-repairs-2027';
const release = 'provider-repairs-2027-dec21';
const dps = 'https://dps.arux.app/child-care/3/discovery-link-fee-based-school-year-summer';

type Outcome = { outcome: 'linked' | 'created' | 'skipped'; reason?: string };
type Provider = { name: string; websiteUrl: string; address: string; city: string; contactPhone?: string };
type Repair = {
  slug: string;
  website: string;
  // Each guard must match the record checked on Dec 21, 2026.
  guard: string;
  // The wrongly shared "Docs" provider, or none.
  from: 'docs' | 'none';
  provider: Provider | { sibling: string; siblingUrl: string };
  fills?: Array<[field: 'state' | 'zip' | 'contactPhone', value: string]>;
};

// Checked Dec 21, 2026 against the official DPS enrollment page, the Cherry
// Creek Dance homepage and the captured Athletic Adventures program page.
const repairs: Repair[] = [
  {
    slug: 'discovery-link',
    website: dps,
    guard: `c.name='Discovery Link' AND c."organizationName"='Denver Public Schools' AND c.city='Denver'`,
    from: 'docs',
    provider: { sibling: 'discovery-link-fee-based-school-year-summer-upark', siblingUrl: dps + '/site/456/upark' },
  },
  {
    slug: 'cherry-creek-dance',
    website: 'https://cherrycreekdance.com/',
    guard: `c.name='Cherry Creek Dance' AND NULLIF(c."organizationName",'') IS NULL AND c.city='Denver' AND c.address ~* '^2625 E(ast|\\.)? 3rd Av'
      AND COALESCE(NULLIF(c.state,''),'CO')='CO' AND COALESCE(NULLIF(c.zip,''),'80206')='80206'`,
    from: 'docs',
    provider: {
      name: 'Cherry Creek Dance', websiteUrl: 'https://cherrycreekdance.com/',
      address: '2625 E 3rd Avenue', city: 'Denver', contactPhone: '303-399-8087',
    },
    fills: [['state', 'CO'], ['zip', '80206'], ['contactPhone', '303-399-8087']],
  },
  {
    slug: 'untitled-item-0',
    website: 'https://athletic-adventures.com/summer-camp',
    guard: `c.name='Athletic Adventures' AND c."organizationName"='Athletic Adventures'
      AND c.city='Frederick' AND c.address ~* '^3773 Monarch St'
      AND COALESCE(NULLIF(c.state,''),'CO')='CO' AND COALESCE(NULLIF(c.zip,''),'80516')='80516'`,
    from: 'none',
    provider: { name: 'Athletic Adventures', websiteUrl: 'https://athletic-adventures.com/', address: '3773 Monarch St', city: 'Frederick' },
  },
];

const activeProvider = `p."archivedAt" IS NULL AND p."mergedIntoId" IS NULL AND p."communitySlug"='denver'`;

/** The one active Denver provider with this name or domain, or why there is none to use. */
async function resolveProvider(db: PoolClient, spec: Provider, docsId: string | null) {
  const domain = parseDomain(spec.websiteUrl)!;
  // Serialize with every onboarding path for this domain, then re-read.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
  const { rows } = await db.query<{ id: string; name: string; domain: string | null; websiteUrl: string | null; archivedAt: Date | null; mergedIntoId: string | null }>(
    `SELECT id, name, domain, "websiteUrl", "archivedAt", "mergedIntoId" FROM "Provider" p
    WHERE p."communitySlug"='denver' AND (lower(p.name)=lower($1) OR p.domain=$2) FOR UPDATE`,
    [spec.name, domain],
  );
  // A staff archive or merge on this name or domain is a decision to keep.
  if (rows.some((r) => r.archivedAt || r.mergedIntoId)) return { reason: 'inactive-provider' };
  const named = rows.filter((r) => r.name.toLowerCase() === spec.name.toLowerCase());
  if (named.length > 1) return { reason: 'ambiguous-provider' };
  const other = rows.find((r) => r.name.toLowerCase() !== spec.name.toLowerCase());
  // Another provider holds the domain, possibly the wrongly shared one. Leave
  // both for staff rather than add a second Denver provider on one domain.
  if (other) return { reason: other.id === docsId ? 'domain-held-by-docs' : 'domain-conflict' };
  const prior = await db.query(
    `SELECT FROM "ProviderCandidate" WHERE "communitySlug"='denver' AND (domain=$1 OR lower(name)=lower($2))
      AND NOT (status='APPROVED' AND "approvedProviderId" IS NOT DISTINCT FROM $3::text AND $3 IS NOT NULL)`,
    [domain, spec.name, named[0]?.id ?? null],
  );
  if (prior.rowCount) return { reason: 'prior-lead' };
  if (named[0]) {
    const match = named[0];
    if ((match.domain ?? parseDomain(match.websiteUrl)) !== domain ||
        (match.websiteUrl && parseDomain(match.websiteUrl) !== domain)) return { reason: 'domain-conflict' };
    return { id: named[0].id, created: false };
  }
  const provider = await createProvider({ ...spec, communitySlug: 'denver' }, db);
  await writeProviderChangeLogs([{
    providerId: provider.id, changedBy: actor, fieldName: 'provider', changeType: 'FIELD_POPULATED',
    oldValue: null, newValue: { ...spec, checkedOn: '2026-12-21' },
  }], db);
  return { id: provider.id, created: true };
}

async function repair(db: PoolClient, r: Repair): Promise<Outcome> {
  const { rows: [target] } = await db.query('SELECT id FROM "Camp" WHERE slug=$1', [r.slug]);
  if (!target) return { outcome: 'skipped', reason: 'missing' };
  await lockCampForClaimWrites(db, target.id);
  const { rows: [camp] } = await db.query(
    `SELECT c.id, c."providerId", c.state, c.zip, c."contactPhone",
      (SELECT p.id FROM "Provider" p WHERE p.id=c."providerId" AND p.name='Docs' AND ${activeProvider}) AS docs
    FROM "Camp" c WHERE c.id=$1 AND c.slug=$2 AND c."communitySlug"='denver' AND c."websiteUrl"=$3
      AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL} AND ${r.guard}
    FOR UPDATE OF c`,
    [target.id, r.slug, r.website],
  );
  if (!camp) return { outcome: 'skipped', reason: 'changed' };
  if (r.from === 'docs' ? !camp.docs : camp.providerId) return { outcome: 'skipped', reason: 'provider-changed' };
  const pending = await db.query(`SELECT FROM "CampChangeProposal" WHERE "campId"=$1 AND status='PENDING'`, [camp.id]);
  if (pending.rowCount) return { outcome: 'skipped', reason: 'pending-proposal' };

  // A provider reassignment would invalidate existing access. Keep it for manual review.
  const access = await db.query('SELECT FROM "ListingAccess" WHERE camp=$1 AND closed IS NULL', [camp.id]);
  if (access.rowCount) return { outcome: 'skipped', reason: 'listing-access' };
  let resolved: { id?: string; created?: boolean; reason?: string };
  if ('sibling' in r.provider) {
    const { rows } = await db.query(
      `SELECT p.id FROM "Camp" c JOIN "Provider" p ON p.id=c."providerId"
      WHERE c.slug=$1 AND c."websiteUrl"=$2 AND c."communitySlug"='denver' AND c."mergedIntoId" IS NULL
        AND ${PUBLIC_CAMP_SQL} AND p.name='Denver Public Schools' AND ${activeProvider}
      FOR SHARE OF p, c`,
      [r.provider.sibling, r.provider.siblingUrl],
    );
    resolved = rows[0] ? { id: rows[0].id } : { reason: 'no-sibling-provider' };
  } else resolved = await resolveProvider(db, r.provider, camp.docs);
  if (!resolved.id) return { outcome: 'skipped', reason: resolved.reason };

  const edits: Array<[string, unknown]> = [['providerId', resolved.id]];
  for (const [field, value] of r.fills ?? []) if (!camp[field]?.trim()) edits.push([field, value]);
  // The admin writer logs each change, clears approved fingerprints,
  // withdraws edited claims and refreshes the trust cache.
  await updateLockedCampFields(db, camp.id, edits, actor);
  return { outcome: resolved.created ? 'created' : 'linked' };
}

/** Moves three Denver camps to their own providers once. Returns counts only. */
export async function applyProviderRepairs(db: PoolClient): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  await db.query('BEGIN');
  try {
    const marker = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1) ON CONFLICT DO NOTHING`, [release]);
    if (!marker.rowCount) {
      await db.query('COMMIT');
      return { 'already-applied': 1 };
    }
    for (const r of repairs) {
      const { outcome, reason } = await repair(db, r);
      const key = reason ? `${outcome}:${reason}` : outcome;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    await db.query('COMMIT');
    return counts;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
