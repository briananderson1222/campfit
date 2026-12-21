import denver2027 from '@/data/venue-repairs/denver-2027.json';
import locations2027 from '@/data/venue-repairs/locations-2027.json';
import { zipState } from '@/lib/geo/nearby';
import { areas, pilots, stateOf } from '@/lib/communities';
import { normalizeDomain, normalizeName } from '@/lib/ingestion/discovery/dedupe';
import { addressIssues, embeddedPlace, type VenueRecord } from '@/lib/venue-address';
import { pendingVenue, streetAddress } from '@/lib/venue';

// Read-only venue and provider context for catalog checks. Pure functions
// over saved rows: no network, no model, no write. A note explains why a
// finding is still open and links to where staff decide it.

export type NoteIcon = 'held' | 'edit' | 'proposal' | 'lead' | 'provider' | 'flag' | 'history' | 'release';
export type FindingNote = { icon: NoteIcon; text: string; href?: string; /** Blocks an automatic release. */ held?: boolean };
export type FieldCompare = { field: string; current: string; proposed: string };

/** Fields a venue correction writes. */
export const LOCATION_FIELDS = ['address', 'city', 'state', 'zip'] as const;
const located = new Set<string>(LOCATION_FIELDS);

/** Address checks staff can fix from the record. A pending venue is reported on its own. */
export function addressGaps(row: VenueRecord & { description?: string | null }): string[] {
  if (row.type === 'VIRTUAL') return [];
  if (pendingVenue(row.name, row.description ?? row.venueNote ?? null, row.address ?? null)) return [];
  const gaps = addressIssues(row)
    .filter((i) => i.group === 'missing' || i.group === 'name' || i.group === 'conflict')
    .map((i) => i.label);
  const address = row.address?.trim() ?? '';
  if (streetAddress(address)) {
    const inside = embeddedPlace(address);
    if (!row.state?.trim() && !inside?.state) gaps.push('State missing');
    if (!row.zip?.trim() && !inside?.zip) gaps.push('ZIP missing');
  }
  return gaps;
}

export type TrackedRepair = {
  slug: string;
  url: string;
  city: string;
  expectedAddress: string;
  address: string;
  state: string;
  zip: string;
  source: string;
};
export type TrackedRelease = {
  release: string;
  community: string;
  /** The change-log author the release writes as. */
  actor: string;
  checkedOn: string;
  attribution: string;
  repairs: readonly TrackedRepair[];
};

/** The change-log author of every reviewed venue release, so one release never reads another's writes as staff edits. */
export const VENUE_RELEASE_ACTOR = 'campfit-venue-repairs-2027';

/**
 * Reviewed venue corrections kept in the repository, each with its own
 * release marker, applied in this order. The Denver release came first; later
 * checks for any community are batches in locations-2027.json. A later batch
 * never replaces a street address, only fills a missing venue, state or ZIP.
 */
export const trackedVenueReleases: readonly (TrackedRelease & { strict: boolean })[] = [
  { ...denver2027, community: 'denver', actor: VENUE_RELEASE_ACTOR, strict: false },
  ...locations2027.map((batch) => ({ ...batch, actor: VENUE_RELEASE_ACTOR, strict: true })),
];

const communitySlugs = new Set<string>([...areas.map((a) => a.slug), ...pilots.map((p) => p.slug)]);
function https(v: unknown) {
  if (typeof v !== 'string' || !/^https:\/\/[^\s]+$/.test(v)) return false;
  try {
    const url = new URL(v);
    return !url.username && !url.password && !!url.hostname;
  } catch { return false; }
}
const filled = (v: unknown) => typeof v === 'string' && !!v.trim() && v === v.trim();
const day = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v + 'T00:00:00Z').toISOString().startsWith(v);

/**
 * What is wrong with the tracked releases, as one line each; empty when every
 * batch is complete and consistent. The release refuses to write anything
 * while a problem remains.
 */
export function venueReleaseProblems(releases: readonly (TrackedRelease & { strict?: boolean })[] = trackedVenueReleases): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  const slugs = new Map<string, string>();
  for (const [i, b] of releases.entries()) {
    const at = (b && typeof b.release === 'string' && b.release) || 'batch ' + (i + 1);
    const bad = (what: string) => problems.push(at + ': ' + what);
    if (!b || typeof b !== 'object') { bad('not an object'); continue; }
    if (typeof b.release !== 'string' || !/^venue-repairs-2027-[a-z0-9-]+$/.test(b.release)) bad('release must be venue-repairs-2027-…');
    else if (names.has(b.release)) bad('release repeated');
    else names.add(b.release);
    if (!communitySlugs.has(b.community)) bad('unknown community ' + String(b.community));
    if (!day(b.checkedOn)) bad('checkedOn must be YYYY-MM-DD');
    if (!filled(b.attribution)) bad('attribution missing');
    if (!Array.isArray(b.repairs) || !b.repairs.length) { bad('no repairs'); continue; }
    const state = stateOf(b.community).abbr;
    for (const r of b.repairs) {
      const of = (what: string) => bad((r && typeof r.slug === 'string' ? r.slug : '?') + ' ' + what);
      if (!r || typeof r !== 'object' || !filled(r.slug)) { bad('repair without slug'); continue; }
      if (slugs.has(r.slug)) of('also in ' + slugs.get(r.slug));
      slugs.set(r.slug, at);
      if (!https(r.url)) of('url must be https');
      if (!https(r.source)) of('source must be https');
      if (!filled(r.city)) of('city missing');
      if (typeof r.expectedAddress !== 'string') of('expectedAddress must be a string');
      if (!filled(r.address)) of('address missing');
      if (r.state !== state) of('state must be ' + state);
      if (typeof r.zip !== 'string' || !/^\d{5}$/.test(r.zip)) of('zip must be 5 digits');
      else if (r.state === state && zipState(r.zip) !== state) of('ZIP must be in ' + state);
      if (!filled(r.address)) continue;
      if (b.strict !== false && !streetAddress(r.address)) of('street address required');
      const inside = embeddedPlace(r.address);
      if (inside?.state && inside.state !== r.state) of('address names state ' + inside.state);
      if (inside?.zip && inside.zip !== r.zip) of('address names ZIP ' + inside.zip);
      if (inside?.city && typeof r.city === 'string' && inside.city.toLowerCase() !== r.city.toLowerCase()) of('address names city ' + inside.city);
      if (b.strict !== false && typeof r.expectedAddress === 'string' && streetAddress(r.expectedAddress) && r.expectedAddress.trim() !== r.address)
        of('would replace the street ' + r.expectedAddress.trim());
    }
  }
  return problems;
}

export type CorrectionCamp = {
  id: string;
  slug: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  websiteUrl: string | null;
  /** Pending change reviews and the fields each names. */
  pending: { id: string; fields: string[] }[];
  /** Change-log rows: location fields at any time, other fields since the check. */
  edits: { field: string; at: string; proposal: string | null; release: boolean }[];
  /** Open provider listing access on the camp. */
  access?: boolean;
  /** An open review flag on the camp. */
  flagged?: boolean;
};

const text = (v: string | null | undefined) => v?.trim() ?? '';

/**
 * Why a reviewed correction still differs from the listing, or undefined
 * when the listing already holds the corrected venue. Mirrors the release's
 * holds so staff can see which ones still apply; it never decides anything.
 */
export function correctionReview(release: Pick<TrackedRelease, 'checkedOn'> & { applied: string | null }, r: TrackedRepair, camp: CorrectionCamp) {
  const compare: FieldCompare[] = [];
  const diff = (field: string, current: string, proposed: string) => {
    if (current !== proposed) compare.push({ field, current: current || '—', proposed });
  };
  diff('Address', text(camp.address), r.address);
  diff('State', text(camp.state), r.state);
  diff('ZIP', text(camp.zip), r.zip);
  if (!compare.length) return undefined;

  const notes: FindingNote[] = [];
  const editor = '/admin/camps/' + encodeURIComponent(camp.id);
  if (!release.applied) notes.push({ icon: 'release', text: 'Release not run yet' });
  if (text(camp.address) !== r.expectedAddress && text(camp.address) !== r.address)
    notes.push({ icon: 'held', text: 'Address changed since the check', held: true, href: editor + '#camp-address' });
  if (text(camp.city) !== r.city) notes.push({ icon: 'held', text: 'City is now ' + (text(camp.city) || 'blank'), held: true });
  if (text(camp.websiteUrl) !== r.url) notes.push({ icon: 'held', text: 'Website changed since the check', held: true });
  if (text(camp.state) && text(camp.state) !== r.state)
    notes.push({ icon: 'held', text: 'Recorded state ' + text(camp.state), held: true });
  if (text(camp.zip) && text(camp.zip) !== r.zip) notes.push({ icon: 'held', text: 'Recorded ZIP ' + text(camp.zip), held: true });
  if (camp.access) notes.push({ icon: 'held', text: 'Provider has listing access', held: true });
  if (camp.flagged) notes.push({ icon: 'flag', text: 'Open flag holds the release', held: true });
  for (const p of camp.pending) {
    const touches = p.fields.filter((f) => located.has(f));
    notes.push({
      icon: 'proposal',
      held: true,
      href: '/admin/changes/' + encodeURIComponent(p.id),
      text: touches.length ? 'Pending review changes ' + touches.join(', ') : 'Pending review of other fields',
    });
  }
  const staff = camp.edits.filter((e) => !e.release);
  const lastBy = (rows: typeof staff) => rows.reduce((a, b) => (b.at > a.at ? b : a));
  const direct = staff.filter((e) => located.has(e.field) && !e.proposal);
  if (direct.length) {
    const last = lastBy(direct);
    notes.push({ icon: 'edit', held: true, href: editor + '#camp-address', text: 'Location edited by staff · ' + last.at });
  }
  const reviewed = staff.filter((e) => located.has(e.field) && e.proposal);
  if (reviewed.length) {
    const last = lastBy(reviewed);
    notes.push({ icon: 'history', href: '/admin/changes/' + encodeURIComponent(last.proposal!), text: 'Location changed by review · ' + last.at });
  }
  const other = staff.filter((e) => !located.has(e.field) && e.at >= release.checkedOn);
  if (other.length)
    notes.push({
      icon: 'history',
      href: editor,
      text: 'Other fields edited since check · ' + [...new Set(other.map((e) => e.field))].slice(0, 3).join(', '),
    });
  if (camp.edits.some((e) => e.release)) notes.push({ icon: 'release', text: 'Release already wrote part of this' });
  return { compare, notes };
}

export type LeadRow = {
  id: string;
  name: string;
  normalizedName: string;
  domain: string | null;
  websiteUrl: string | null;
  area: string;
  status: string;
  reviewed: string | null;
  approvedProviderId: string | null;
  possibleDuplicateOfProviderId: string | null;
};
export type ProviderRow = { id: string; name: string; websiteUrl: string | null; domain: string | null };
export type FlagRow = { id: string; entity: string; opened: string; comment: string };

/** The flag's note questions where the camp meets. Links in the note don't count. */
export const flagAboutVenue = (comment: string) =>
  /\b(?:address(?:es)?|locations?(?!-| pages?\b)|venues?|zip|city|campus(?:es)?|building|moved|moving|relocat\w*)\b/i.test(comment.replace(/https?:\/\/\S+/g, ' '));

const lower = (s: string) => s.toLowerCase();

/** The lead keys a camp can share with a provider lead in its own community. */
export function leadKeys(camp: { websiteUrl: string | null; organizationName: string | null; name: string }) {
  return {
    domain: normalizeDomain(camp.websiteUrl),
    names: [camp.organizationName, camp.name].map((n) => normalizeName(n ?? '')).filter((n) => n.length >= 3),
  };
}

/**
 * What to read before creating a provider for an unlinked camp: existing
 * leads with the same website or name and their decisions, providers that
 * already use the website, and open flags.
 */
export function providerContext(
  camp: { area: string; websiteUrl: string | null; organizationName: string | null; name: string },
  leads: readonly LeadRow[],
  providers: readonly ProviderRow[],
  offered: boolean,
): FindingNote[] {
  const { domain, names } = leadKeys(camp);
  const notes: FindingNote[] = [];
  const area = encodeURIComponent(camp.area);
  const matching = leads.filter(
    (l) => l.area === camp.area && ((domain && normalizeDomain(l.websiteUrl) === domain) || (domain && l.domain === domain) || names.includes(l.normalizedName)),
  );
  for (const lead of matching.slice(0, 3)) {
    const q = encodeURIComponent(lead.name);
    if (lead.status === 'PENDING')
      notes.push({ icon: 'lead', text: 'Lead “' + lead.name + '” awaiting review', href: `/admin/drafts?tab=leads&community=${area}&q=${q}` });
    else
      notes.push({
        icon: 'history',
        text: 'Lead “' + lead.name + '” ' + lower(lead.status) + (lead.reviewed ? ' · ' + lead.reviewed : ''),
        href: `/admin/drafts?tab=history&community=${area}&q=${q}`,
      });
    const known = lead.approvedProviderId ?? lead.possibleDuplicateOfProviderId;
    if (known && providers.some((p) => p.id === known))
      notes.push({
        icon: 'provider',
        text: (lead.approvedProviderId ? 'Approved as ' : 'Possible duplicate of ') + providers.find((p) => p.id === known)!.name,
        href: '/admin/providers/' + encodeURIComponent(known),
      });
  }
  // The one-click fix already names a unique match; otherwise list who shares the site.
  if (!offered && domain) {
    const shared = providers.filter((p) => normalizeDomain(p.websiteUrl) === domain || p.domain?.replace(/^www\./, '').toLowerCase() === domain);
    for (const p of shared.slice(0, 3))
      if (!notes.some((n) => n.href === '/admin/providers/' + encodeURIComponent(p.id)))
        notes.push({ icon: 'provider', text: p.name + ' uses ' + domain, href: '/admin/providers/' + encodeURIComponent(p.id) });
  }
  return notes;
}

const excerpt = (comment: string) => {
  const text = comment.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 140 ? text.slice(0, 139).trimEnd() + '…' : text;
};

/** Open review flags on a camp with what each says, linked to the flag queue. */
export function flagNotes(flags: readonly FlagRow[]): FindingNote[] {
  return flags.slice(0, 3).map((f) => ({ icon: 'flag', text: ['Flag', f.opened, excerpt(f.comment)].filter(Boolean).join(' · '), href: '/admin/flags?flag=' + encodeURIComponent(f.id) }));
}
