import { getPool } from '@/lib/db';
import type { AdminAccess } from './access';
import { writeChangeLogs } from './changelog-repository';
import { parseDomain } from './onboarding-validation';
import { leadReview } from './provider-lead-review';

// Dated source review. The two Silicon STEM grids have the same column headings,
// but Platte River offers programs in only the three populated columns.
const snowWeeks = [
  ['05-24', '05-28'],
  ['06-01', '06-04'],
  ['06-07', '06-11'],
  ['06-14', '06-18'],
  ['06-21', '06-25'],
  ['06-28', '07-02'],
  ['07-05', '07-09'],
  ['07-12', '07-16'],
  ['07-19', '07-23'],
  ['07-26', '07-30'],
  ['08-02', '08-06'],
  ['08-09', '08-13'],
  ['08-16', '08-20'],
];
const stemWeeks = [...snowWeeks.slice(2, 6), ['07-06', '07-09'], ...snowWeeks.slice(7, 11)];
const stem = 'https://siliconstemacademy.com/summer-camps/';
const snow = 'https://snobahn.com/summer-camps-2027/';
export const careDrafts = [
  ...['Centennial', 'Thornton'].map((city) => ({
    provider: 'SNÖBAHN',
    site: snow,
    url: snow,
    calendar: snow,
    city,
    address: '',
    category: 'SPORTS',
    name: `SNÖBAHN Action Sports Summer Camp – ${city}`,
    slug: `snobahn-action-sports-${city.toLowerCase()}`,
    note: 'Ages 5–13. Snowboarding starts at age 8. Optional aftercare is $20 daily or $80 weekly. Check the location address, tuition and availability before publishing.',
    sessions: snowWeeks.map(([a, b], i) => ({
      label: `Action sports week ${i + 1}`,
      startDate: `2027-${a}`,
      endDate: `2027-${b}`,
      startTime: '9:00 AM',
      endTime: '4:00 PM',
      earlyDropOff: null,
      latePickup: '5:00 PM',
    })),
  })),
  ...[false, true].map((platte) => ({
    provider: 'Silicon STEM Academy',
    site: stem,
    url: stem + (platte ? 'platte-river-academy/' : 'summer-camps-main-location/'),
    calendar: `https://siliconstemacademy.com/wp-content/uploads/2026/12/At-A-Glance-Schedule-WP-27-${platte ? 'Platte-River-HR' : 'WashPark-Den'}.pdf`,
    city: platte ? 'Highlands Ranch' : 'Denver',
    address: platte ? '4085 Lark Sparrow St' : '1955 E Arizona Ave',
    category: 'STEM',
    name: `Silicon STEM Academy – ${platte ? 'Platte River Academy' : 'Wash Park'}`,
    slug: 'silicon-stem-' + (platte ? 'platte-river' : 'wash-park'),
    note: 'Half-day tracks grouped by week. Confirm class names, ages, tuition and care fees. Excludes all-day teen bootcamps. Check availability for the selected track before publishing.',
    sessions: (platte ? stemWeeks.slice(1, 4) : stemWeeks).flatMap(([a, b]) =>
      [false, true].map((pm) => ({
        label: pm ? 'Afternoon STEM camps' : 'Morning STEM camps',
        startDate: `2027-${a}`,
        endDate: `2027-${b}`,
        startTime: pm ? '1:00 PM' : '9:00 AM',
        endTime: pm ? '4:00 PM' : '12:00 PM',
        earlyDropOff: pm ? '12:00 PM' : '8:00 AM',
        latePickup: pm ? '5:00 PM' : null,
      })),
    ),
  })),
];

type Site = { name: string; websiteUrl: string | null; communitySlug: string; domain: string | null };
function draftsForSite(site: Site) {
  if (site.communitySlug !== 'denver' || !site.domain || site.domain !== parseDomain(site.websiteUrl))
    return [];
  return careDrafts.filter((item) => item.site === site.websiteUrl && item.provider === site.name);
}

export async function availableCareDrafts(provider: Site & { id: string }) {
  const drafts = draftsForSite(provider);
  if (!drafts.length) return [];
  const result = await getPool().query(
    `SELECT FROM "ProviderCandidate" WHERE "approvedProviderId"=$1 AND status='APPROVED' AND "communitySlug"='denver'
    AND name=$2 AND "websiteUrl"=$3 AND "sourceKey"='denver-camp-programs'`,
    [provider.id, provider.name, provider.websiteUrl],
  );
  if (!result.rowCount) return [];
  const existing = await getPool().query<{ slug: string; city: string }>(
    `SELECT slug,city FROM "Camp" WHERE "providerId"=$1 OR slug=ANY($2::text[])`,
    [provider.id, drafts.map((d) => d.slug)],
  );
  return drafts.filter(
    (d) =>
      !existing.rows.some(
        (row) => row.slug === d.slug || row.city?.trim().toLowerCase() === d.city.toLowerCase(),
      ),
  );
}

export function priorityLead(lead: Parameters<typeof leadReview>[0]) {
  return !!leadReview(lead) && careDrafts.some((item) => item.site === lead.websiteUrl);
}

// Only after a staff decision on that exact source. Never overwrite an existing
// program, including an archived draft. The client supplies only the template key.
export async function createCareDraft(admin: AdminAccess, providerId: string, slug: string) {
  if (!admin.isAdmin) return null;
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    const {
      rows: [site],
    } = await db.query<Site>(
      `SELECT p.name,p."websiteUrl",p."communitySlug",p.domain FROM "Provider" p
      JOIN "ProviderCandidate" a ON a."approvedProviderId"=p.id AND a.status='APPROVED' AND a."communitySlug"=p."communitySlug"
      AND a.name=p.name AND a."websiteUrl"=p."websiteUrl" AND a."sourceKey"='denver-camp-programs'
      WHERE p.id=$1 AND p."archivedAt" IS NULL FOR UPDATE OF p,a`,
      [providerId],
    );
    const draft = site && draftsForSite(site).find((item) => item.slug === slug);
    if (!draft) {
      await db.query('ROLLBACK');
      return null;
    }
    const {
      rows: [created],
    } = await db.query<{ id: string }>(
      `INSERT INTO "Camp"(slug,name,"providerId","organizationName","communitySlug","websiteUrl","sourceUrl","sourceType",
        "campType","campTypes",category,categories,city,address,notes,"directoryStatus","dataConfidence")
      SELECT $1,$2,$3,$4,'denver',$5,$6,'MANUAL','SUMMER_DAY',ARRAY['SUMMER_DAY']::"CampType"[],$7::"CampCategory",ARRAY[$7]::"CampCategory"[],$8,$9,$10,'DRAFT','PLACEHOLDER'
      WHERE NOT EXISTS(SELECT FROM "Camp" WHERE lower(name)=lower($2) OR (("providerId"=$3 OR "websiteUrl"=$5 OR "sourceUrl"=$6) AND lower(trim(city))=lower($8)))
      ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [
        draft.slug,
        draft.name,
        providerId,
        draft.provider,
        draft.url,
        draft.calendar,
        draft.category,
        draft.city,
        draft.address,
        `AI source review · December 16, 2026. ${draft.note} Schedule ${draft.calendar}`,
      ],
    );
    if (!created) {
      await db.query('ROLLBACK');
      return null;
    }
    await db.query(
      `INSERT INTO "CampSchedule"("campId",label,"startDate","endDate","startTime","endTime","earlyDropOff","latePickup")
      SELECT $1,s.* FROM jsonb_to_recordset($2::jsonb) AS s(label text,"startDate" date,"endDate" date,"startTime" text,"endTime" text,"earlyDropOff" text,"latePickup" text)`,
      [created.id, JSON.stringify(draft.sessions)],
    );
    await writeChangeLogs(
      [
        {
          campId: created.id,
          proposalId: null,
          changedBy: admin.email,
          fieldName: 'schedules',
          oldValue: null,
          newValue: draft.sessions,
          changeType: 'NEW_CAMP',
        },
      ],
      db,
    );
    await db.query('COMMIT');
    return created.id;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
