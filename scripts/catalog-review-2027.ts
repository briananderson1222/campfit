import type { PoolClient } from 'pg';
import { sessionDraftSources } from '../lib/admin/aftercare-drafts';
import { clearApprovedPageFingerprints, updateLockedCampFields } from '../lib/admin/camp-repository';
import { writeChangeLogs } from '../lib/admin/changelog-repository';
import { lockCampForClaimWrites, withdrawEditedFields } from '../lib/admin/unreviewed-change';
import { PUBLIC_CAMP_SQL } from '../lib/public-camp';

const actor = 'campfit-ai-review-2027';
const kitchen = 'https://createkitchenbar.co';
const oldDanceBooking = 'https://clients.mindbodyonline.com/classic/ws?studioid=86487&stype=-8&sTG=62&sVT=2276&sView=day&sLoc=0&date=08/10/26';
const sous = 'sous-chef-program-9c93846b';
const application = 'https://docs.google.com/forms/d/e/1FAIpQLSeBeI_5BScmv-TSqMmp40e7WeG7ysw3h-fg0sgygR9W-P86eQ/viewform?usp=header';

// Each original URL returned 404 twice. The new pages are the provider's
// schedule, current product listings, or (for Dance) its studio calendar.
const repairs = [
  ['1-week-overnight-camp-co-camp-windy-peak-6th-8th-grade',
    'https://avid4.com/summer-camp/colorado-windy-peak-6th-8th-one-week', 'https://avid4.com/windy-peak-camps'],
  ['junior-chef-summer-camps-2025-eadc2e65', kitchen + '/pages/junior-chef-summer-camps-2027', kitchen + '/search?q=junior+chef&type=product'],
  [sous, kitchen + '/pages/sous-chef-summer-camps-2027', kitchen + '/search?q=sous+chef&type=product'],
  ['cherry-creek-dance', 'https://cherrycreekdance.com/studio/summercampsintensives/', 'https://cherrycreekdance.com/'],
] as const;

const chess = 'Confirm ages, fees and drop-off with Learners Chess. The calendar lists 8:30 AM–4:30 PM and a separate 8 AM start. Registration could not be checked.';
const bioPark = 'Wait for the final 2027 BioPark schedule and confirm grade groups, venues, fees and refund terms. The page still shows 2026 examples.';
const shalom = 'The spring table confirms dates only. Check spring hours, fees and eligibility before publishing. Winter terms may differ.';
const draftChecks: Record<string, string> = {
  'albuquerque-learners-chess-central-single-day': chess,
  'albuquerque-learners-chess-rio-rancho-single-day': chess,
  'albuquerque-biopark-spring-break-half-day': bioPark,
  'albuquerque-biopark-spring-break-full-day': bioPark,
  'austin-shalom-austin-spring-break-camps-k-8': shalom,
  'austin-shalom-austin-break-camp-3s-pre-k': shalom,
  'austin-art-barn-summer-camp': 'Check Sawyer on January 12. The contact page uses Volente for 14284 FM 2769. Confirm the mailing city and current tuition before publishing.',
  'austin-carver-museum-summer-camp': 'Check the city registration calendar for the June 14–18 break, July 5 start and August 13 end.',
  'austin-macc-raices-summer-camp': 'Check the venue and holiday closures with the city. The page puts the June 18 closure under the July session.',
  'austin-ymca-camp-twin-lakes-overnight': 'Confirm ages and week 5. The YMCA lists June 27–July 2 in its schedule but omits that week in the FAQ.',
};

async function flag(db: PoolClient, campId: string, comment: string) {
  await db.query(`INSERT INTO "ReviewFlag" ("entityType","entityId",comment,"createdBy")
    SELECT 'CAMP',$1,$2,$3 WHERE NOT EXISTS (SELECT FROM "ReviewFlag"
      WHERE "entityType"='CAMP' AND "entityId"=$1 AND comment=$2)`, [campId, comment, actor]);
}

// The 2027 application lists eleven choices. The first four are already
// present. Each of the other seven matches a $250 product on the store.
async function addSousWeeks(db: PoolClient, campId: string) {
  const { rows } = await db.query(`SELECT "startDate"::text AS day, "archivedAt" FROM "CampSchedule"
    WHERE "campId"=$1 AND "startDate" BETWEEN '2027-01-01' AND '2027-12-31' ORDER BY "startDate" FOR UPDATE`, [campId]);
  if (rows.some(r => r.archivedAt) || rows.map(r => r.day).join() !== '2027-06-07,2027-06-14,2027-06-21,2027-06-28') return;
  const weeks = [
    ['07-05', '07-09', 'Tropical', false], ['07-12', '07-16', 'Temperate', false],
    ['07-19', '07-23', 'Tropical', true], ['07-26', '07-30', 'Temperate', true],
    ['08-02', '08-06', 'Tropical', false], ['08-09', '08-13', 'Temperate', false],
    ['08-16', '08-20', 'Tropical', true],
  ] as const;
  const added = [];
  for (const [from, to, theme, morning] of weeks) {
    const { rows: [session] } = await db.query(`INSERT INTO "CampSchedule"
      ("campId",label,"startDate","endDate","startTime","endTime") VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id,label,"startDate"::text,"endDate"::text,"startTime","endTime"`,
      [campId, theme + ' Cuisine', '2027-' + from, '2027-' + to, morning ? '8:00 AM' : '1:00 PM', morning ? '11:00 AM' : '4:00 PM']);
    added.push(session);
  }
  await clearApprovedPageFingerprints(db, campId, ['schedules']);
  await withdrawEditedFields(db, campId, ['schedules'], { actor, method: 'catalog-review', notes: 'Additional application weeks, unverified.' });
  await writeChangeLogs([{ campId, proposalId: null, changedBy: actor, fieldName: 'schedules', changeType: 'UPDATE',
    oldValue: null, newValue: { added, source: application, checkedOn: '2026-12-21' } }], db);
}

export async function applyCatalogReview(db: PoolClient) {
  await db.query('BEGIN');
  try {
    const marker = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ('catalog-review-2027-dec21') ON CONFLICT DO NOTHING`);
    if (!marker.rowCount) return void await db.query('COMMIT');
    for (const [slug, old, replacement] of repairs) {
      const { rows: [target] } = await db.query('SELECT id FROM "Camp" WHERE slug=$1', [slug]);
      if (!target) continue;
      const id = target.id;
      await lockCampForClaimWrites(db, id);
      const { rows: [camp] } = await db.query(`SELECT c."sourceUrl", c."applicationUrl", c."registrationSeason"
        FROM "Camp" c WHERE c.id=$1 AND c.slug=$2 AND c."communitySlug"='denver' AND c."websiteUrl"=$3
        AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}
        AND NOT EXISTS (SELECT FROM "CampChangeProposal" WHERE "campId"=c.id AND status='PENDING')
        FOR UPDATE OF c`, [id, slug, old]);
      if (!camp) continue;
      const edits: Array<[string, unknown]> = [['websiteUrl', replacement]];
      if (slug === 'cherry-creek-dance') {
        if (camp.applicationUrl === oldDanceBooking) edits.push(['applicationUrl', null]);
        await flag(db, id, 'Check the provider assignment (Docs) and replace the studio calendar when Cherry Creek Dance posts its 2027 summer page. The old booking link was for August 2026.');
      }
      if (camp.sourceUrl === old) {
        await db.query('UPDATE "Camp" SET "sourceUrl"=$2 WHERE id=$1', [id, replacement]);
        await writeChangeLogs([{ campId: id, proposalId: null, changedBy: actor, fieldName: 'sourceUrl',
          changeType: 'UPDATE', oldValue: old, newValue: replacement }], db);
      }
      if (slug === sous && camp.applicationUrl === application && camp.registrationSeason === 2027) await addSousWeeks(db, id);
      // The admin writer clears fingerprints, withdraws edited claims and
      // refreshes the trust cache after all the changes, including new sessions.
      await updateLockedCampFields(db, id, edits, actor);
      console.log('Repaired website', slug);
    }
    for (const draft of sessionDraftSources.flatMap(s => s.drafts)) {
      const comment = draftChecks[draft.slug];
      if (!comment) continue;
      const { rows: [camp] } = await db.query(`SELECT c.id FROM "Camp" c
        WHERE c.slug=$1 AND c."communitySlug"=$2 AND c."websiteUrl"=$3 AND c."directoryStatus"='DRAFT'
        AND c."archivedAt" IS NULL AND c."mergedIntoId" IS NULL AND c."dataConfidence"='PLACEHOLDER'
        AND EXISTS (SELECT FROM "CampChangeLog" WHERE "campId"=c.id AND "changedBy"=$4 AND "changeType"='NEW_CAMP')
        FOR UPDATE`, [draft.slug, draft.communitySlug, draft.url, actor]);
      if (camp) await flag(db, camp.id, comment);
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
