import type { Pool, PoolClient } from 'pg';
import { parseAnySnapshotSourceRef, type Snapshot } from '@kontourai/traverse/fetch';
import { stateFor } from '@/lib/communities';
import { getPool } from '@/lib/db';
import { zipState } from '@/lib/geo/nearby';
import { getReviewSnapshot, type CaptureStore } from '@/lib/ingestion/review-snapshot';
import { isSnapshotIntact } from '@/lib/ingestion/snapshot-integrity';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import { addressPlaceholder } from '@/lib/venue';

// A venue hint read from the one full page CampFit already saved for a public
// listing's current program URL. Run only on a staff click. No crawl, no
// model, no write and no provider page visit: it reads one immutable capture,
// checks its identity and hash, and returns a compact venue in the listing's
// own city and state, or why there is none. Never the page or an excerpt.

export type VenueSnapshotResult =
  | { status: 'found'; venue: string; source: string; checked: string }
  | { status: 'unavailable' | 'ambiguous' | 'none' };

type Queryable = Pick<Pool | PoolClient, 'query'>;

/** The listing the capture must belong to. */
export type SnapshotTarget = { city: string; state: string };

/** Captures older than this, or taken before the listing's city or website last changed, are stale. */
export const MAX_SNAPSHOT_DAYS = 548;
const MAX_BODY = 2_000_000;
const MAX_VENUE = 160;

const STATES: Record<string, string> = { co: 'CO', colo: 'CO', colorado: 'CO', nm: 'NM', 'new mexico': 'NM', tx: 'TX', tex: 'TX', texas: 'TX' };
const COUNTRY = /^(?:usa|us|u\.s\.a?\.?|united states(?: of america)?)$/i;
const OFFICE = /\b(?:office|offices|headquarters|hq|mailing|mail (?:to|checks|payments)|billing|administrative|corporate|remit|registrar)\b|\bp\.?\s*o\.?\s+box\b/i;
const FORMER = /\b(?:formerly|previously|used to be|moved from|no longer|last (?:year|summer|season)|past (?:years?|summers?|seasons?))\b/i;
/** "Location: X", "Camp venue – X", or a bare "Location" heading before X. */
const LABEL = /^(?:(?:camp|program|summer)\s+)?(locations?|venues?|where)\s*(?:[:–—-]\s*(.*)|$)/i;

const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cityKey = (v: string) => key(v).replace(/\s/g, '').replace(/^(?:saint|st)/, 'st').replace(/^(?:mount|mt)/, 'mt');

function decode(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|nbsp|quot|apos|lt|gt|#39);/gi, (_, e: string) => {
    const lower = e.toLowerCase();
    if (lower[0] === '#') {
      const code = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      return code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return ({ amp: '&', nbsp: ' ', quot: '"', apos: "'", lt: '<', gt: '>' } as Record<string, string>)[lower] ?? ' ';
  });
}

/** The `q` (or `query`) of a Google Maps URL, or undefined for anything else. */
export function mapsQuery(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(decode(raw.trim()), 'https://invalid.example');
  } catch {
    return;
  }
  const host = url.hostname.toLowerCase();
  const google = /^(?:www\.|maps\.)?google\.com$/.test(host);
  if (!google || (host !== 'maps.google.com' && !url.pathname.startsWith('/maps'))) return;
  const q = url.searchParams.get('q') ?? url.searchParams.get('query');
  return q ? clean(q) || undefined : undefined;
}

/** Visible text, one block per line, with scripts and styles removed. */
function pageLines(html: string) {
  return html
    .replace(/<(?:br|hr)\b[^>]*>|<\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|dt|dd|section|article|header|footer|address|table|main|aside|nav)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .split('\n')
    .map((line) => clean(decode(line)))
    .filter(Boolean);
}

type Place = { name: string[]; city: string; state: string; zip?: string };

/** "Cook Park, Denver, CO, USA" or "Park, 4501 E 1st Ave, Denver, CO 80220". */
export function parsePlace(value: string): Place | undefined {
  const parts = value.split(',').map(clean).filter(Boolean);
  if (parts.length && COUNTRY.test(parts[parts.length - 1])) parts.pop();
  if (parts.length < 2) return;
  const tail = parts.pop()!.match(/^([A-Za-z][A-Za-z .]*?)\.?(?:\s+(\d{5})(?:-\d{4})?)?$/);
  const state = tail && STATES[tail[1].toLowerCase().replace(/\./g, '').trim()];
  if (!state) return;
  const city = parts.pop()!;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(city)) return;
  return { name: parts, city, state, ...(tail[2] ? { zip: tail[2] } : {}) };
}

type Reading = { kind: 'venue'; place: Place } | { kind: 'conflict' | 'several' | 'skip' };

function readCandidate(value: string, target: SnapshotTarget, year: number): Reading {
  if (OFFICE.test(value)) return { kind: 'skip' };
  if (FORMER.test(value) || [...value.matchAll(/\b(20\d\d)\b/g)].some((y) => +y[1] < year)) return { kind: 'skip' };
  const placeholder = addressPlaceholder(value);
  if (placeholder === 'multiple') return { kind: 'several' };
  if (placeholder) return { kind: 'skip' };
  const place = parsePlace(value);
  if (!place) return { kind: 'skip' };
  if (cityKey(place.city) !== cityKey(target.city) || place.state !== target.state) return { kind: 'conflict' };
  if (place.zip && zipState(place.zip) !== place.state) return { kind: 'conflict' };
  if (!place.name.length) return { kind: 'skip' };
  return { kind: 'venue', place };
}

/**
 * The single venue a saved page names for `target`: an embedded Google map
 * place or a "Location:" line. Several venues, a "locations" list, or a venue
 * in another city or state makes it ambiguous. Mailing and office addresses,
 * past seasons and unparseable text are ignored.
 */
export function findSnapshotVenue(html: string, target: SnapshotTarget, year: number):
  | { status: 'found'; venue: string }
  | { status: 'ambiguous' | 'none' } {
  // A truncated page could hide a second location. Ignore non-visible map markup too.
  if (html.length > MAX_BODY) return { status: 'none' };
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|footer)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const values: string[] = [];
  for (const m of body.matchAll(/\b(?:src|href|data-src)\s*=\s*(?:"([^"]{1,2000})"|'([^']{1,2000})')/gi)) {
    const q = mapsQuery(m[1] ?? m[2]);
    if (q) values.push(q);
  }
  const lines = pageLines(body);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LABEL);
    if (!m) continue;
    const plural = /s$/i.test(m[1]) && !/^where$/i.test(m[1]);
    const value = m[2]?.trim();
    // "Locations: A, B" lists several sites. A bare "Locations" is a menu link.
    if (plural) {
      if (value !== undefined) return { status: 'ambiguous' };
      continue;
    }
    const next = value || lines[i + 1];
    if (next) values.push(next);
  }

  const venues = new Map<string, Place>();
  for (const value of values) {
    const r = readCandidate(value, target, year);
    if (r.kind === 'conflict' || r.kind === 'several') return { status: 'ambiguous' };
    if (r.kind !== 'venue') continue;
    // A map with the street and a line with the name alone are the same venue.
    const id = key(r.place.name[0]) + '|' + cityKey(r.place.city);
    const seen = venues.get(id);
    if (seen && ((seen.zip && r.place.zip && seen.zip !== r.place.zip) ||
      seen.name.some((part, i) => r.place.name[i] && key(part) !== key(r.place.name[i])))) return { status: 'ambiguous' };
    if (!seen || r.place.name.length > seen.name.length || (!seen.zip && r.place.zip)) venues.set(id, r.place);
  }
  if (venues.size > 1) return { status: 'ambiguous' };
  const [place] = venues.values();
  if (!place) return { status: 'none' };
  const venue = [...place.name, target.city.trim(), place.state + (place.zip ? ' ' + place.zip : '')].join(', ');
  return venue.length > MAX_VENUE ? { status: 'none' } : { status: 'found', venue };
}

type CampRow = { id: string; area: string; websiteUrl: string | null; city: string | null; movedAt: string | null };
type CaptureRow = { ref: string; hash: string };

const isProgramUrl = (v: string | null): v is string => {
  try {
    const u = new URL(v ?? '');
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
};

/**
 * Read the venue from the one most recent saved page of `campId`'s current
 * program URL. `area` is the community the caller was authorized for; a listing
 * outside it, unpublished or merged is unavailable.
 */
export async function loadVenueSnapshot(
  campId: string,
  area: string,
  deps: { db?: Queryable; store?: CaptureStore; now?: Date } = {},
): Promise<VenueSnapshotResult> {
  const db = deps.db ?? getPool();
  const now = deps.now ?? new Date();
  try {
    const { rows } = await db.query<CampRow>(
      `SELECT c.id, c."communitySlug" area, c."websiteUrl", c.city,
         (SELECT to_char(max(l."changedAt") AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM "CampChangeLog" l
           WHERE l."campId"=c.id AND l."fieldName" IN ('city','websiteUrl')) "movedAt"
       FROM "Camp" c WHERE c.id=$1 AND c."communitySlug"=$2 AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}`,
      [campId, area],
    );
    const camp = rows[0];
    if (!camp || camp.area !== area || !isProgramUrl(camp.websiteUrl) || !camp.city?.trim()) return { status: 'unavailable' };
    const { rows: captures } = await db.query<CaptureRow>(
      `SELECT p."snapshotRef" ref, p."snapshotBodyHash" hash FROM "CampChangeProposal" p
       WHERE p."campId"=$1 AND p.status IN ('PENDING','APPROVED') AND p."createdAt" <= $3::timestamptz AND p."sourceUrl"=$2
         AND p."snapshotRef" IS NOT NULL AND p."snapshotBodyHash" IS NOT NULL
         AND p."createdAt" > $3::timestamptz - make_interval(days => $4)
       ORDER BY p."createdAt" DESC, p.id DESC LIMIT 1`,
      [camp.id, camp.websiteUrl, now.toISOString(), MAX_SNAPSHOT_DAYS],
    );
    const capture = captures[0];
    if (!capture) return { status: 'unavailable' };
    const ref = parseAnySnapshotSourceRef(capture.ref);
    if (!ref || !/^[a-f0-9]{64}$/.test(ref.bodyHash) || ref.bodyHash !== capture.hash || ref.url !== camp.websiteUrl) {
      return { status: 'unavailable' };
    }
    const snapshot: Snapshot | undefined = await getReviewSnapshot(deps.store ?? createCampfitSnapshotStore(), ref);
    if (!snapshot
      || snapshot.sourceId !== ref.sourceId || snapshot.url !== camp.websiteUrl || snapshot.fetchedAt !== ref.fetchedAt
      || snapshot.bodyHash !== capture.hash || snapshot.bodyBytes !== undefined
      || (snapshot.contentType !== 'html' && snapshot.contentType !== 'text') || !isSnapshotIntact(snapshot)) {
      return { status: 'unavailable' };
    }
    const fetched = new Date(snapshot.fetchedAt);
    const age = now.getTime() - fetched.getTime();
    if (Number.isNaN(age) || age < 0 || age > MAX_SNAPSHOT_DAYS * 864e5) return { status: 'unavailable' };
    if (camp.movedAt && fetched.getTime() < new Date(camp.movedAt).getTime()) return { status: 'unavailable' };

    const found = findSnapshotVenue(snapshot.body, { city: camp.city, state: stateFor(camp.area) }, summerYear(now));
    if (found.status !== 'found') return found;
    return { status: 'found', venue: found.venue, source: camp.websiteUrl, checked: snapshot.fetchedAt.slice(0, 10) };
  } catch {
    return { status: 'unavailable' };
  }
}
