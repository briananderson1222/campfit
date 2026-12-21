import type { Pool, PoolClient } from 'pg';
import { stateFor } from '@/lib/communities';
import { zipState } from '@/lib/geo/nearby';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { summerYear } from '@/lib/types';
import { addressPlaceholder, pendingVenue, streetAddress } from '@/lib/venue';
import { addressIssues, embeddedPlace } from '@/lib/venue-address';
import { trackedVenueReleases } from './catalog-venues';
import { CAMP_SCALAR_VALID_DAYS } from './verification-policy';
import { parseDomain } from './onboarding-validation';

// Venue details staff can reuse from what CampFit already holds: another
// public listing in the same community and city whose address was verified
// from a source, or an excerpt already stored from the listing's own provider
// page. No model, no network read, no write, and no stored text leaves this
// module: a hint carries the parsed address, the source and a short label.

export type VenueHint = {
  address: string;
  state: string;
  zip: string;
  /** Where staff can check it: the verified listing's admin page, or the captured page URL. */
  source: string;
  label: string;
  kind: 'shared' | 'capture';
};

type FillField = 'address' | 'state' | 'zip';
export type FillEvidence = { icon: 'community' | 'organization' | 'website'; text: string };

/** A hint with what a one-click fill would write. `manual` explains why it has none. */
export type VenueFill = VenueHint & {
  city: string;
  fields: Array<[FillField, string]>;
  manual?: string;
  evidence: FillEvidence[];
  /** Everything the hint rests on. A change to any of it changes the fix version. */
  basis: unknown[];
};

type Queryable = Pick<Pool | PoolClient, 'query'>;

export type HintTarget = {
  id: string;
  slug: string;
  name: string;
  area: string;
  providerId: string | null;
  websiteUrl: string | null;
  city: string | null;
  neighborhood: string | null;
  address: string | null;
  state: string | null;
  zip: string | null;
  type: string | null;
  description: string | null;
  flagged: boolean;
  /** Direct (non-review) edits of address, state or ZIP, including releases. */
  edited: boolean;
  /** A pending review names a location field or the website. */
  pending: boolean;
  /** Last change of city or website, ISO. A capture before it is dated. */
  movedAt: string | null;
};

export type HintDonor = {
  id: string;
  name: string;
  area: string;
  providerId: string | null;
  city: string | null;
  neighborhood: string | null;
  address: string | null;
  state: string | null;
  zip: string | null;
  type: string | null;
  updatedAt: string;
  /** Latest verification status of each field claim. */
  addressStatus: string | null;
  stateStatus: string | null;
  zipStatus: string | null;
  verifiedAt: string | null;
};

export type HintCapture = {
  id: string;
  field: string;
  text: string | null;
  url: string | null;
  at: string | null;
  origin: string;
};

const text = (v: string | null | undefined) => v?.trim() ?? '';
const STATES: Record<string, string> = { co: 'CO', colorado: 'CO', nm: 'NM', 'new mexico': 'NM', tx: 'TX', texas: 'TX' };
const stateCode = (v: string | null | undefined) => {
  const key = text(v).toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
  return key ? STATES[key] ?? (/^[a-z]{2}$/.test(key) ? key.toUpperCase() : undefined) : undefined;
};
const cityKey = (v: string | null | undefined) =>
  text(v).toLowerCase().replace(/[^a-z]/g, '').replace(/^(?:saint|st)/, 'st').replace(/^(?:mount|mt)/, 'mt');
const zip5 = (v: string | null | undefined) => text(v).match(/^(\d{5})(?:-\d{4})?$/)?.[1];

const WORDS: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', boulevard: 'blvd', road: 'rd', drive: 'dr', lane: 'ln', parkway: 'pkwy',
  pky: 'pkwy', court: 'ct', place: 'pl', circle: 'cir', highway: 'hwy', trail: 'trl', terrace: 'ter', square: 'sq',
  north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
};
const PLACE_TAIL = /,\s*(?:[A-Za-z][A-Za-z .'-]*,\s*)?(?:CO|Colo|Colorado|N\.?\s?M|New\s+Mexico|Tex|Texas|TX)\.?(?:\s+\d{5}(?:-\d{4})?)?\s*$|,\s*\d{5}(?:-\d{4})?\s*$/i;

/** A street address compared without case, punctuation, suffix spelling or a trailing city, state and ZIP. */
export function streetKey(address: string | null | undefined) {
  const value = text(address).replace(/[).\s]+$/, '').replace(PLACE_TAIL, '');
  return value
    .toLowerCase()
    .replace(/[.,#]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => WORDS[w] ?? w)
    .join(' ');
}

/** The venue name before the street, as in "Denver Art Museum, 100 W 14th Ave Pkwy". */
const venueKey = (v: string | null | undefined) => text(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const GENERIC_VENUE = /^(?:the )?(?:main )?(?:campus|school|park|center|centre|studio|office|gym|church|library|building|site|location)$/;
function namedStreet(address: string | null | undefined) {
  const m = text(address).match(/^([^,\d][^,]{4,80}),\s*(\d.+)$/);
  return m && streetAddress(m[2]) ? { name: venueKey(m[1]), street: m[2] } : undefined;
}

const SUFFIX =
  '(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Ln|Lane|Way|Pkwy|Parkway|Ct|Court|Pl|Place|Cir|Circle|Hwy|Highway|Trl|Trail|Ter|Terrace|Loop|Sq|Square)';
const ADDRESS_IN_TEXT = new RegExp(
  '\\b(\\d{1,6}[A-Za-z]?\\s+(?:(?:[NSEW]|North|South|East|West)\\.?\\s+)?(?:(?!\\d+\\s)[A-Za-z0-9\'.-]+\\s+){0,4}?' + SUFFIX +
    '\\.?(?:\\s+(?:NE|NW|SE|SW|N|S|E|W)\\b\\.?)?)' +
    '((?:\\s*,?\\s*(?:Suite|Ste\\.?|Unit|Room|Rm\\.?|#)\\s*[A-Za-z0-9-]+)?)' +
    '\\s*,\\s*([A-Za-z][A-Za-z .\'-]{1,30}?)\\s*,\\s*(CO|Colorado|NM|New Mexico|TX|Texas)\\.?\\s+(\\d{5})(?:-\\d{4})?\\b',
  'gi',
);
const OFFICE = /\b(?:office|offices|headquarters|hq|mailing|mail (?:to|checks|payments)|p\.?\s?o\.?\s+box|billing|administrative|corporate|remit|registrar)\b/i;
const SEVERAL = /\b(?:locations|sites|campuses|branches)\b|\b(?:multiple|several|various|two|three|four)\s+(?:locations?|sites?|venues?)\b/i;
const FORMER = /\b(?:formerly|previously|used to be|moved from|no longer|last (?:year|summer|season)|past (?:years?|summers?|seasons?))\b/i;
const TENTATIVE =
  /\b(?:tentative(?:ly)?|tbd|tba|to be (?:confirmed|determined|announced)|subject to change|pending|anticipated|expected to|proposed|may (?:be|move|change)|likely|temporar(?:y|ily))\b/i;
/** Location fields whose stored excerpts can state a venue. Other fields often name trips or offices. */
export const CAPTURE_FIELDS = ['address', 'city', 'state', 'zip', 'neighborhood'] as const;
const MAX_CAPTURE_DAYS = 548;
export const LOCATION_PENDING = ['address', 'city', 'state', 'zip', 'neighborhood', 'websiteUrl'] as const;

export type CaptureReading =
  | { ok: true; street: string; city: string; state: string; zip: string; manual?: string }
  | { ok: false; reason: 'none' | 'several' | 'office' | 'dated' | 'host' | 'conflict' };
/** A stored excerpt that disagrees with the listing or names several sites blocks every hint. */
const BLOCKING = new Set(['several', 'conflict']);

const host = (url: string | null | undefined) => parseDomain(url ?? null);

/**
 * Read one stored excerpt as a venue for `target`. Exactly one complete street
 * address, in the listing's city and directory state, on the listing's own
 * website, captured after its city and website last changed.
 */
export function readCapture(capture: HintCapture, target: HintTarget, year: number, now = new Date()): CaptureReading {
  const body = text(capture.text);
  const matches = [...body.matchAll(ADDRESS_IN_TEXT)];
  if (!matches.length) return { ok: false, reason: 'none' };
  const distinct = new Set(matches.map((m) => [streetKey(m[1]), venueKey(m[2]), cityKey(m[3]), stateCode(m[4]), m[5]].join('|')));
  if (distinct.size > 1 || SEVERAL.test(body)) return { ok: false, reason: 'several' };
  if (OFFICE.test(body)) return { ok: false, reason: 'office' };
  const at = capture.at ? new Date(capture.at) : undefined;
  if (!at || Number.isNaN(at.getTime()) || at > now || now.getTime() - at.getTime() > MAX_CAPTURE_DAYS * 864e5) return { ok: false, reason: 'dated' };
  if (target.movedAt && at.getTime() < new Date(target.movedAt).getTime()) return { ok: false, reason: 'dated' };
  // A house number such as 2020 is not a season.
  const rest = matches.reduce((s, m) => s.replace(m[0], ' '), body);
  if (FORMER.test(body) || [...rest.matchAll(/\b(20\d\d)\b/g)].some((y) => +y[1] < year)) return { ok: false, reason: 'dated' };
  if (streetAddress(rest)) return { ok: false, reason: 'several' };
  const site = host(target.websiteUrl);
  if (!site || host(capture.url) !== site) return { ok: false, reason: 'host' };
  const program = new URL(target.websiteUrl!);
  const source = new URL(capture.url!);
  if ([program, source].some(u => !/^https?:$/.test(u.protocol) || u.username || u.password) ||
      program.port !== source.port || program.pathname !== source.pathname || program.search !== source.search || program.hash !== source.hash)
    return { ok: false, reason: 'host' };
  const [, street, suite, city, st, zip] = matches[0];
  const state = stateCode(st)!;
  if (cityKey(city) !== cityKey(target.city) || state !== stateFor(target.area) || zipState(zip) !== state) return { ok: false, reason: 'conflict' };
  const issues = addressIssues({ name: target.name, community: target.area, city: target.city, address: street.trim(), state, zip });
  if (issues.some((i) => i.group === 'conflict' || i.group === 'city')) return { ok: false, reason: 'conflict' };
  const manual = TENTATIVE.test(body) ? 'Provider page calls it tentative'
    : suite.trim() ? 'Confirm the suite or unit'
    : now.getTime() - at.getTime() >= CAMP_SCALAR_VALID_DAYS * 864e5 ? 'Check the older source'
    : undefined;
  return { ok: true, street: street.trim().replace(/\s+/g, ' '), city: target.city!.trim(), state, zip, ...(manual ? { manual } : {}) };
}

/** Why a listing gets no hint at all, or what it already states. */
export function targetNeed(t: HintTarget) {
  if (t.type === 'VIRTUAL' || t.flagged || t.edited || t.pending || !text(t.city)) return;
  if (pendingVenue(t.name, t.description, t.address)) return;
  const address = text(t.address);
  const placeholder = addressPlaceholder(address);
  if (placeholder) return;
  const issues = addressIssues({ ...t, community: t.area });
  if (issues.some((i) => i.group === 'conflict' || i.group === 'city')) return;
  const inside = embeddedPlace(address);
  const state = stateCode(t.state) ?? inside?.state;
  const zip = zip5(t.zip) ?? inside?.zip;
  if (text(t.zip) && !zip5(t.zip)) return;
  if (!address) return { mode: 'blank' as const, state, zip };
  if (!streetAddress(address)) return { mode: 'named' as const, state, zip };
  if (state && zip) return;
  return { mode: 'street' as const, state, zip };
}

type Proposal = Omit<VenueFill, 'kind' | 'source' | 'label' | 'evidence' | 'basis'>;

function donorVenue(d: HintDonor, area: string) {
  if (d.type === 'VIRTUAL' || d.addressStatus !== 'verified' || d.area !== area) return;
  const address = text(d.address);
  if (!streetAddress(address) || addressPlaceholder(address) || OFFICE.test(address)) return;
  if (addressIssues({ ...d, community: d.area }).length) return;
  const inside = embeddedPlace(address);
  // Copy only values the verified address states or whose own claim is verified.
  const zip = inside?.zip ?? (d.zipStatus === 'verified' ? zip5(d.zip) : undefined);
  const state = inside?.state ?? (d.stateStatus === 'verified' ? stateCode(d.state) : undefined) ??
    (zip && zipState(zip) === stateFor(area) && (inside?.zip || d.zipStatus === 'verified') ? zipState(zip) : undefined);
  if (!zip || !state || state !== stateFor(area) || zipState(zip) !== state) return;
  return { address, state, zip, street: namedStreet(address)?.street ?? address };
}

/**
 * The one hint a listing supports, or undefined when the evidence is missing,
 * ambiguous or conflicting. Pure: the loader passes saved rows.
 */
export function chooseHint(t: HintTarget, donors: readonly HintDonor[], captures: readonly HintCapture[], year: number, now = new Date()): VenueFill | undefined {
  const need = targetNeed(t);
  if (!need) return;
  const city = text(t.city);
  const address = text(t.address);
  const options: VenueFill[] = [];

  // Shared: the same street in the same city, or for a venue named without a
  // street, a listing of the same provider that names that venue. Never the provider alone.
  const sameCity = donors.filter((d) => d.id !== t.id && cityKey(d.city) === cityKey(city));
  type Match = { d: HintDonor; v: NonNullable<ReturnType<typeof donorVenue>>; by: 'street' | 'venue' };
  const shared = sameCity.flatMap((d): Match[] => {
    const v = donorVenue(d, t.area);
    if (!v) return [];
    if (need.mode === 'street' && streetKey(v.street) === streetKey(address)) return [{ d, v, by: 'street' }];
    const named = namedStreet(v.address);
    const key = venueKey(address);
    if (need.mode === 'named' && named && t.providerId && d.providerId === t.providerId && key.length >= 6 &&
        !GENERIC_VENUE.test(key) && named.name === key) return [{ d, v, by: 'venue' }];
    return [];
  });
  const sharedKeys = new Set(shared.map(({ v }) => streetKey(v.street) + '|' + v.zip + '|' + v.state));
  if (sharedKeys.size > 1) return;
  if (shared.length) {
    const { v, by } = shared[0];
    const donorsUsed = [...shared].sort((a, b) => a.d.id.localeCompare(b.d.id));
    const first = donorsUsed[0].d;
    const proposal = fill(need, v.address, v.state, v.zip, city, by === 'venue' ? 'Replaces the venue name: enter by hand' : undefined);
    if (!proposal) return;
    options.push({
      ...proposal,
      kind: 'shared',
      source: '/admin/camps/' + encodeURIComponent(first.id),
      label: 'Verified on “' + first.name + '”' + (donorsUsed.length > 1 ? ' +' + (donorsUsed.length - 1) : ''),
      evidence: [
        { icon: 'organization', text: 'Verified address on “' + first.name + '”' },
        { icon: 'community', text: city + ' · ' + (by === 'street' ? 'same street' : 'same provider and venue') },
      ],
      basis: ['shared', by, donorsUsed.map(({ d }) => [d.id, d.updatedAt, d.address, d.state, d.zip, d.verifiedAt])],
    });
  }

  // Capture: the listing's own stored excerpts agree on one venue.
  const readings = captures.filter((c) => c.id === t.id).map((c) => ({ c, r: readCapture(c, t, year, now) }));
  if (readings.some(({ r }) => !r.ok && BLOCKING.has(r.reason))) return;
  {
    const ok = readings.flatMap(({ c, r }) => (r.ok ? [{ c, r }] : []));
    const keys = new Set(ok.map(({ r }) => streetKey(r.street) + '|' + r.zip + '|' + r.state));
    if (keys.size > 1) return;
    if (ok.length) {
      const { c, r } = ok.sort((a, b) => (b.c.at ?? '').localeCompare(a.c.at ?? '') || a.c.origin.localeCompare(b.c.origin))[0];
      let manual = ok.find(({ r }) => r.manual)?.r.manual;
      if (need.mode === 'street' && streetKey(r.street) !== streetKey(address)) return;
      if (need.mode === 'named') {
        if (!ok.some(({ c }) => venueKey(c.text).includes(venueKey(address)))) return;
        manual ??= 'Replaces the venue name: enter by hand';
      }
      const site = host(c.url)!;
      const day = (c.at ?? '').slice(0, 10);
      const shown = need.mode === 'street' ? address : need.mode === 'named' ? address + ', ' + r.street : r.street;
      const proposal = fill(need, shown, r.state, r.zip, city, manual);
      if (!proposal) return;
      options.push({
        ...proposal,
        kind: 'capture',
        source: c.url!,
        label: (manual?.includes('tentative') ? 'Provider page, tentative · ' : 'Provider page · ') + day,
        evidence: [
          { icon: 'website', text: site + ' · stored ' + day },
          { icon: 'community', text: city + ' · ' + r.state + ' ' + r.zip },
        ],
        basis: ['capture', ok.map(({ c, r }) => [c.origin, c.field, c.url, c.at, r.street, r.state, r.zip, r.manual ?? null])],
      });
    }
  }
  if (options.length > 1) {
    const [a, b] = options;
    if (a.state !== b.state || a.zip !== b.zip || streetKey(namedStreet(a.address)?.street ?? a.address) !== streetKey(namedStreet(b.address)?.street ?? b.address)) return;
    // Both agree. Either one's caution (tentative, suite, replaces a name) keeps it manual.
    const manual = a.manual ?? b.manual;
    return { ...a, fields: manual ? [] : a.fields, ...(manual ? { manual } : {}), basis: [...a.basis, b.basis], evidence: [...a.evidence, b.evidence[0]] };
  }
  return options[0];
}

function fill(need: NonNullable<ReturnType<typeof targetNeed>>, address: string, state: string, zip: string, city: string, manual?: string): Proposal | undefined {
  // A value the listing already states must agree; only blanks are written.
  if ((need.state && need.state !== state) || (need.zip && need.zip !== zip)) return;
  const fields: Array<[FillField, string]> = [];
  if (need.mode === 'blank') fields.push(['address', address]);
  if (!need.state) fields.push(['state', state]);
  if (!need.zip) fields.push(['zip', zip]);
  return { address, state, zip, city, fields: manual ? [] : fields, ...(manual ? { manual } : {}) };
}

// Apply the date check to the latest event. Filtering events before ordering
// could revive an earlier verification after it was withdrawn.
const currentStatus = `CASE WHEN coalesce(e."verifiedAt", e."createdAt") > now() - interval '${CAMP_SCALAR_VALID_DAYS} days'
  AND coalesce(e."verifiedAt", e."createdAt") <= now() AND e."createdAt" <= now() THEN e.status::text END`;
const LATEST = (field: string) =>
  `(SELECT ${currentStatus} FROM "SurfaceVerificationEvent" e WHERE e."claimId"='camp.'||c.id||'.field.${field}'
     ORDER BY e."createdAt" DESC, e.id DESC LIMIT 1)`;

/**
 * Hints for the listings in `campIds` that have an address gap, keyed by
 * camp id. Bounded: three batched reads whatever the number of listings, and
 * shared candidates only from the same communities, cities and street numbers
 * or providers. With `lock`, the candidate listings are share-locked and a
 * concurrent edit aborts the check rather than hiding a conflicting donor.
 */
export async function loadVenueFills(db: Queryable, campIds: string[], lock = false, year = summerYear(new Date())): Promise<Map<string, VenueFill>> {
  const out = new Map<string, VenueFill>();
  if (!campIds.length) return out;
  const { rows: listed } = await db.query<HintTarget>(
    `SELECT c.id, c.slug, c.name, c."communitySlug" area, c."providerId", c."websiteUrl", c.city, c.neighborhood,
       c.address, c.state, c.zip, c."campType"::text type, c.description,
       EXISTS (SELECT FROM "ReviewFlag" f WHERE f."entityType"='CAMP' AND f."entityId"=c.id AND f.status='OPEN') flagged,
       EXISTS (SELECT FROM "CampChangeLog" l WHERE l."campId"=c.id AND l."proposalId" IS NULL
         AND l."fieldName" IN ('address','state','zip')) edited,
       EXISTS (SELECT FROM "CampChangeProposal" cp WHERE cp."campId"=c.id AND cp.status='PENDING'
         AND jsonb_typeof(cp."proposedChanges")='object' AND cp."proposedChanges" ?| $2::text[]) pending,
       (SELECT to_char(max(l."changedAt") AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM "CampChangeLog" l
         WHERE l."campId"=c.id AND l."fieldName" IN ('city','websiteUrl')) "movedAt"
     FROM "Camp" c WHERE c.id=ANY($1) AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL}`,
    [campIds, LOCATION_PENDING],
  );
  const tracked = new Set(trackedVenueReleases.flatMap((r) => r.repairs.map((x) => r.community + '/' + x.slug)));
  const targets = listed.filter((t) => !tracked.has(t.area + '/' + t.slug) && targetNeed(t));
  if (!targets.length) return out;
  const ids = targets.map((t) => t.id);
  const numbers = [...new Set(targets.map((t) => text(t.address).match(/\b\d{1,6}\b/)?.[0]).filter(Boolean) as string[])];
  const donors = await db.query<HintDonor>(
    `SELECT c.id, c.name, c."communitySlug" area, c."providerId", c.city, c.neighborhood, c.address, c.state, c.zip,
       c."campType"::text type, c."updatedAt"::text "updatedAt", v.status "addressStatus", v."at" "verifiedAt",
       ${LATEST('state')} "stateStatus", ${LATEST('zip')} "zipStatus"
     FROM "Camp" c
     CROSS JOIN LATERAL (SELECT ${currentStatus} status, e."createdAt" ts, coalesce(e."verifiedAt", e."createdAt")::text "at" FROM "SurfaceVerificationEvent" e
       WHERE e."claimId"='camp.'||c.id||'.field.address' ORDER BY e."createdAt" DESC, e.id DESC LIMIT 1) v
     WHERE c."communitySlug"=ANY($1) AND lower(btrim(c.city))=ANY($2) AND c.id<>ALL($3) AND c."mergedIntoId" IS NULL
       AND ${PUBLIC_CAMP_SQL} AND v.status='verified'
       AND (c."providerId"=ANY($4) OR substring(c.address from '[0-9]{1,6}')=ANY($5))
       AND NOT EXISTS (SELECT FROM "ReviewFlag" f WHERE f."entityType"='CAMP' AND f."entityId"=c.id AND f.status='OPEN')
       AND NOT EXISTS (SELECT FROM "CampChangeProposal" cp WHERE cp."campId"=c.id AND cp.status='PENDING'
         AND jsonb_typeof(cp."proposedChanges")='object' AND cp."proposedChanges" ?| $6::text[])
       -- A direct edit, release or script after the check. A reviewed change records its own claim event.
       AND NOT EXISTS (SELECT FROM "CampChangeLog" l WHERE l."campId"=c.id AND l."changedAt" > v.ts
         AND l."proposalId" IS NULL AND l."fieldName" IN ('address','city','state','zip'))
     ORDER BY c.id ${lock ? 'FOR SHARE OF c NOWAIT' : ''}`,
    [
      [...new Set(targets.map((t) => t.area))],
      [...new Set(targets.map((t) => text(t.city).toLowerCase()))],
      ids,
      [...new Set(targets.map((t) => t.providerId).filter(Boolean))],
      numbers,
      LOCATION_PENDING,
    ],
  );
  const captures = await db.query<HintCapture>(
    `SELECT x.id, x."field", x."text", x."url", x."at", x."origin" FROM (
       SELECT c.id, e.key "field", e.value->>'excerpt' "text", e.value->>'sourceUrl' "url", e.value->>'approvedAt' "at", 'approved'::text "origin"
         FROM "Camp" c CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(c."fieldSources")='object' THEN c."fieldSources" ELSE '{}'::jsonb END) e
        WHERE c.id=ANY($1) AND e.key=ANY($2) AND jsonb_typeof(e.value)='object'
       UNION ALL
       SELECT p."campId", k.key, k.value->>'excerpt', coalesce(k.value->>'sourceUrl', p."sourceUrl"),
              to_char(p."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'proposal:'||p.id
         FROM unnest($1::text[]) t(id)
         JOIN "Camp" current_camp ON current_camp.id=t.id
         CROSS JOIN LATERAL (SELECT cp.id, cp."campId", cp."sourceUrl", cp."createdAt", cp."appliedFields", cp."proposedChanges" FROM "CampChangeProposal" cp
           WHERE cp."campId"=t.id AND cp.status='APPROVED' AND cp."createdAt" > now() - interval '${MAX_CAPTURE_DAYS} days'
           ORDER BY cp."createdAt" DESC, cp.id DESC LIMIT 5) p
         CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(p."proposedChanges")='object' THEN p."proposedChanges" ELSE '{}'::jsonb END) k
        WHERE k.key=ANY($2) AND k.key=ANY(p."appliedFields") AND jsonb_typeof(k.value)='object'
          AND NOT coalesce(current_camp."fieldSources" ? k.key,false)
     ) x WHERE length(x."text") <= 2000 AND x."text" ~ '[0-9]{5}' ORDER BY x.id, x."origin", x."field"`,
    [ids, CAPTURE_FIELDS],
  );
  for (const t of targets) {
    const hint = chooseHint(t, donors.rows.filter((d) => d.area === t.area), captures.rows, year);
    if (hint) out.set(t.id, hint);
  }
  return out;
}

/** What a reviewer sees on an address finding: the parsed venue and where it came from, never stored text. */
export async function loadVenueHints(db: Queryable, campIds: string[]): Promise<Map<string, VenueHint>> {
  const fills = await loadVenueFills(db, campIds);
  return new Map([...fills].map(([id, h]) => [id, { address: h.address, state: h.state, zip: h.zip, source: h.source, label: h.label, kind: h.kind }]));
}
