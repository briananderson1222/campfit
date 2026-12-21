import type { PoolClient } from 'pg';
import { insertProgramDraft, sessionDraftSources } from '../lib/admin/aftercare-drafts';
import { createProvider } from '../lib/admin/provider-repository';
import { parseDomain } from '../lib/admin/onboarding-validation';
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
