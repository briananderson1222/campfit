import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import { pendingVenue, streetAddress } from '@/lib/venue';
import { staffSignals } from '@/lib/ingestion/staff-signals';
import {
  advertisedWeeks,
  datedBooking,
  publicScheduleLink,
  unlistedWeeks,
} from '@/lib/ingestion/catalog-checks';
import { GENERIC_PROVIDER, suggestFixes, type CatalogFix, type FixAction } from './catalog-fix-rules';
import { fixVersion, loadFixFacts } from './catalog-fixes';
import { campTiming, type FindingTiming } from './catalog-priority';
import { noteQuestions, venueQuestion, type CampQuestions } from './provider-questions';
import { MAX_SNAPSHOT_DAYS } from './venue-snapshot';
import { loadVenueFills, type VenueHint } from './venue-hints';
import type { RegistrationStatus } from '@/lib/types';
import {
  addressGaps,
  correctionReview,
  flagNotes,
  leadKeys,
  providerContext,
  trackedVenueReleases,
  LOCATION_FIELDS,
  type CorrectionCamp,
  type FieldCompare,
  type FindingNote,
  type FlagRow,
  type LeadRow,
} from './catalog-venues';

export type PageObservation = { status: 'read' | 'missing' | 'unknown'; html?: string };
type Reader = (url: string) => Promise<PageObservation>;
const hash = (column: string) => `sha256(convert_to(${column}, 'UTF8'))`;

// Keep the observations independent of camp identity. A URL shared across
// schools costs one read. A changed URL cannot inherit the old page's error.
export async function rememberPage(url: string, page: PageObservation, year = summerYear(new Date())) {
  const weeks = page.status === 'read' && page.html ? advertisedWeeks(page.html, year) : [];
  const staff = page.status === 'read' && page.html ? staffSignals(page.html) : [];
  await getPool().query(
    `INSERT INTO "CatalogPageCheck"(key,status,weeks,staff) VALUES (${hash('$1')},$2,$3,$4)
    ON CONFLICT (key) DO UPDATE SET checked=now(),status=excluded.status,weeks=excluded.weeks,staff=excluded.staff`,
    [url, page.status, weeks, staff],
  );
}

// Website reads come from the existing picture job. Spend a separate
// bounded allowance only on stale public registration and schedule pages.
export async function checkAdditionalPages(read: Reader, limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 40) throw new Error('Invalid check limit');
  const db = getPool();
  await db.query(`DELETE FROM "CatalogPageCheck" WHERE checked < now() - interval '60 days'`);
  const { rows } = await db.query<{ url: string }>(`
    SELECT DISTINCT links.url, ck.checked FROM "Camp" c
    CROSS JOIN LATERAL unnest(array_prepend(c."applicationUrl",c."morePages")) links(url)
    LEFT JOIN "CatalogPageCheck" ck ON ck.key=${hash('links.url')}
    LEFT JOIN "Provider" p ON p.id=c."providerId"
    WHERE ${PUBLIC_CAMP_SQL} AND NOT coalesce(p."requiresRender",false)
      AND links.url LIKE 'https://%' AND links.url<>c."websiteUrl"
      AND (ck.checked IS NULL OR ck.checked < now()-interval '7 days')
    ORDER BY ck.checked NULLS FIRST, links.url`);
  const counts = { read: 0, missing: 0, unknown: 0 };
  const hosts = new Map<string, number>();
  for (const { url } of rows) {
    if (!publicScheduleLink(url)) continue;
    const host = new URL(url).hostname;
    const used = hosts.get(host) ?? 0;
    if (used >= 2) continue;
    hosts.set(host, used + 1);
    const page = await read(url).catch((): PageObservation => ({ status: 'unknown' }));
    await rememberPage(url, page);
    counts[page.status]++;
    if (counts.read + counts.missing + counts.unknown >= limit) break;
  }
  return counts;
}

type Kind = 'link' | 'booking' | 'weeks' | 'provider' | 'venue' | 'address' | 'correction';
/** A suggested correction as the reviewer sees it. `version` pins what was shown. */
export type SuggestedFix = Pick<CatalogFix, 'label' | 'evidence' | 'held'> & { action: FixAction; version: string };
export type Finding = {
  id: string;
  name: string;
  area: string;
  kind: Kind;
  detail: string;
  url?: string;
  checked?: string;
  /** The editor section for a manual correction. */
  edit: string;
  fix?: SuggestedFix;
  /** Leads, flags, pending reviews and edits that explain an open finding. */
  notes?: FindingNote[];
  /** A reviewed correction: what the listing holds against what was checked. */
  compare?: FieldCompare[];
  /** The linked provider in the camp's own community. Unlinked, generic and other-community providers have none. */
  group?: { key: string; name: string };
  /** The next registration opening and session, dated in the camp's community zone. */
  timing?: FindingTiming;
  /** A venue a person can check before filling an address gap. Never applied by itself. */
  hint?: VenueHint;
  hasSnapshot?: boolean;
  /** Set when staff can mark the location as shared only after enrollment. Pins what was shown. */
  withhold?: string;
};
const FIX_FOR: Partial<Record<Kind, FixAction>> = { provider: 'link-provider', booking: 'clear-booking', address: 'fill-venue' };
const EDIT_AT: Record<string, string> = {
  Website: '#camp-websiteUrl',
  Registration: '#camp-applicationUrl',
  Schedule: '#crawling',
  booking: '#camp-applicationUrl',
  weeks: '#schedules',
  provider: '#camp-provider',
  venue: '#camp-address',
  address: '#camp-address',
  correction: '#camp-address',
};
type Listing = {
  slug: string;
  id: string;
  name: string;
  area: string;
  provider: string | null;
  providerKey: string | null;
  hasSnapshot: boolean;
  updatedAt: string;
  email: string | null;
  wrongArea: boolean;
  generic: boolean;
  unlinked: boolean;
  address: string | null;
  city: string | null;
  neighborhood: string | null;
  state: string | null;
  zip: string | null;
  type: string;
  websiteUrl: string | null;
  organizationName: string | null;
  description: string | null;
  down: boolean;
  booking: string | null;
  saved: string[];
  registrationStatus: RegistrationStatus;
  registrationOpenDate: string | null;
  registrationOpenTime: string | null;
  registrationCloseDate: string | null;
  sessions: { startDate: string; endDate: string | null }[];
  pages: {
    url: string;
    role: string;
    checked: string | null;
    status: string | null;
    weeks: string[] | null;
  }[];
};

// A read-only projection. Never attach a verification or edit a camp based
// on an HTTP status, a name heuristic or a possible calendar match.
export async function catalogFindings(scope?: string[], year = summerYear(new Date())) {
  const { rows } = await getPool().query<Listing>(
    `
    SELECT c.id,c.slug,c.name,c."communitySlug" area,c."applicationUrl" booking, c."updatedAt"::text "updatedAt",
      coalesce(CASE WHEN p."communitySlug"=c."communitySlug" THEN nullif(trim(p."contactEmail"),'') END, nullif(trim(c."contactEmail"),'')) email,
      (p."communitySlug" IS DISTINCT FROM c."communitySlug" AND p.id IS NOT NULL) AS "wrongArea",
      CASE WHEN p."communitySlug"=c."communitySlug" THEN p.name END AS provider,
      CASE WHEN p."communitySlug"=c."communitySlug" THEN p.id END AS "providerKey",
      EXISTS (SELECT FROM "CampChangeProposal" cp WHERE cp."campId"=c.id AND cp."snapshotRef" IS NOT NULL
        AND cp."snapshotBodyHash" IS NOT NULL AND cp."sourceUrl"=c."websiteUrl" AND cp.status IN ('PENDING','APPROVED')
        AND cp."createdAt" > now() - interval '${MAX_SNAPSHOT_DAYS} days' AND cp."createdAt" <= now() AND nullif(trim(c.city),'') IS NOT NULL) AS "hasSnapshot",
      c."registrationStatus", c."registrationOpenDate"::text "registrationOpenDate", c."registrationOpenTime",
      c."registrationCloseDate"::text "registrationCloseDate",
      (SELECT coalesce(json_agg(json_build_object('startDate',n."startDate"::text,'endDate',n."endDate"::text)),'[]')
        FROM (SELECT s."startDate", s."endDate" FROM "CampSchedule" s
          WHERE s."campId"=c.id AND s."archivedAt" IS NULL AND coalesce(s."endDate",s."startDate") >= current_date - 2
          ORDER BY s."startDate", s.id LIMIT 8) n) sessions,
      p.name ~* $3 AS generic, c."providerId" IS NULL AS unlinked,
      c.address, c.city, c.neighborhood, c.state, c.zip, c."campType" type, c."websiteUrl", c."organizationName", c.description,
      (c."pageDownUrl"=c."websiteUrl" AND c."pageDownChecks">=2 AND c."pageDownSince" IS NOT NULL
        AND NOT EXISTS (SELECT FROM "CatalogPageCheck" ok WHERE ok.key=${hash('c."websiteUrl"')}
          AND ok.status='read' AND ok.checked > coalesce(c."lastCrawlAttemptAt",c."pageDownSince"))) AS down,
      ARRAY(SELECT s."startDate"::text||'/'||s."endDate"::text FROM "CampSchedule" s
        WHERE s."campId"=c.id AND s."archivedAt" IS NULL AND s."startDate" >= make_date($2,1,1) AND s."startDate" < make_date($2+1,1,1)) saved,
      (SELECT json_agg(json_build_object('url',links.url,'role',CASE WHEN links.url=c."websiteUrl" THEN 'Website'
         WHEN links.url=c."applicationUrl" THEN 'Registration' ELSE 'Schedule' END,
         'checked',to_char(ck.checked AT TIME ZONE 'America/Denver','YYYY-MM-DD'),'status',ck.status,'weeks',ck.weeks) ORDER BY links.url)
       FROM (SELECT DISTINCT unnest(ARRAY[c."websiteUrl", c."applicationUrl"] || c."morePages") url) links
       LEFT JOIN "CatalogPageCheck" ck ON ck.key=${hash('links.url')} AND ck.checked > now()-interval '45 days'
         AND (links.url<>c."websiteUrl" OR ck.status<>'missing' OR c."pageReachedAt" IS NULL OR ck.checked>c."pageReachedAt")
       WHERE links.url IS NOT NULL) pages
    FROM "Camp" c LEFT JOIN "Provider" p ON p.id=c."providerId"
    WHERE c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL} AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
    ORDER BY c.name,c.id`,
    [scope ?? null, year, GENERIC_PROVIDER.source],
  );
  // Reuse the same evidence for the displayed hint and the version the reviewer approves.
  const gapsById = new Map(rows.map(r => [r.id, addressGaps({ ...r, community: r.area })]));
  const hints = await loadVenueFills(getPool(), rows.filter(r => gapsById.get(r.id)?.length).map(r => r.id), false, year);
  const tracked = new Set(trackedVenueReleases.flatMap(release => release.repairs.map(r => r.slug)));
  const candidates = rows.filter((r) => tracked.has(r.slug) || hints.has(r.id) || r.generic || r.unlinked || (r.booking && datedBooking(r.booking, year)));
  const now = new Date();
  const [facts, flags, leads, corrections] = await Promise.all([
    loadFixFacts(getPool(), candidates.map((r) => r.id), false, hints),
    openFlags(rows.map((r) => r.id)),
    providerLeads(rows.filter((r) => r.unlinked || r.generic || r.wrongArea)),
    trackedCorrections(scope),
  ]);
  const findings: Finding[] = [];
  const questions: CampQuestions[] = [];
  let observed = 0;
  for (const row of rows) {
    const { id, name, area } = row;
    const group = row.providerKey && row.provider && !row.generic ? { key: row.providerKey, name: row.provider } : undefined;
    const timing = campTiming({ ...row, communitySlug: area }, row.sessions, now);
    const fixes = facts.has(id) ? suggestFixes(facts.get(id)!, year) : [];
    const h = hints.get(id);
    // Keep the provenance and write basis on the server.
    const hint = h && { address: h.address, state: h.state, zip: h.zip, source: h.source, label: h.label, kind: h.kind };
    const add = (kind: Kind, detail: string, page?: Listing['pages'][number]) => {
      const fix = fixes.find((f) => f.action === FIX_FOR[kind]);
      findings.push({
        id, name, area, kind, detail, url: page?.url, checked: page?.checked ?? undefined,
        edit: EDIT_AT[kind === 'link' && page ? page.role : kind] ?? '',
        fix: fix && {
          action: fix.action, label: fix.label, evidence: fix.evidence, held: fix.held,
          version: fixVersion(facts.get(id)!, fix),
        },
        notes: notesFor(kind, !!fix),
        group, timing,
        hint: kind === 'address' ? hint : undefined,
        hasSnapshot: kind === 'address' && row.hasSnapshot || undefined,
        withhold: kind === 'address' && !streetAddress(row.address) ? row.updatedAt : undefined,
      });
    };
    const notesFor = (kind: Kind, offered: boolean) => {
      const notes = [
        ...(kind === 'provider' ? providerContext(row, leads, facts.get(id)?.providers ?? [], offered) : []),
        ...flagNotes(flags.get(id) ?? []),
      ];
      return notes.length ? notes : undefined;
    };
    const old = row.booking && datedBooking(row.booking, year);
    if (old)
      add(
        'booking',
        'Registration link references ' + old,
        row.pages.find((p) => p.url === row.booking),
      );
    const website = row.pages.find((p) => p.role === 'Website');
    if (row.wrongArea) add('provider', 'Provider belongs to another community', website);
    else if (row.generic) add('provider', 'Check provider name “' + row.provider + '”', website);
    else if (row.unlinked) add('provider', 'No provider linked', website);
    const pending = row.type !== 'VIRTUAL' && pendingVenue(name, row.description, row.address);
    if (pending) add('venue', 'Venue to be announced', website);
    const gaps = gapsById.get(id)!;
    const correction = corrections.get(id);
    // A venue staff already checked needs approval, not another question.
    const ask = correction ? undefined : venueQuestion(gaps, pending, row, year);
    const notes = (flags.get(id) ?? []).map((f) => ({ id: f.id, opened: f.opened, text: f.comment.trim(), asks: noteQuestions(f.comment, year) }));
    if (ask || notes.length)
      questions.push({ id, slug: row.slug, name, area, asks: ask ? [ask] : [], notes, email: row.email, timing, group });
    if (gaps.length && !correction) add('address', gaps.join(' · '), website);
    if (correction) {
      const fix = fixes.find(f => f.action === 'fill-venue');
      findings.push({
        fix: fix && {
          action: fix.action, label: fix.label, evidence: fix.evidence, held: fix.held,
          version: fixVersion(facts.get(id)!, fix),
        },
        id, name, area, kind: 'correction', url: correction.source,
        detail: fix && !fix.held ? 'Reviewed blanks · ' + correction.compare.map(c => c.field).join(', ') : correction.detail,
        checked: correction.checked, edit: EDIT_AT.correction, compare: correction.compare,
        notes: [...correction.notes, ...flagNotes(flags.get(id) ?? [])],
        group, timing,
      });
    }
    if (row.pages.some((p) => p.status === 'read' || p.status === 'missing')) observed++;
    for (const page of row.pages) {
      if (page.status === 'missing') add('link', page.role + ' returned 404 or 410', page);
      else if (page.role === 'Website' && row.down) add('link', 'Website failed the last crawl', page);
      const gaps = unlistedWeeks(page.weeks ?? [], row.saved);
      if (gaps.length)
        add(
          'weeks',
          gaps.length +
            (gaps.length === 1 ? ' possible missing week' : ' possible missing weeks') +
            ' · ' +
            gaps.map((d) => d.slice(5, 10)).join(', '),
          page,
        );
    }
  }
  return { findings, questions, total: rows.length, observed };
}

async function openFlags(campIds: string[]) {
  const out = new Map<string, FlagRow[]>();
  if (!campIds.length) return out;
  const { rows } = await getPool().query<FlagRow>(
    `SELECT id, "entityId" entity, to_char("createdAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD') opened, comment
     FROM "ReviewFlag" WHERE "entityType"='CAMP' AND status='OPEN' AND "entityId"=ANY($1) ORDER BY "createdAt", id`,
    [campIds],
  );
  for (const f of rows) out.set(f.entity, [...(out.get(f.entity) ?? []), f]);
  return out;
}

// Leads in the camp's own community that share its website or name.
async function providerLeads(camps: Pick<Listing, 'area' | 'websiteUrl' | 'organizationName' | 'name'>[]) {
  if (!camps.length) return [];
  const keys = camps.map(leadKeys);
  const { rows } = await getPool().query<LeadRow>(
    `SELECT id, name, "normalizedName", domain, "websiteUrl", "communitySlug" area, status,
       to_char("reviewedAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD') reviewed,
       "approvedProviderId", "possibleDuplicateOfProviderId"
     FROM "ProviderCandidate"
     WHERE "communitySlug"=ANY($1) AND (lower(regexp_replace(coalesce(domain,''),'^www[.]',''))=ANY($2) OR "normalizedName"=ANY($3))
     ORDER BY "createdAt" DESC, id`,
    [[...new Set(camps.map((c) => c.area))], keys.flatMap((k) => (k.domain ? [k.domain] : [])), keys.flatMap((k) => k.names)],
  );
  return rows;
}

type OpenCorrection = { detail: string; source: string; checked: string; compare: FieldCompare[]; notes: FindingNote[] };

// Reviewed venue corrections from the repository that the listing does not
// hold yet. The release and manual blank-field approvals have separate safeguards.
async function trackedCorrections(scope?: string[]) {
  const out = new Map<string, OpenCorrection>();
  const releases = trackedVenueReleases.filter((t) => !scope || scope.includes(t.community));
  if (!releases.length) return out;
  const db = getPool();
  const applied = await db.query<{ name: string; applied: string }>(
    `SELECT name, to_char(applied AT TIME ZONE 'America/Denver','YYYY-MM-DD') applied FROM "CatalogRelease" WHERE name=ANY($1)`,
    [releases.map((t) => t.release)],
  );
  // One batched lookup regardless of how many communities or releases we track.
  const matched = new Map(releases.flatMap(release => release.repairs.map(repair => [repair.slug, { release, repair }] as const)));
  const { rows } = await db.query<CorrectionCamp>(
    `SELECT c.id, c.slug, c.address, c.city, c.state, c.zip, c."websiteUrl",
       EXISTS (SELECT FROM "ListingAccess" a WHERE a.camp=c.id AND a.closed IS NULL) access,
       EXISTS (SELECT FROM "ReviewFlag" f WHERE f."entityType"='CAMP' AND f."entityId"=c.id AND f.status='OPEN') flagged,
       (SELECT coalesce(json_agg(json_build_object('id',cp.id,'fields',ARRAY(SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(cp."proposedChanges")='object'
           THEN cp."proposedChanges" ELSE '{}'::jsonb END))) ORDER BY cp."createdAt", cp.id),'[]')
         FROM "CampChangeProposal" cp WHERE cp."campId"=c.id AND cp.status='PENDING') pending,
       (SELECT coalesce(json_agg(json_build_object('field',l."fieldName",'at',to_char(l."changedAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD'),
           'proposal',l."proposalId",'release',l."changedBy"=r.actor) ORDER BY l."changedAt", l.id),'[]')
         FROM "CampChangeLog" l WHERE l."campId"=c.id
           AND (l."fieldName"=ANY($2) OR l."changedAt" >= r.checked)) edits
     FROM "Camp" c JOIN jsonb_to_recordset($1::jsonb) AS r(slug text, area text, actor text, checked date)
       ON c.slug=r.slug AND c."communitySlug"=r.area
     WHERE c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}`,
    [JSON.stringify([...matched.values()].map(({ release, repair }) => ({
      slug: repair.slug, area: release.community, actor: release.actor, checked: release.checkedOn,
    }))), LOCATION_FIELDS],
  );
  for (const camp of rows) {
    const { release, repair } = matched.get(camp.slug)!;
    const ran = applied.rows.find((a) => a.name === release.release)?.applied ?? null;
    const review = correctionReview({ checkedOn: release.checkedOn, applied: ran }, repair, camp);
    if (!review) continue;
    const held = review.notes.some((n) => n.held);
    out.set(camp.id, {
      ...review,
      source: repair.source,
      checked: release.checkedOn,
      detail: (held ? 'Reviewed venue held' : 'Reviewed venue not applied') + ' · ' + review.compare.map((c) => c.field).join(', '),
    });
  }
  return out;
}

// A selected URL must match one stored on this public listing. No write to
// the camp or its claims. Repeated clicks reuse the recent observation.
export async function checkCampLinks(id: string, read: Reader, selected?: string, area?: string) {
  const { rows } = await getPool().query<{ url: string; recent: boolean; status: PageObservation['status'] }>(
    `
    SELECT DISTINCT u.url, ck.checked > now()-interval '1 hour' recent, ck.status
    FROM "Camp" c LEFT JOIN "Provider" p ON p.id=c."providerId"
    CROSS JOIN LATERAL unnest(ARRAY[c."websiteUrl", c."applicationUrl"] ||
      CASE WHEN $2::text IS NULL THEN ARRAY[]::text[] ELSE c."morePages" END) u(url)
    LEFT JOIN "CatalogPageCheck" ck ON ck.key=${hash('u.url')}
    WHERE c.id=$1 AND ${PUBLIC_CAMP_SQL} AND NOT coalesce(p."requiresRender",false) AND u.url IS NOT NULL
      AND ($2::text IS NULL OR u.url=$2) AND ($3::text IS NULL OR c."communitySlug"=$3)`,
    [id, selected ?? null, area ?? null],
  );
  const states: PageObservation['status'][] = [];
  for (const row of rows) {
    if (!publicScheduleLink(row.url)) continue;
    if (row.recent) {
      states.push(row.status);
      continue;
    }
    const page = await read(row.url).catch((): PageObservation => ({ status: 'unknown' }));
    await rememberPage(row.url, page);
    states.push(page.status);
  }
  return states;
}
