import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import {
  advertisedWeeks,
  datedBooking,
  publicScheduleLink,
  unlistedWeeks,
} from '@/lib/ingestion/catalog-checks';

export type PageObservation = { status: 'read' | 'missing' | 'unknown'; html?: string };
type Reader = (url: string) => Promise<PageObservation>;
const hash = (column: string) => `sha256(convert_to(${column}, 'UTF8'))`;

// Keep the observations independent of camp identity. A URL shared across
// schools costs one read. A changed URL cannot inherit the old page's error.
export async function rememberPage(url: string, page: PageObservation, year = summerYear(new Date())) {
  const weeks = page.status === 'read' && page.html ? advertisedWeeks(page.html, year) : [];
  await getPool().query(
    `INSERT INTO "CatalogPageCheck"(key,status,weeks) VALUES (${hash('$1')},$2,$3)
    ON CONFLICT (key) DO UPDATE SET checked=now(),status=excluded.status,weeks=excluded.weeks`,
    [url, page.status, weeks],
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

type Kind = 'link' | 'booking' | 'weeks' | 'provider' | 'venue';
export type Finding = {
  id: string;
  name: string;
  area: string;
  kind: Kind;
  detail: string;
  url?: string;
  checked?: string;
};
type Listing = {
  id: string;
  name: string;
  area: string;
  provider: string | null;
  wrongArea: boolean;
  generic: boolean;
  pendingVenue: boolean;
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
    SELECT c.id,c.name,c."communitySlug" area,c."applicationUrl" booking,
      (p."communitySlug" IS DISTINCT FROM c."communitySlug" AND p.id IS NOT NULL) AS "wrongArea",
      CASE WHEN p."communitySlug"=c."communitySlug" THEN p.name END AS provider,
      p.name ~* '^ *(docs|forms|google forms|register|registration|tickets|sign up|home|website|unknown) *$' AS generic,
      (coalesce(trim(c.address),'')='' AND c.name||' '||coalesce(c.description,'') ~* '(site|venue|location) (is |to be )?(to be announced|announced|TBD|to be determined)') AS "pendingVenue",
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
    [scope ?? null, year],
  );
  const findings: Finding[] = [];
  let observed = 0;
  for (const row of rows) {
    const { id, name, area } = row;
    const add = (kind: Kind, detail: string, page?: Listing['pages'][number]) =>
      findings.push({ id, name, area, kind, detail, url: page?.url, checked: page?.checked ?? undefined });
    const old = row.booking && datedBooking(row.booking, year);
    if (old)
      add(
        'booking',
        'Registration link references ' + old,
        row.pages.find((p) => p.url === row.booking),
      );
    if (row.wrongArea) add('provider', 'Provider belongs to another community');
    else if (row.generic) add('provider', 'Check provider name “' + row.provider + '”');
    if (row.pendingVenue) add('venue', 'Venue to be announced');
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

// Manual check from one admin record. No user-supplied URL, no write to
// the camp or its claims. Repeated clicks reuse the recent observation.
export async function checkCampLinks(id: string, read: Reader) {
  const { rows } = await getPool().query<{ url: string; recent: boolean; status: PageObservation['status'] }>(
    `
    SELECT DISTINCT u.url, ck.checked > now()-interval '1 hour' recent, ck.status
    FROM "Camp" c LEFT JOIN "Provider" p ON p.id=c."providerId"
    CROSS JOIN LATERAL unnest(ARRAY[c."websiteUrl", c."applicationUrl"]) u(url)
    LEFT JOIN "CatalogPageCheck" ck ON ck.key=${hash('u.url')}
    WHERE c.id=$1 AND ${PUBLIC_CAMP_SQL} AND NOT coalesce(p."requiresRender",false) AND u.url IS NOT NULL`,
    [id],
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
