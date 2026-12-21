import type { PoolClient } from 'pg';
import { getDiscoverySource, runDiscovery } from '../lib/ingestion/discovery';
import { insertProgramDraft, sessionDraftSources } from '../lib/admin/aftercare-drafts';
import { createProvider } from '../lib/admin/provider-repository';
import { isProviderDomain, parseDomain } from '../lib/admin/onboarding-validation';
import { normalizeName } from '../lib/ingestion/discovery/dedupe';
import { writeProviderChangeLogs } from '../lib/admin/changelog-repository';
import { parseCalendarFile } from '../lib/household-plan';
import { importSchoolCalendar } from '../lib/household-repository';
import denver from '../data/school-calendars/denver-dps-2026-27.json';
import austin from '../data/school-calendars/austin-isd-2026-27.json';
import abq from '../data/school-calendars/albuquerque-aps-2026-27-grades-1-12.json';
import kindergarten from '../data/school-calendars/albuquerque-aps-2026-27-kindergarten.json';

const actor = 'campfit-ai-review-2027';
// Hold back conflicting dates, addresses, fee terms and programs whose
// research explicitly calls for staff confirmation before publication.
const hold = new Set([
  'albuquerque-biopark-spring-break-half-day', 'albuquerque-biopark-spring-break-full-day',
  'albuquerque-learners-chess-central-single-day', 'albuquerque-learners-chess-rio-rancho-single-day',
  'austin-macc-raices-summer-camp', 'austin-carver-museum-summer-camp',
  'austin-shalom-austin-spring-break-camps-k-8', 'austin-shalom-austin-break-camp-3s-pre-k',
  'austin-art-barn-summer-camp', 'austin-ymca-camp-twin-lakes-overnight',
]);

// Like the Colorado release, this only imports the fixed catalog from the
// release. No discovery, approvals, external requests or dev DB involved.
export async function applyCommunityRelease(db: PoolClient) {
  await db.query('BEGIN');
  try {
    const first = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ('communities-2027-dec20') ON CONFLICT DO NOTHING`);
    if (!first.rowCount) return void await db.query('COMMIT');
    for (const raw of [denver, austin, abq, kindergarten]) {
      const file = parseCalendarFile(raw);
      if (typeof file === 'string') throw new Error(file);
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 64))', [`school-calendar:${file.district}:${file.schoolYear}:${file.zone}`]);
      const exists = await db.query('SELECT 1 FROM "SchoolCalendar" WHERE district=$1 AND "schoolYear"=$2 AND zone=$3', [file.district, file.schoolYear, file.zone]);
      if (!exists.rowCount) await importSchoolCalendar(db, raw, { by: actor, publish: true });
    }
    for (const source of sessionDraftSources) {
      if (source.errors.length) throw new Error(source.errors.join('\n'));
      const providers = new Map<string,string>();
      let programs = 0;
      for (const draft of source.drafts) {
        // New installations must run branch listings through the same local
        // decision checks as upgrades. New research requires explicit release.
        if (COMMUNITY_FOLLOW_UP_SLUGS.has(draft.slug) || draft.checkedOn > '2026-12-20') continue;
        const { provider: name, site, communitySlug, city } = draft;
        const domain = parseDomain(site);
        if (!domain) throw new Error('Missing source domain for ' + draft.slug);
        // Respect all staff decisions, including archived listings and
        // pending or rejected leads. Only reuse providers from this batch.
        const duplicate = await db.query(`SELECT FROM "Camp" WHERE slug=$1 OR lower(name)=lower($2)
          OR ("websiteUrl"=$3 AND "communitySlug"=$4 AND "providerId" IS DISTINCT FROM $5)
          LIMIT 1`, [draft.slug, draft.name, draft.url, communitySlug, providers.get(site) ?? '']);
        if (duplicate.rowCount) continue;
        let providerId = providers.get(site);
        if (!providerId) {
          const existing = await db.query(`SELECT FROM "Provider" WHERE domain=$1 OR lower(name)=lower($2)
            UNION ALL SELECT FROM "ProviderCandidate" WHERE domain=$1 OR lower(name)=lower($2) OR "websiteUrl"=$3
            UNION ALL SELECT FROM "Camp" WHERE "websiteUrl"=$3 OR lower("organizationName")=lower($2) LIMIT 1`,
            [domain, name, site]);
          if (existing.rowCount) continue;
          const provider = await createProvider({ name, websiteUrl: site, city, communitySlug }, db);
          providerId = provider.id;
          providers.set(site, provider.id);
          await writeProviderChangeLogs([{ providerId: provider.id, fieldName: 'Source',
            newValue: { url: site, checkedOn: draft.checkedOn }, oldValue: null, changedBy: actor, changeType: 'UPDATE' }], db);
        }
        const id = await insertProgramDraft(db, providerId, communitySlug, draft, actor);
        if (!id) throw new Error('Concurrent program creation for ' + draft.slug);
        if (hold.has(draft.slug)) continue; // Staff can review it in Drafts.
        await db.query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED' WHERE id=$1 AND "directoryStatus"='DRAFT'`, [id]);
        programs++;
      }
      console.log(source.communitySlug, { providers: providers.size, programs });
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

// ── Multi-city follow-up ─────────────────────────────────────────────────────
// The first release skipped any draft whose provider name or domain was
// already known anywhere, which kept national providers with a Denver listing
// (Camp Invention, Steve & Kate's) out of Albuquerque and Austin. This
// follow-up imports only the drafts listed here, giving each area its own
// Provider row. Add the slug of each NEW vetted program in
// data/sessions/<area>-2027.json to this list. Never reissue a program staff
// may have archived, held or deleted.
export const COMMUNITY_FOLLOW_UP_SLUGS: ReadonlySet<string> = new Set([
  'albuquerque-camp-invention-joe-harris-elementary',
  'albuquerque-camp-invention-ernest-stapleton-elementary',
  'albuquerque-camp-invention-saint-therese',
  'austin-steve-and-kates-camp-austin-south',
  'albuquerque-nike-swim-camp-unm',
  'austin-nike-basketball-camp-kathy-manning',
  'austin-nike-basketball-camp-central-texas-fieldhouse',
  'austin-nike-basketball-camp-southwestern-university',
  'austin-nike-soccer-camp-westlake',
  'austin-nike-soccer-camp-austin-peace-academy',
  'austin-nike-volleyball-camp-westlake',
  'austin-nike-volleyball-camp-southwestern-university',
  'austin-longhorns-tennis-camp',
  'austin-longhorns-sports-medicine-camp',
  'austin-longhorns-junior-girls-golf-camp',
  'austin-real-madrid-foundation-soccer-camp',
  'austin-arsenal-soccer-camp',
  'austin-bee-cave-arts-spring-break-camp',
  'austin-bee-cave-arts-new-year-art-camp',
  'austin-camp-invention-bear-creek',
  'austin-camp-invention-chandler-oaks',
  'austin-camp-invention-mott',
  'austin-camp-invention-leander',
  'austin-camp-invention-barton',
  'austin-camp-invention-hutto',
]);

// One CatalogRelease row per slug, so a slug is considered once ever: a rerun,
// or a later deploy with more slugs, never recreates what staff removed.
export const followUpMarker = (slug: string) => `communities-2027-follow-up:${slug}`;

export type FollowUpOutcome = { slug: string; outcome: 'published' | 'draft' | 'skipped' | 'done'; reason?: string };

export async function applyCommunityFollowUp(db: PoolClient, slugs: ReadonlySet<string> = COMMUNITY_FOLLOW_UP_SLUGS) {
  const drafts = new Map(sessionDraftSources.flatMap((source) => {
    if (source.errors.length) throw new Error(source.errors.join('\n'));
    return source.drafts.map((d) => [d.slug, d] as const);
  }));
  const missing = [...slugs].filter((slug) => !drafts.has(slug));
  // Data files with errors offer no drafts, so a listed slug can go missing that way too.
  if (missing.length) throw new Error('Follow-up slugs not in data/sessions: ' + missing.join(', '));
  const outcomes: FollowUpOutcome[] = [];
  await db.query('BEGIN');
  try {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('communities-2027-follow-up', 64))`);
    // The original catalog and its staff decisions take precedence.
    const first = await db.query(`SELECT FROM "CatalogRelease" WHERE name='communities-2027-dec20'`);
    if (!first.rowCount) throw new Error('Apply communities-2027-dec20 before the follow-up');
    for (const slug of slugs) {
      const draft = drafts.get(slug)!;
      const marked = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1) ON CONFLICT DO NOTHING`, [followUpMarker(slug)]);
      if (!marked.rowCount) { outcomes.push({ slug, outcome: 'done' }); continue; }
      const skip = (reason: string) => void outcomes.push({ slug, outcome: 'skipped', reason });
      const { provider: name, site, communitySlug, city } = draft;
      const domain = parseDomain(site);
      if (!isProviderDomain(domain)) throw new Error('Expected provider website for ' + slug);
      // Serialize with manual branch creation and candidate onboarding.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboard:${domain}`]);
      // Only this area's providers and leads count. Another area's provider is
      // never reused, so its owner, claims and contacts stay with that area.
      const local = await db.query<{ id: string; exact: boolean; retired: boolean }>(`
        SELECT id, (domain=$2 AND lower(name)=lower($3)) exact, ("mergedIntoId" IS NOT NULL OR "archivedAt" IS NOT NULL) retired
        FROM "Provider" WHERE "communitySlug"=$1 AND (domain=$2 OR lower(name)=lower($3) OR "websiteUrl"=$4) FOR SHARE`,
        [communitySlug, domain, name, site]);
      const leads = await db.query<{ status: string; approvedProviderId: string | null }>(`
        SELECT status, "approvedProviderId" FROM "ProviderCandidate"
        WHERE "communitySlug"=$1 AND (domain=$2 OR lower(name)=lower($3) OR "normalizedName"=$5 OR "websiteUrl"=$4)`,
        [communitySlug, domain, name, site, normalizeName(name)]);
      const unsettled = leads.rows.find((l) => l.status !== 'APPROVED');
      if (unsettled) { skip(`${unsettled.status.toLowerCase()} lead in ${communitySlug}`); continue; }
      if (local.rows.length > 1 || local.rows.some((p) => p.retired || !p.exact)) {
        // Archived or merged by staff, or a near match: leave it to staff.
        skip(`unclear local provider match in ${communitySlug}`); continue;
      }
      const match = local.rows[0]?.id ?? null;
      if (leads.rows.some((l) => !match || l.approvedProviderId !== match)) { skip('approved lead points at another provider'); continue; }
      let providerId = match ?? undefined;
      // Any earlier listing of this program, in any state (draft, archived,
      // another provider's), stays as staff left it.
      const duplicate = await db.query(`SELECT FROM "Camp" WHERE slug=$1 OR lower(name)=lower($2)
        OR ("communitySlug"=$3 AND ("websiteUrl"=$4 OR "sourceUrl"=$5 OR lower("organizationName")=lower($6))
          AND "providerId" IS DISTINCT FROM $7)
        LIMIT 1`, [slug, draft.name, communitySlug, draft.url, draft.calendar, name, providerId ?? '']);
      if (duplicate.rowCount) { skip('program already listed'); continue; }
      if (!providerId) {
        const provider = await createProvider({ name, websiteUrl: site, city, communitySlug }, db);
        providerId = provider.id;
        await writeProviderChangeLogs([{ providerId, fieldName: 'Source',
          newValue: { url: site, checkedOn: draft.checkedOn }, oldValue: null, changedBy: actor, changeType: 'UPDATE' }], db);
      }
      const id = await insertProgramDraft(db, providerId, communitySlug, draft, actor);
      if (!id) throw new Error('Concurrent program creation for ' + slug);
      if (hold.has(slug)) { outcomes.push({ slug, outcome: 'draft' }); continue; }
      await db.query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED' WHERE id=$1 AND "directoryStatus"='DRAFT'`, [id]);
      outcomes.push({ slug, outcome: 'published' });
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  for (const o of outcomes) if (o.outcome !== 'done') console.log('communities-2027 follow-up', o);
  return outcomes;
}

// These programs need more information. Queue the official pages once for
// staff, preserving prior decisions through the same checks as manual discovery.
export async function queueCommunityLeads(db: PoolClient) {
  const urls = new Set([
    'https://golobos.com/summer-camps/',
    'https://www.solforestschool.com/programs-1',
    'https://www.tai-albuquerque.org/youth-summer-camps',
  ]);
  await db.query('BEGIN');
  try {
    const marker = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ('communities-2027-dec21-leads') ON CONFLICT DO NOTHING`);
    if (marker.rowCount) {
      const source = getDiscoverySource('albuquerque-camp-programs')!;
      const result = await source.discover();
      const candidates = result.candidates.filter(c => c.websiteUrl && urls.has(c.websiteUrl));
      await runDiscovery({
        ...source,
        discover: async () => ({ ...result, candidates }),
      }, { pool: db, expectedCount: urls.size });
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
