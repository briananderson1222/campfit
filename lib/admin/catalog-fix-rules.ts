import { flagAboutVenue, trackedVenueReleases, LOCATION_FIELDS } from './catalog-venues';
import { streetAddress } from '@/lib/venue';
import { denverDate } from '@/lib/types';
import { datedBooking } from '@/lib/ingestion/catalog-checks';
import { isProviderDomain, isValidHttpUrl, parseDomain } from './onboarding-validation';
import type { VenueFill } from './venue-hints';

// Deterministic corrections a person can approve in one click. No model,
// no network read. Each rule offers a fix only when the saved record alone
// makes it unambiguous, and the server recomputes it on the locked record
// before writing, so nothing here changes a listing by itself.

export const GENERIC_PROVIDER =
  /^ *(docs|forms|google forms|register|registration|tickets|sign up|home|website|unknown) *$/i;

export type FixProvider = {
  id: string;
  name: string;
  websiteUrl: string | null;
  domain: string | null;
  updatedAt: string;
};

export type FixFacts = {
  id: string;
  area: string;
  updatedAt: string;
  websiteUrl: string | null;
  applicationUrl: string | null;
  organizationName: string | null;
  providerId: string | null;
  providerName: string | null;
  providerArea: string | null;
  /** Fields named by this camp's pending change reviews. */
  pending: string[];
  hasAccess?: boolean;
  venue?: {
    slug: string; city: string | null; address: string | null; state: string | null; zip: string | null;
    edited: string[];
    /** Notes on this camp's open review flags. */
    flags: string[];
  };
  /** Start years of saved sessions that have not ended. */
  upcomingYears: number[];
  /** Active, unmerged providers in the camp's community. */
  providers: FixProvider[];
  /** Venue details from a verified listing at the same place or the listing's stored provider page. */
  hint?: VenueFill;
};

export type Evidence = { icon: 'domain' | 'organization' | 'community' | 'season' | 'sessions' | 'website'; text: string };

type FixBase = { label: string; evidence: Evidence[]; basis: string; held?: string };
export type CatalogFix =
  | (FixBase & { action: 'link-provider'; providerId: string })
  | (FixBase & { action: 'clear-booking'; url: string })
  | (FixBase & { action: 'fill-venue'; fields: Array<['address' | 'state' | 'zip', string]> });

export type FixAction = CatalogFix['action'];
export const FIX_ACTIONS: readonly FixAction[] = ['link-provider', 'clear-booking', 'fill-venue'];

/** The field each fix writes. A pending review of it holds the fix. */
export const FIX_FIELD: Record<Exclude<FixAction, 'fill-venue'>, string> = {
  'link-provider': 'providerId',
  'clear-booking': 'applicationUrl',
};

/** An organization name compared without case, punctuation or legal suffix. */
export function organizationKey(name: string | null | undefined) {
  const key = (name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|inc|llc|ltd|co|corp|corporation|company|incorporated)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return key.length >= 3 ? key : '';
}

function providerDomain(p: FixProvider) {
  return parseDomain(p.websiteUrl) ?? (p.domain ? p.domain.replace(/^www\./, '').toLowerCase() : null);
}

/** Why a finding has no one-click fix even though a rule would offer one. */
export function heldBy(facts: FixFacts, action: FixAction) {
  if (action === 'fill-venue') {
    if (facts.hasAccess) return 'Review existing provider access first';
    return [...LOCATION_FIELDS, 'websiteUrl'].some(field => facts.pending.includes(field))
      ? 'Review the pending venue or website change first' : undefined;
  }
  if (action === 'link-provider' && facts.hasAccess) return 'Review existing provider access first';
  return facts.pending.includes(FIX_FIELD[action]) ? 'A pending change review covers this field' : undefined;
}

// Link only a camp with no provider, or a generic one in its own community,
// to the one provider whose official domain is the camp's website domain and
// whose name is the camp's organization. A booking platform, social page or
// shared host never identifies an operator.
function linkProvider(f: FixFacts): CatalogFix | undefined {
  const generic = !!f.providerId && f.providerArea === f.area && GENERIC_PROVIDER.test(f.providerName ?? '');
  if (f.providerId && !generic) return;
  const domain = parseDomain(f.websiteUrl);
  const org = organizationKey(f.organizationName);
  if (!isProviderDomain(domain) || !org) return;
  const sameDomain = f.providers.filter((p) => providerDomain(p) === domain);
  const sameName = f.providers.filter((p) => organizationKey(p.name) === org);
  if (sameDomain.length !== 1 || sameName.length !== 1) return;
  const [match] = sameDomain;
  if (match.domain && match.domain.toLowerCase().replace(/^www\./, '') !== domain) return;
  if (match.id !== sameName[0].id || match.id === f.providerId || GENERIC_PROVIDER.test(match.name)) return;
  return {
    action: 'link-provider',
    label: 'Link to ' + match.name,
    providerId: match.id,
    evidence: [
      { icon: 'domain', text: domain + ' is this provider’s only website match' },
      { icon: 'organization', text: 'Organization “' + f.organizationName!.trim() + '”' },
      { icon: 'community', text: 'Same community · active provider' },
    ],
    basis: JSON.stringify([f.providerId, f.websiteUrl, f.organizationName, match.id, match.name, match.updatedAt]),
  };
}

// Remove a registration link whose own query names a past season, only while
// the listing keeps its website and has no remaining session from that season.
function clearBooking(f: FixFacts, year: number): CatalogFix | undefined {
  const url = f.applicationUrl;
  const season = url ? datedBooking(url, year) : undefined;
  if (!url || !season || season >= year || !isValidHttpUrl(url)) return;
  // The summer directory rolls over in September. A link for the current
  // calendar year can still be taking winter registrations. Leave it for review,
  // along with ranges and links containing conflicting season parameters.
  if (season >= Number(denverDate().slice(0, 4))) return;
  const dates = [...new URL(url).searchParams.keys()].filter((k) => /^(date|startdate|enddate|sessiondate|year|season)$/i.test(k));
  if (dates.length !== 1 || /^startdate$/i.test(dates[0])) return;
  if (!f.websiteUrl || !isValidHttpUrl(f.websiteUrl) || f.websiteUrl === url) return;
  if (f.upcomingYears.some((y) => y <= season)) return;
  return {
    action: 'clear-booking',
    label: 'Remove the ' + season + ' registration link',
    url,
    evidence: [
      { icon: 'season', text: 'Link is dated ' + season + ' · listing season ' + year },
      { icon: 'sessions', text: 'No ' + season + ' session still to come' },
      { icon: 'website', text: 'Website stays: ' + (parseDomain(f.websiteUrl) ?? f.websiteUrl) },
    ],
    basis: JSON.stringify([url, f.websiteUrl, season, year]),
  };
}

/** The reviewed address keeps the recorded venue name and adds its street. */
const addsStreet = (current: string, reviewed: string) =>
  !streetAddress(current) && reviewed.toLowerCase().startsWith(current.toLowerCase() + ', ');

// Manual approval only. Never replace an existing value, restore a deliberately
// cleared field or use a correction after the source, city or listing changes.
// The one value it extends is a venue name, by adding that venue's street. An
// open flag about fees or dates is shown beside the fix; one about the venue
// leaves the listing to the editor.
function fillVenue(f: FixFacts): CatalogFix | undefined {
  const venue = f.venue;
  if (!venue || venue.flags.some(flagAboutVenue)) return;
  const matches = trackedVenueReleases.filter(r => r.community === f.area)
    .flatMap(release => release.repairs.filter(r => r.slug === venue.slug).map(r => ({ release, r })));
  if (!matches.length) return venue.flags.length ? undefined : fillFromHint(f);
  if (matches.length !== 1) return;
  const [{ release, r }] = matches;
  if (venue.city !== r.city || f.websiteUrl !== r.url) return;
  const fields: Array<['address' | 'state' | 'zip', string]> = [];
  for (const key of ['address', 'state', 'zip'] as const) {
    const current = venue[key]?.trim();
    if (current === r[key]) continue;
    if (key === 'address' && current && current === r.expectedAddress.trim() && addsStreet(current, r.address)) {
      fields.push([key, r[key]]);
      continue;
    }
    if (current || venue.edited.includes(key) || (key === 'address' && r.expectedAddress)) return;
    fields.push([key, r[key]]);
  }
  if (!fields.length) return;
  return {
    action: 'fill-venue',
    fields,
    label: 'Fill missing venue details',
    evidence: [{ icon: 'community', text: r.city }, { icon: 'website', text: 'Same program website' }],
    basis: JSON.stringify([release.release, release.checkedOn, r, fields, venue.flags]),
  };
}

// A hint fills blanks only. A manual hint (tentative page, suite, a venue
// name to replace, a conflict) is shown for staff to enter by hand, never
// applied. The hint is recomputed with the locked record before the write.
function fillFromHint(f: FixFacts): CatalogFix | undefined {
  const venue = f.venue!;
  const h = f.hint;
  if (!h || h.manual || !h.fields.length || (venue.city ?? '').trim() !== h.city) return;
  for (const [key, value] of h.fields) {
    if (venue[key]?.trim() || venue.edited.includes(key) || !value) return;
  }
  return {
    action: 'fill-venue',
    fields: h.fields,
    label: h.kind === 'shared' ? 'Fill from the verified listing' : 'Fill from the provider page',
    evidence: h.evidence,
    basis: JSON.stringify(['hint', h.kind, h.source, h.basis, h.fields]),
  };
}

/** Every fix the record supports. A held fix is shown but cannot be applied. */
export function suggestFixes(facts: FixFacts, year: number): CatalogFix[] {
  return [linkProvider(facts), clearBooking(facts, year), fillVenue(facts)]
    .filter((x): x is CatalogFix => !!x)
    .map((fix) => {
      const held = heldBy(facts, fix.action);
      return held ? { ...fix, held } : fix;
    });
}
