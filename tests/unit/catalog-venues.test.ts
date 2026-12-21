import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addressGaps,
  correctionReview,
  flagNotes,
  providerContext,
  trackedVenueReleases,
  venueReleaseProblems,
  VENUE_RELEASE_ACTOR,
  type CorrectionCamp,
  type LeadRow,
  type TrackedRepair,
} from '@/lib/admin/catalog-venues';
import { venueRelease, venueRepairs } from '@/scripts/venue-repairs-2027';

const camp = { name: 'Art Camp', type: 'SUMMER_DAY', community: 'denver', city: 'Denver', address: '1101 Fillmore St', state: 'CO', zip: '80206' };

describe('addressGaps', () => {
  it('finds missing streets and an incomplete state or ZIP, and leaves good venues alone', () => {
    expect(addressGaps(camp)).toEqual([]);
    expect(addressGaps({ ...camp, address: '1101 Fillmore St, Denver, CO 80206', state: null, zip: null })).toEqual([]);
    expect(addressGaps({ ...camp, address: '' })).toEqual(['No address']);
    expect(addressGaps({ ...camp, address: 'Denver Art Museum' })).toEqual(['Venue name only']);
    expect(addressGaps({ ...camp, state: null })).toEqual(['State missing']);
    expect(addressGaps({ ...camp, state: '', zip: ' ' })).toEqual(['State missing', 'ZIP missing']);
    expect(addressGaps({ ...camp, zip: '78701' })).toContain('ZIP 78701 is in TX, Denver list');
  });

  it('keeps genuinely pending venues, several sites, city checks and online programs out of address gaps', () => {
    expect(addressGaps({ ...camp, address: 'Location TBD' })).toEqual([]);
    expect(addressGaps({ ...camp, address: '', description: 'The venue is to be announced.' })).toEqual([]);
    expect(addressGaps({ ...camp, address: 'Multiple locations' })).toEqual([]);
    expect(addressGaps({ ...camp, city: '' })).toEqual([]);
    expect(addressGaps({ ...camp, type: 'VIRTUAL', address: '' })).toEqual([]);
  });
});

describe('tracked venue corrections', () => {
  it('reads the same reviewed data, release and author as the release script', () => {
    const [denver] = trackedVenueReleases;
    expect(denver.community).toBe('denver');
    expect(denver.release).toBe(venueRelease);
    expect(denver.repairs).toEqual(venueRepairs);
    expect(denver.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(denver.actor).toBe('campfit-venue-repairs-2027');
    expect(readFileSync('scripts/venue-repairs-2027.ts', 'utf8')).toContain('const actor = VENUE_RELEASE_ACTOR;');
  });

  it('registers every later batch after Denver, under one author, never replacing a street', () => {
    const later = JSON.parse(readFileSync('data/venue-repairs/locations-2027.json', 'utf8'));
    expect(Array.isArray(later)).toBe(true);
    expect(trackedVenueReleases.map((t) => t.release)).toEqual([venueRelease, ...later.map((b: { release: string }) => b.release)]);
    expect(trackedVenueReleases.every((t) => t.actor === VENUE_RELEASE_ACTOR)).toBe(true);
    expect(trackedVenueReleases.map((t) => t.strict)).toEqual([false, ...later.map(() => true)]);
  });

  it('accepts the shipped batches as complete and consistent', () => {
    expect(venueReleaseProblems()).toEqual([]);
  });

  it('names each data problem in a later batch', () => {
    const base = trackedVenueReleases[0];
    const fix = (slug: string, patch: Partial<TrackedRepair> = {}): TrackedRepair => ({
      slug, url: 'https://x.example/camp', city: 'Austin', expectedAddress: '', address: '1100 Congress Ave',
      state: 'TX', zip: '78701', source: 'https://x.example/visit', ...patch,
    });
    const batch = { release: 'venue-repairs-2027-austin', community: 'austin', actor: VENUE_RELEASE_ACTOR, checkedOn: '2026-12-22', attribution: 'Checked', repairs: [fix('ok')] };
    expect(venueReleaseProblems([base, batch])).toEqual([]);
    expect(venueReleaseProblems([base, { ...batch, release: base.release }])).toEqual([base.release + ': release repeated']);
    expect(venueReleaseProblems([base, { ...batch, repairs: [base.repairs[0]] }])).toEqual([
      batch.release + ': ' + base.repairs[0].slug + ' also in ' + base.release,
      batch.release + ': ' + base.repairs[0].slug + ' state must be TX',
    ]);
    expect(venueReleaseProblems([{ ...batch, release: 'other-2027', community: 'atlantis', checkedOn: '2026-02-30', attribution: ' ', repairs: [] }])).toEqual([
      'other-2027: release must be venue-repairs-2027-…',
      'other-2027: unknown community atlantis',
      'other-2027: checkedOn must be YYYY-MM-DD',
      'other-2027: attribution missing',
      'other-2027: no repairs',
    ]);
    expect(venueReleaseProblems([{ ...batch, repairs: [
      fix('dup'), fix('dup'),
      fix('links', { url: 'http://x.example', source: '' }),
      fix('state', { state: 'CO', zip: '7870' }),
      fix('inside', { address: '1 Main St, Round Rock, TX 78664' }),
      fix('street', { expectedAddress: '9 Main St', address: '11 Main St' }),
      fix('fill', { expectedAddress: '9 Main St', address: '9 Main St' }),
      fix('venue', { expectedAddress: 'Zilker Park', address: 'Zilker Park, 2100 Barton Springs Rd' }),
      fix('blank', { address: ' ', city: '' }),
      fix('wrong', { zip: '80238' }),
      fix('name-only', { address: 'A park' }),
    ] }]).map((p) => p.replace(batch.release + ': ', ''))).toEqual([
      'dup also in ' + batch.release,
      'links url must be https',
      'links source must be https',
      'state state must be TX',
      'state zip must be 5 digits',
      'inside address names ZIP 78664',
      'inside address names city Round Rock',
      'street would replace the street 9 Main St',
      'blank city missing',
      'blank address missing',
      'wrong ZIP must be in TX',
      'name-only street address required',
    ]);
    // Only the Denver release, checked before this rule, corrected a street.
    expect(venueReleaseProblems([{ ...batch, strict: false, repairs: [fix('street', { expectedAddress: '9 Main St', address: '11 Main St' })] }])).toEqual([]);
  });

  const r: TrackedRepair = {
    slug: 'museum', url: 'https://museum.example/camps', city: 'Denver', expectedAddress: 'Museum',
    address: 'Museum, 100 W 14th Ave Pkwy', state: 'CO', zip: '80204', source: 'https://museum.example/visit',
  };
  const listing = (patch: Partial<CorrectionCamp> = {}): CorrectionCamp => ({
    id: 'c1', slug: 'museum', address: 'Museum', city: 'Denver', state: null, zip: null,
    websiteUrl: r.url, pending: [], edits: [], ...patch,
  });
  const ran = { checkedOn: '2026-12-21', applied: '2026-12-22' };
  const texts = (c: CorrectionCamp, release = ran) => correctionReview(release, r, c)?.notes.map((n) => n.text);

  it('is quiet once the listing holds the reviewed venue', () => {
    expect(correctionReview(ran, r, listing({ address: r.address + ' ', state: 'CO', zip: '80204' }))).toBeUndefined();
  });

  it('compares current and reviewed values and says the release has not run', () => {
    const review = correctionReview({ ...ran, applied: null }, r, listing())!;
    expect(review.compare).toEqual([
      { field: 'Address', current: 'Museum', proposed: r.address },
      { field: 'State', current: '—', proposed: 'CO' },
      { field: 'ZIP', current: '—', proposed: '80204' },
    ]);
    expect(review.notes).toEqual([{ icon: 'release', text: 'Release not run yet' }]);
  });

  it('separates location holds from unrelated edits and proposals, with deep links', () => {
    const review = correctionReview(ran, r, listing({
      pending: [{ id: 'p1', fields: ['address', 'description'] }, { id: 'p2', fields: ['pricing'] }],
      edits: [
        { field: 'zip', at: '2026-11-02', proposal: null, release: false },
        { field: 'state', at: '2026-12-01', proposal: null, release: false },
        { field: 'address', at: '2026-10-01', proposal: 'p0', release: false },
        { field: 'description', at: '2026-12-21', proposal: null, release: false },
        { field: 'name', at: '2026-01-01', proposal: null, release: false },
      ],
    }))!;
    expect(review.notes).toEqual([
      { icon: 'proposal', held: true, href: '/admin/changes/p1', text: 'Pending review changes address' },
      { icon: 'proposal', held: true, href: '/admin/changes/p2', text: 'Pending review of other fields' },
      { icon: 'edit', held: true, href: '/admin/camps/c1#camp-address', text: 'Location edited by staff · 2026-12-01' },
      { icon: 'history', href: '/admin/changes/p0', text: 'Location changed by review · 2026-10-01' },
      { icon: 'history', href: '/admin/camps/c1', text: 'Other fields edited since check · description' },
    ]);
  });

  it('holds for open listing access and open flags', () => {
    expect(correctionReview(ran, r, listing({ access: true, flagged: true }))!.notes).toEqual([
      { icon: 'held', text: 'Provider has listing access', held: true },
      { icon: 'flag', text: 'Open flag holds the release', held: true },
    ]);
  });

  it('names the conflicts the release holds for, and its own earlier writes', () => {
    expect(texts(listing({ address: 'Another place', city: 'Aurora', state: 'NM', zip: '87101', websiteUrl: 'https://x.example' }))).toEqual([
      'Address changed since the check',
      'City is now Aurora',
      'Website changed since the check',
      'Recorded state NM',
      'Recorded ZIP 87101',
    ]);
    expect(texts(listing({ edits: [{ field: 'address', at: '2026-12-22', proposal: null, release: true }] }))).toEqual([
      'Release already wrote part of this',
    ]);
  });
});

describe('providerContext', () => {
  const unlinked = { area: 'denver', websiteUrl: 'https://www.river.example/pottery', organizationName: 'River Arts', name: 'Pottery' };
  const lead = (patch: Partial<LeadRow>): LeadRow => ({
    id: 'l1', name: 'River Arts', normalizedName: 'river arts', domain: 'river.example', websiteUrl: 'https://river.example',
    area: 'denver', status: 'PENDING', reviewed: null, approvedProviderId: null, possibleDuplicateOfProviderId: null, ...patch,
  });
  const providers = [
    { id: 'p1', name: 'River Arts Center', websiteUrl: 'https://river.example', domain: null },
    { id: 'p2', name: 'River Arts Studio', websiteUrl: null, domain: 'www.river.example' },
  ];

  it('shows the existing lead, its decision and the providers that share the website before a new provider is made', () => {
    expect(providerContext(unlinked, [lead({})], [], false)).toEqual([
      { icon: 'lead', text: 'Lead “River Arts” awaiting review', href: '/admin/drafts?tab=leads&community=denver&q=River%20Arts' },
    ]);
    expect(providerContext(unlinked, [lead({ status: 'APPROVED', reviewed: '2026-12-10', approvedProviderId: 'p1' })], providers, false)).toEqual([
      { icon: 'history', text: 'Lead “River Arts” approved · 2026-12-10', href: '/admin/drafts?tab=history&community=denver&q=River%20Arts' },
      { icon: 'provider', text: 'Approved as River Arts Center', href: '/admin/providers/p1' },
      { icon: 'provider', text: 'River Arts Studio uses river.example', href: '/admin/providers/p2' },
    ]);
  });

  it('never carries leads across communities and lets a one-click fix speak for a unique provider', () => {
    expect(providerContext(unlinked, [lead({ area: 'austin' })], [], false)).toEqual([]);
    expect(providerContext({ ...unlinked, websiteUrl: null }, [lead({ name: 'Other', normalizedName: 'other' })], [], false)).toEqual([]);
    expect(providerContext(unlinked, [lead({ domain: null, websiteUrl: null })], [], false)).toHaveLength(1);
    expect(providerContext(unlinked, [], providers, true)).toEqual([]);
  });

  it('links open flags to the flag queue', () => {
    expect(flagNotes([{ id: 'f 1', entity: 'c1', opened: '2026-06-01', comment: 'Confirm the  fee. https://river.example/location' }])).toEqual([
      { icon: 'flag', text: 'Flag · 2026-06-01 · Confirm the fee.', href: '/admin/flags?flag=f%201' },
    ]);
  });
});
