import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import { pendingVenue } from '@/lib/venue';
import { staffSignals } from '@/lib/ingestion/staff-signals';
import {
  advertisedWeeks,
  datedBooking,
  publicScheduleLink,
  unlistedWeeks,
} from '@/lib/ingestion/catalog-checks';
import { GENERIC_PROVIDER, suggestFixes, type CatalogFix, type FixAction } from './catalog-fix-rules';
import { fixVersion, loadFixFacts } from './catalog-fixes';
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
};
const FIX_FOR: Partial<Record<Kind, FixAction>> = { provider: 'link-provider', booking: 'clear-booking' };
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
    SELECT c.id,c.slug,c.name,c."communitySlug" area,c."applicationUrl" booking,
      (p."communitySlug" IS DISTINCT FROM c."communitySlug" AND p.id IS NOT NULL) AS "wrongArea",
      CASE WHEN p."communitySlug"=c."communitySlug" THEN p.name END AS provider,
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
    WHERE ${PUBLIC_CAMP_SQL} AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
    ORDER BY c.name,c.id`,
    [scope ?? null, year, GENERIC_PROVIDER.source],
  );
  const tracked = new Set(trackedVenueReleases.flatMap(release => release.repairs.map(r => r.slug)));
  const candidates = rows.filter((r) => tracked.has(r.slug) || r.generic || r.unlinked || (r.booking && datedBooking(r.booking, year)));
  const [facts, flags, leads, corrections] = await Promise.all([
    loadFixFacts(getPool(), candidates.map((r) => r.id)),
    openFlags(rows.map((r) => r.id)),
    providerLeads(rows.filter((r) => r.unlinked || r.generic || r.wrongArea)),
    trackedCorrections(scope),
  ]);
  const findings: Finding[] = [];
  let observed = 0;
  for (const row of rows) {
    const { id, name, area } = row;
    const fixes = facts.has(id) ? suggestFixes(facts.get(id)!, year) : [];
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
    if (row.type !== 'VIRTUAL' && pendingVenue(name, row.description, row.address)) add('venue', 'Venue to be announced', website);
    const gaps = addressGaps({ ...row, community: area });
    const correction = corrections.get(id);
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
  return { findings, total: rows.length, observed };
}

async function openFlags(campIds: string[]) {
  const out = new Map<string, FlagRow[]>();
  if (!campIds.length) return out;
  const { rows } = await getPool().query<FlagRow>(
    `SELECT id, "entityId" entity, to_char("createdAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD') opened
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
  for (const release of releases) {
    const { rows } = await db.query<CorrectionCamp>(
      `SELECT c.id, c.slug, c.address, c.city, c.state, c.zip, c."websiteUrl",
         (SELECT coalesce(json_agg(json_build_object('id',cp.id,'fields',ARRAY(SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(cp."proposedChanges")='object'
             THEN cp."proposedChanges" ELSE '{}'::jsonb END))) ORDER BY cp."createdAt", cp.id),'[]')
           FROM "CampChangeProposal" cp WHERE cp."campId"=c.id AND cp.status='PENDING') pending,
         (SELECT coalesce(json_agg(json_build_object('field',l."fieldName",'at',to_char(l."changedAt" AT TIME ZONE 'America/Denver','YYYY-MM-DD'),
             'proposal',l."proposalId",'release',l."changedBy"=$3) ORDER BY l."changedAt", l.id),'[]')
           FROM "CampChangeLog" l WHERE l."campId"=c.id
             AND (l."fieldName"=ANY($4) OR l."changedAt" >= $5::date)) edits
       FROM "Camp" c WHERE c.slug=ANY($1) AND c."communitySlug"=$2 AND ${PUBLIC_CAMP_SQL}`,
      [release.repairs.map((r) => r.slug), release.community, release.actor, LOCATION_FIELDS, release.checkedOn],
    );
    const ran = applied.rows.find((a) => a.name === release.release)?.applied ?? null;
    for (const camp of rows) {
      const repair = release.repairs.find((r) => r.slug === camp.slug)!;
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
