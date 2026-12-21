import type { PoolClient } from 'pg';
import { insertProgramDraft } from '../lib/admin/aftercare-drafts';
import { createProvider, listProviderBranches } from '../lib/admin/provider-repository';
import { parseDomain } from '../lib/admin/onboarding-validation';
import { normalizeName } from '../lib/ingestion/discovery/dedupe';
import { writeProviderChangeLogs } from '../lib/admin/changelog-repository';
import data from '../data/sessions/colorado-invention-2027.json';

// Colorado Camp Invention, 2027: one listing per school (each week a session),
// checked page by page on invent.org. Each Colorado area gets its own local
// Provider branch on invent.org, as Austin and Albuquerque did. Denver keeps
// its existing provider and its existing multi-site listing untouched.
// Like the other 2027 releases: fixed data, no discovery or network.

const actor = 'campfit-ai-review-2027';
export type InventionListing = (typeof data.listings)[number];
export const inventionListings: readonly InventionListing[] = data.listings;
export const inventionExcluded = data.excluded;

/** One CatalogRelease row per listing: a listing is considered once, ever. */
export const inventionMarker = (slug: string) => `colorado-invention-2027:${slug}`;
// Names an area's invent.org provider has gone by. Denver's is "Invent".
// A local provider on invent.org under any other name is left to staff.
const knownNames = new Set(['camp invention', 'invent', 'national inventors hall of fame']);

export type InventionOutcome = { slug: string; outcome: 'published' | 'skipped' | 'done'; reason?: string };

function toDraft(l: InventionListing): Parameters<typeof insertProgramDraft>[3] {
  return { ...l, state: 'CO', category: 'STEM', campType: 'SUMMER_DAY',
    sessions: l.sessions.map(s => ({ ...s, price: { ...s.price, unit: 'PER_SESSION' } })) };
}

type Local = { ok: true; providerId: string | null } | { ok: false; reason: string };

// The area's own provider on invent.org, if one is clearly it. Never another
// area's: its owner, claims and contacts stay with that area.
async function localProvider(db: PoolClient, area: string, name: string, site: string, domain: string): Promise<Local> {
  const branches = (await listProviderBranches(domain, db, { includeArchived: true })).filter((b) => b.communitySlug === area);
  const others = await db.query(`SELECT FROM "Provider" WHERE "communitySlug"=$1 AND domain IS DISTINCT FROM $2
    AND (lower(name)=lower($3) OR "websiteUrl"=$4)`, [area, domain, name, site]);
  if (others.rowCount) return { ok: false, reason: `unclear local provider match in ${area}` };
  const active = branches.filter((b) => !b.archivedAt);
  if (!active.length && branches.length) return { ok: false, reason: `archived local provider in ${area}` };
  if (active.length > 1) return { ok: false, reason: `several local providers in ${area}` };
  const match = active[0];
  if (match) {
    const merged = await db.query(`SELECT FROM "Provider" WHERE id=$1 AND "mergedIntoId" IS NOT NULL FOR SHARE`, [match.id]);
    if (merged.rowCount) return { ok: false, reason: `merged local provider in ${area}` };
    if (!knownNames.has(match.name.trim().toLowerCase())) return { ok: false, reason: `unclear local provider match in ${area}` };
  }
  const leads = await db.query<{ status: string; approvedProviderId: string | null }>(`
    SELECT status, "approvedProviderId" FROM "ProviderCandidate"
    WHERE "communitySlug"=$1 AND (domain=$2 OR lower(name)=lower($3) OR "normalizedName"=$4 OR "websiteUrl"=$5)`,
    [area, domain, name, normalizeName(name), site]);
  const unsettled = leads.rows.find((l) => l.status !== 'APPROVED');
  if (unsettled) return { ok: false, reason: `${unsettled.status.toLowerCase()} lead in ${area}` };
  if (leads.rows.some((l) => !match || l.approvedProviderId !== match.id))
    return { ok: false, reason: 'approved lead points at another provider' };
  return { ok: true, providerId: match?.id ?? null };
}

/**
 * Publishes the Colorado Camp Invention listings. Run after the earlier
 * releases. Safe to rerun: a listing staff deleted, archived or unpublished
 * is never recreated, and a school already listed in its area is skipped.
 */
export async function applyColoradoInventionRelease(db: PoolClient, listings: readonly InventionListing[] = inventionListings) {
  const outcomes: InventionOutcome[] = [];
  await db.query('BEGIN');
  try {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('colorado-invention-2027', 64))`);
    const providers = new Map<string, Local>();
    for (const listing of listings) {
      const { slug, communitySlug: area, provider: name, site } = listing;
      const marked = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1) ON CONFLICT DO NOTHING`, [inventionMarker(slug)]);
      if (!marked.rowCount) { outcomes.push({ slug, outcome: 'done' }); continue; }
      const skip = (reason: string) => void outcomes.push({ slug, outcome: 'skipped', reason });
      const domain = parseDomain(site);
      if (domain !== 'invent.org') throw new Error('Expected an invent.org provider website for ' + slug);
      // Serialize with manual branch creation and candidate onboarding.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
      let local = providers.get(area);
      if (!local) providers.set(area, local = await localProvider(db, area, name, site, domain));
      if (!local.ok) { skip(local.reason); continue; }
      // Any earlier listing of this school, in any state and by any provider,
      // stays as staff left it: the same slug or name, one of its official
      // pages, or a session at the school in the area's existing listing.
      const duplicate = await db.query(`SELECT FROM "Camp" c WHERE c.slug=$1 OR lower(c.name)=lower($2)
        OR (c."communitySlug"=$3 AND (c."websiteUrl"=ANY($4) OR c."sourceUrl"=ANY($4)
          OR EXISTS (SELECT FROM "CampSchedule" s WHERE s."campId"=c.id AND (c."providerId"=$6
            OR c."websiteUrl" ILIKE '%invent.org%' OR c."organizationName" ILIKE '%invent%')
            AND strpos(lower(s.label), lower($5)) > 0)))
        LIMIT 1`, [slug, listing.name, area, listing.pages, listing.venue, local.providerId ?? '']);
      if (duplicate.rowCount) { skip('program already listed'); continue; }
      let providerId = local.providerId;
      if (!providerId) {
        const provider = await createProvider({ name, websiteUrl: site, city: listing.city, communitySlug: area }, db);
        providerId = provider.id;
        providers.set(area, { ok: true, providerId });
        await writeProviderChangeLogs([{ providerId, fieldName: 'Source',
          newValue: { url: site, checkedOn: listing.checkedOn }, oldValue: null, changedBy: actor, changeType: 'UPDATE' }], db);
      }
      const id = await insertProgramDraft(db, providerId, area, toDraft(listing), actor);
      if (!id) throw new Error('Concurrent program creation for ' + slug);
      await db.query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED', "morePages"=$2 WHERE id=$1 AND "directoryStatus"='DRAFT'`, [id, listing.pages.slice(1)]);
      outcomes.push({ slug, outcome: 'published' });
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  const published = outcomes.filter(o => o.outcome === 'published').length;
  const skipped = outcomes.filter(o => o.outcome === 'skipped').length;
  if (published || skipped) console.log('colorado-invention-2027', { published, skipped });
  return outcomes;
}
