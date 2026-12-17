import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { getPool } from './db';
import { ACTIVE_CAMP_SQL, NAMED_CAMP_SQL } from './public-camp';

export const ICON_MAX_BYTES = 153600;

/** Identify an image by its first bytes. Never trust a header or extension, and never accept SVG. */
export function iconType(bytes: Uint8Array) {
  const at = (offset: number, ...values: number[]) => values.every((value, i) => bytes[offset + i] === value);
  if (bytes.length < 64 || bytes.length > ICON_MAX_BYTES) return;
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x00, 0x00, 0x01, 0x00)) return 'image/x-icon';
}

/**
 * The icons a page declares, best first: a touch icon, then the largest
 * declared icon, then the site's favicon. HTTPS on the provider's own site
 * or a subdomain of it only.
 */
export function iconCandidates(html: string, pageUrl: string) {
  const page = new URL(pageUrl);
  const site = page.hostname.replace(/^www\./, '');
  const $ = load(html);
  const found: { url: string; rank: number }[] = [];
  for (const el of $('link[rel][href]').toArray()) {
    const rel = ($(el).attr('rel') ?? '').toLowerCase().split(/\s+/);
    const touch = rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed');
    if (!touch && !rel.includes('icon')) continue;
    const href = $(el).attr('href')!.trim();
    if (/\.svg(?:[?#]|$)/i.test(href) || ($(el).attr('type') ?? '').includes('svg')) continue;
    const size = Math.max(0, ...($(el).attr('sizes') ?? '').split(/\s+/).map((s) => Number(s.split(/x/i)[0]) || 0));
    let url: URL;
    try {
      url = new URL(href, page);
    } catch {
      continue;
    }
    found.push({ url: url.href, rank: (touch ? 1000 : 0) + Math.min(size, 512) });
  }
  found.sort((a, b) => b.rank - a.rank);
  const urls = [...found.map((item) => item.url), new URL('/favicon.ico', page).href];
  return [...new Set(urls)]
    .filter((href) => {
      const url = new URL(href);
      const host = url.hostname.replace(/^www\./, '');
      return url.protocol === 'https:' && !url.username && (host === site || host.endsWith('.' + site));
    })
    .slice(0, 4);
}

type Reader = {
  /** The provider's home page, or nothing when it is unreachable or disallowed. */
  page: (url: string) => Promise<string | undefined>;
  image: (url: string) => Promise<Uint8Array | undefined>;
};

/**
 * Copy icons for providers with a public listing that have none on file, or
 * whose last look is over a month old. A site with no usable icon is
 * recorded so it is not asked again for a month.
 */
export async function captureProviderIcons(reader: Reader, limit: number) {
  const db = getPool();
  const { rows } = await db.query<{ id: string; url: string }>(
    `SELECT p.id, p."websiteUrl" url FROM "Provider" p LEFT JOIN "ProviderIcon" i ON i.provider=p.id
    WHERE p."archivedAt" IS NULL AND p."websiteUrl" ~ '^https://' AND NOT COALESCE(p."requiresRender",false)
      AND (i.provider IS NULL OR i.checked < now() - interval '30 days')
      AND EXISTS (SELECT FROM "Camp" c WHERE c."providerId"=p.id AND ${ACTIVE_CAMP_SQL}
        AND c."directoryStatus"='PUBLISHED' AND ${NAMED_CAMP_SQL})
    ORDER BY i.checked ASC NULLS FIRST, p.id LIMIT $1`,
    [limit],
  );
  const counts = { checked: 0, saved: 0, none: 0, unreachable: 0 };
  for (const provider of rows) {
    counts.checked++;
    let icon: { bytes: Uint8Array; type: string; source: string } | undefined;
    const html = await reader.page(provider.url).catch(() => undefined);
    if (html === undefined) counts.unreachable++;
    else
      for (const source of iconCandidates(html, provider.url)) {
        const bytes = await reader.image(source).catch(() => undefined);
        const type = bytes && iconType(bytes);
        if (bytes && type) {
          icon = { bytes, type, source };
          break;
        }
      }
    if (icon) counts.saved++;
    else if (html !== undefined) counts.none++;
    // An unreachable site keeps the icon it already had.
    await db.query(
      `INSERT INTO "ProviderIcon"(provider,image,type,digest,source,checked) VALUES ($1,$2,$3,$4,$5,now())
      ON CONFLICT (provider) DO UPDATE SET checked=now(),
        image=CASE WHEN $6 THEN "ProviderIcon".image ELSE excluded.image END,
        type=CASE WHEN $6 THEN "ProviderIcon".type ELSE excluded.type END,
        digest=CASE WHEN $6 THEN "ProviderIcon".digest ELSE excluded.digest END,
        source=CASE WHEN $6 THEN "ProviderIcon".source ELSE excluded.source END`,
      [
        provider.id,
        icon ? Buffer.from(icon.bytes) : null,
        icon?.type ?? null,
        icon ? createHash('sha256').update(icon.bytes).digest('hex') : null,
        icon?.source ?? null,
        html === undefined,
      ],
    );
  }
  return counts;
}

/** The stored icon of a provider that still has a public listing. */
export async function providerIcon(id: string) {
  const { rows } = await getPool().query<{ image: Buffer; type: string; digest: string }>(
    `SELECT i.image, i.type, i.digest FROM "ProviderIcon" i JOIN "Provider" p ON p.id=i.provider
    WHERE i.provider=$1 AND i.image IS NOT NULL AND p."archivedAt" IS NULL
      AND EXISTS (SELECT FROM "Camp" c WHERE c."providerId"=p.id AND ${ACTIVE_CAMP_SQL}
        AND c."directoryStatus"='PUBLISHED' AND ${NAMED_CAMP_SQL})`,
    [id],
  );
  return rows[0];
}
