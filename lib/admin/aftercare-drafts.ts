import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { AdminAccess } from './access';
import { writeChangeLogs } from './changelog-repository';
import { parseDomain } from './onboarding-validation';
import { leadReview } from './provider-lead-review';
import { audience, loadSessionDrafts, type DraftSession, type SessionDraft } from './session-drafts';
import type { CampCategory } from '@/lib/types';
import albuquerque from '@/data/sessions/albuquerque-2027.json';
import austin from '@/data/sessions/austin-2027.json';
import albuquerqueLeads from '@/data/discovery/albuquerque-camp-programs.json';
import austinLeads from '@/data/discovery/austin-camp-programs.json';

// Denver drafts are one location each. Pilot-area drafts (session-drafts.ts)
// add their area, venue, audience, description and per-session prices.
export type CareDraft = Omit<SessionDraft, 'communitySlug' | 'checkedOn' | 'state' | 'campType' | 'description' | 'sessions'> &
  Partial<Pick<SessionDraft, 'communitySlug' | 'checkedOn' | 'state' | 'campType' | 'description'>> & {
    category: CampCategory;
    sessions: DraftSession[];
  };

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
export const careDrafts: CareDraft[] = [
  ...['Centennial', 'Thornton'].map((city) => ({
    provider: 'SNÖBAHN',
    site: snow,
    url: snow,
    calendar: snow,
    city,
    address: '',
    category: 'SPORTS' as const,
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
    category: 'STEM' as const,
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

// An area whose file has any problem offers none (scripts/session-drafts.ts).
export const sessionDraftSources = loadSessionDrafts(
  [
    { communitySlug: 'albuquerque', file: 'data/sessions/albuquerque-2027.json', data: albuquerque, leads: albuquerqueLeads },
    { communitySlug: 'austin', file: 'data/sessions/austin-2027.json', data: austin, leads: austinLeads },
  ],
  { slugs: careDrafts.map((d) => d.slug), names: careDrafts.map((d) => d.name) },
);
const allDrafts: CareDraft[] = [...careDrafts, ...sessionDraftSources.flatMap((s) => s.drafts)];
const area = (d: CareDraft) => d.communitySlug ?? 'denver';
// Every area's drafts need an approved lead from that area's own program list.
const sourceKey = (communitySlug: string) => communitySlug + '-camp-programs';

type Site = { name: string; websiteUrl: string | null; communitySlug: string; domain: string | null };
function draftsForSite(site: Site) {
  if (!site.domain || site.domain !== parseDomain(site.websiteUrl)) return [];
  return allDrafts.filter(
    (item) => area(item) === site.communitySlug && item.site === site.websiteUrl && item.provider === site.name,
  );
}

export async function availableCareDrafts(provider: Site & { id: string }) {
  const drafts = draftsForSite(provider);
  if (!drafts.length) return [];
  const result = await getPool().query(
    `SELECT FROM "ProviderCandidate" WHERE "approvedProviderId"=$1 AND status='APPROVED' AND "communitySlug"=$4
    AND name=$2 AND "websiteUrl"=$3 AND "sourceKey"=$5`,
    [provider.id, provider.name, provider.websiteUrl, provider.communitySlug, sourceKey(provider.communitySlug)],
  );
  if (!result.rowCount) return [];
  const existing = await getPool().query<{ slug: string; city: string; name: string; own: boolean }>(
    `SELECT slug,city,lower(name) AS name,"providerId"=$1 AS own FROM "Camp"
    WHERE "providerId"=$1 OR slug=ANY($2::text[]) OR lower(name)=ANY($3::text[])`,
    [provider.id, drafts.map((d) => d.slug), drafts.map((d) => d.name.toLowerCase())],
  );
  return drafts.filter(
    (d) =>
      !existing.rows.some(
        (row) =>
          row.slug === d.slug ||
          row.name === d.name.toLowerCase() ||
          // Denver offers one draft per location; pilot areas one per program.
          (!d.communitySlug && row.own && row.city?.trim().toLowerCase() === d.city.toLowerCase()),
      ),
  );
}

export function priorityLead(lead: Parameters<typeof leadReview>[0]) {
  return !!leadReview(lead) && careDrafts.some((item) => item.site === lead.websiteUrl);
}

/** Pilot-area drafts waiting on this exact lead's approval. */
export function preparedSessionDrafts(lead: { communitySlug: string; sourceKey: string; name: string; websiteUrl: string | null }) {
  return lead.sourceKey === sourceKey(lead.communitySlug)
    ? allDrafts.filter((d) => d.communitySlug === lead.communitySlug && d.provider === lead.name && d.site === lead.websiteUrl).length
    : 0;
}

const longDate = (day: string) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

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
      AND a.name=p.name AND a."websiteUrl"=p."websiteUrl" AND a."sourceKey"=p."communitySlug"||'-camp-programs'
      WHERE p.id=$1 AND p."archivedAt" IS NULL FOR UPDATE OF p,a`,
      [providerId],
    );
    const draft = site && draftsForSite(site).find((item) => item.slug === slug);
    if (!draft) {
      await db.query('ROLLBACK');
      return null;
    }
    const id = await insertProgramDraft(db, providerId, site.communitySlug, draft, admin.email);
    await db.query('COMMIT');
    return id;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

// The staff flow and the fixed public catalog batch share the same writer.
// It only inserts a new private draft, never changes an existing listing.
// Legacy Denver care drafts have no area and represent one site per city.
// A school-specific program can share a provider and city with another school.
type ProgramDraft = Omit<CareDraft, 'state' | 'communitySlug'> & { state?: 'CO' | 'NM' | 'TX'; communitySlug?: string };
export async function insertProgramDraft(db: PoolClient, providerId: string, communitySlug: string, draft: ProgramDraft, actor: string) {
  const {
    rows: [created],
  } = await db.query<{ id: string }>(
    `INSERT INTO "Camp"(slug,name,"providerId","organizationName","communitySlug","websiteUrl","sourceUrl","sourceType",
      "campType","campTypes",category,categories,city,address,notes,"directoryStatus","dataConfidence",
      description,state,zip)
    SELECT $1,$2,$3,$4,$11,$5,$6,'MANUAL',$12::"CampType",ARRAY[$12]::"CampType"[],$7::"CampCategory",ARRAY[$7]::"CampCategory"[],$8,$9,$10,'DRAFT','PLACEHOLDER',$13,$14,$15
    WHERE NOT EXISTS(SELECT FROM "Camp" WHERE lower(name)=lower($2)
      OR ($11='denver' AND (($16 AND "providerId"=$3) OR "websiteUrl"=$5 OR "sourceUrl"=$6) AND lower(trim(city))=lower($8)))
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
      `AI source review · ${longDate(draft.checkedOn ?? '2026-12-16')}. ${draft.datesPending ? 'No 2027 dates published yet; add sessions when the provider lists them. ' : ''}${draft.note} Schedule ${draft.calendar}`,
      communitySlug,
      draft.campType ?? 'SUMMER_DAY',
      draft.description ?? '',
      draft.state ?? null,
      draft.zip ?? null,
      !draft.communitySlug,
    ],
  );
  if (!created) return null;
  const sessions = draft.sessions.map((s) => ({ ...s, id: crypto.randomUUID() }));
  await db.query(
    `INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime","earlyDropOff","latePickup","minGrade","maxGrade")
    SELECT s.id,$1,s.label,s."startDate",s."endDate",s."startTime",s."endTime",s."earlyDropOff",s."latePickup",s."minGrade",s."maxGrade"
    FROM jsonb_to_recordset($2::jsonb) AS s(id text,label text,"startDate" date,"endDate" date,"startTime" text,"endTime" text,
      "earlyDropOff" text,"latePickup" text,"minGrade" int,"maxGrade" int)`,
    [created.id, JSON.stringify(sessions)],
  );
  // Each price belongs to the one session the source lists it beside.
  await db.query(
    `INSERT INTO "CampPricing"(id,"campId","scheduleId",label,amount,unit)
    SELECT gen_random_uuid()::text,$1,p."scheduleId",p.label,p.amount,p.unit::"PricingUnit"
    FROM jsonb_to_recordset($2::jsonb) AS p("scheduleId" text,label text,amount numeric,unit text)`,
    [created.id, JSON.stringify(sessions.flatMap((s) => (s.price ? [{ ...s.price, scheduleId: s.id }] : [])))],
  );
  if ([draft.minAge, draft.maxAge, draft.minGrade, draft.maxGrade].some((n) => n !== undefined))
    await db.query(
      `INSERT INTO "CampAgeGroup"(id,"campId",label,"minAge","maxAge","minGrade","maxGrade") VALUES (gen_random_uuid()::text,$1,$2,$3,$4,$5,$6)`,
      [created.id, audience(draft), draft.minAge ?? null, draft.maxAge ?? null, draft.minGrade ?? null, draft.maxGrade ?? null],
    );
  await writeChangeLogs(
    [
      {
        campId: created.id,
        proposalId: null,
        changedBy: actor,
        fieldName: 'schedules',
        oldValue: null,
        newValue: draft.sessions,
        changeType: 'NEW_CAMP',
      },
    ],
    db,
  );
  return created.id;
}
