import denver2027 from '@/data/venue-repairs/denver-2027.json';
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

/** Reviewed venue corrections kept in the repository, with their release marker. */
export const trackedVenueReleases: readonly TrackedRelease[] = [
  { ...denver2027, community: 'denver', actor: 'campfit-venue-repairs-2027' },
];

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
export type FlagRow = { id: string; entity: string; opened: string };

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

/** Open review flags on a camp, linked to the flag queue. */
export function flagNotes(flags: readonly FlagRow[]): FindingNote[] {
  return flags.slice(0, 3).map((f) => ({ icon: 'flag', text: 'Open flag · ' + f.opened, href: '/admin/flags?flag=' + encodeURIComponent(f.id) }));
}
