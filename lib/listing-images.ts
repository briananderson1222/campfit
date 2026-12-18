import { load } from 'cheerio';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
import { spamLinks, spamLinksNote } from './ingestion/spam-links';

// Links to the pictures providers offer for sharing. Nothing here downloads,
// stores or serves an image. See migration 046.

const SOURCES = [
  'meta[property="og:image:secure_url"]',
  'meta[property="og:image"]',
  'meta[name="twitter:image"]',
  'meta[name="twitter:image:src"]',
];

/** The picture a page offers for sharing: a secure link, never SVG, with the page's own description of it. */
export function pageImageLink(html: string, pageUrl: string): { url: string; alt: string | null } | undefined {
  const $ = load(html);
  for (const selector of SOURCES) {
    for (const el of $(selector).toArray()) {
      const content = ($(el).attr('content') ?? '').trim();
      let link: URL;
      try {
        link = new URL(content, pageUrl);
      } catch {
        continue;
      }
      if (!content || link.protocol !== 'https:' || link.username || link.password) continue;
      if (/\.svg$/i.test(link.pathname) || link.href.length > 2000 || /\s/.test(link.href)) continue;
      const alt = ($('meta[property="og:image:alt"]').attr('content') ?? $('meta[name="twitter:image:alt"]').attr('content') ?? '')
        .replace(/\s+/g, ' ').trim().slice(0, 300);
      return { url: link.href, alt: alt || null };
    }
  }
}

/** Who a flag raised by this job is from. */
export const PAGE_CHECK = 'campfit-page-check';

type Reader = {
  /** A listing's own page, or nothing when it is unreachable or disallowed. */
  page: (url: string) => Promise<string | undefined>;
};

/**
 * Record the picture link for public listings that have none on file, or
 * whose last look is over a month old. Each page is read once however many
 * listings share it. An unreachable page keeps the link it already had.
 */
export async function captureImageLinks(reader: Reader, limit: number) {
  const db = getPool();
  const { rows } = await db.query<{ id: string; url: string }>(
    `SELECT c.id, c."websiteUrl" url FROM "Camp" c LEFT JOIN "ListingImageLink" l ON l.camp=c.id
      LEFT JOIN "Provider" p ON p.id=c."providerId"
    WHERE ${PUBLIC_CAMP_SQL} AND c."websiteUrl" ~ '^https://' AND NOT COALESCE(p."requiresRender",false)
      AND (l.camp IS NULL OR l.checked < now() - interval '30 days')
    ORDER BY l.checked ASC NULLS FIRST, c.id`,
  );
  const pages = new Map<string, string[]>();
  for (const row of rows) {
    if (!pages.has(row.url) && pages.size >= limit) continue;
    pages.set(row.url, [...(pages.get(row.url) ?? []), row.id]);
  }
  const counts = { pages: 0, listings: 0, linked: 0, none: 0, unreachable: 0, flagged: 0 };
  for (const [url, camps] of pages) {
    counts.pages++;
    counts.listings += camps.length;
    const html = await reader.page(url).catch(() => undefined);
    const image = html === undefined ? undefined : pageImageLink(html, url);
    if (html === undefined) counts.unreachable++;
    else if (image) counts.linked++;
    else counts.none++;
    await db.query(
      `INSERT INTO "ListingImageLink"(camp,url,alt,page,checked) SELECT unnest($1::text[]),$2,$3,$4,now()
      ON CONFLICT (camp) DO UPDATE SET checked=now(), page=excluded.page,
        url=CASE WHEN $5 THEN "ListingImageLink".url ELSE excluded.url END,
        alt=CASE WHEN $5 THEN "ListingImageLink".alt ELSE excluded.alt END`,
      [camps, image?.url ?? null, image?.alt ?? null, url, html === undefined],
    );
    // The same look at the page notices gambling-spam links (spam-links.ts).
    // Staff get one flag per listing, and are not asked again for 90 days
    // after they close it.
    const spam = html === undefined ? undefined : spamLinks(html, url);
    if (spam) {
      const flagged = await db.query(
        `INSERT INTO "ReviewFlag" ("entityType","entityId",comment,"createdBy")
        SELECT 'CAMP', listing.camp, $2, $3 FROM unnest($1::text[]) AS listing(camp)
        WHERE NOT EXISTS (SELECT FROM "ReviewFlag" f WHERE f."entityType"='CAMP' AND f."entityId"=listing.camp AND f."createdBy"=$3
          AND (f.status='OPEN' OR f."resolvedAt" > now() - interval '90 days'))`,
        [camps, spamLinksNote(spam), PAGE_CHECK],
      );
      counts.flagged += flagged.rowCount ?? 0;
    }
  }
  return counts;
}

/** What staff see: how many public listings have a picture link, and the links themselves. */
export async function imageLinkPreview(scope?: string[], limit = 120) {
  const db = getPool();
  const [{ rows: [counts] }, { rows: listings }] = await Promise.all([
    db.query<{ listings: number; checked: number; linked: number; none: number; pictures: number; hosts: number }>(
      `SELECT count(*)::int AS listings, count(l.camp)::int AS checked, count(l.url)::int AS linked,
        count(l.camp) FILTER (WHERE l.url IS NULL)::int AS none, count(DISTINCT l.url)::int AS pictures,
        count(DISTINCT substring(l.url from '^https://([^/]+)'))::int AS hosts
      FROM "Camp" c LEFT JOIN "ListingImageLink" l ON l.camp=c.id
      WHERE ${PUBLIC_CAMP_SQL} AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))`,
      [scope ?? null],
    ),
    db.query<{ id: string; slug: string; area: string; name: string; city: string | null; organization: string | null; url: string; alt: string | null; shared: number }>(
      `SELECT c.id, c.slug, c."communitySlug" AS area, ${PUBLIC_NAME_SQL} AS name, c.city, c."organizationName" AS organization,
        l.url, l.alt, count(*) OVER (PARTITION BY l.url)::int AS shared
      FROM "Camp" c JOIN "ListingImageLink" l ON l.camp=c.id
      WHERE ${PUBLIC_CAMP_SQL} AND l.url IS NOT NULL AND ($1::text[] IS NULL OR c."communitySlug"=ANY($1))
      ORDER BY c.name, c.id LIMIT $2`,
      [scope ?? null, limit],
    ),
  ]);
  return { counts, listings };
}

export type ListingPicture = { url: string; alt: string | null };

/**
 * The pictures each public listing has, by camp id: a list, so a listing can
 * carry more than one later. Callers decide who may see them
 * (listing-pictures-audience.ts).
 */
export async function listingPictures(): Promise<Record<string, ListingPicture[]>> {
  const { rows } = await getPool().query<{ id: string; url: string; alt: string | null }>(
    `SELECT c.id, l.url, l.alt FROM "Camp" c JOIN "ListingImageLink" l ON l.camp=c.id
    WHERE ${PUBLIC_CAMP_SQL} AND l.url IS NOT NULL ORDER BY c.id`,
  );
  const pictures: Record<string, ListingPicture[]> = {};
  for (const row of rows) (pictures[row.id] ??= []).push({ url: row.url, alt: row.alt });
  return pictures;
}
