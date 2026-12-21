import { describe, expect, it } from 'vitest';
import { suggestFixes, type FixFacts } from '@/lib/admin/catalog-fix-rules';
import {
  chooseHint,
  readCapture,
  streetKey,
  type HintCapture,
  type HintDonor,
  type HintTarget,
} from '@/lib/admin/venue-hints';

const NOW = new Date('2026-12-21T12:00:00Z');
const YEAR = 2027;

const target = (over: Partial<HintTarget> = {}): HintTarget => ({
  id: 't', slug: 't', name: 'Clay Camp', area: 'denver', providerId: 'p', websiteUrl: 'https://www.riverarts.org/camp',
  city: 'Denver', neighborhood: null, address: '1200 Federal Blvd', state: null, zip: null, type: 'SUMMER_DAY',
  description: null, flagged: false, edited: false, pending: false, movedAt: null, ...over,
});
const donor = (over: Partial<HintDonor> = {}): HintDonor => ({
  id: 'd', name: 'Pottery Camp', area: 'denver', providerId: 'q', city: 'Denver', neighborhood: null,
  address: '1200 Federal Boulevard', state: 'CO', zip: '80204', type: 'SUMMER_DAY', updatedAt: '2026-11-01',
  addressStatus: 'verified', stateStatus: 'verified', zipStatus: 'verified', verifiedAt: '2026-11-01', ...over,
});
const capture = (text: string, over: Partial<HintCapture> = {}): HintCapture => ({
  id: 't', field: 'address', text, url: 'https://riverarts.org/camp', at: '2026-11-15T00:00:00.000Z', origin: 'approved', ...over,
});
const hint = (t: Partial<HintTarget>, donors: HintDonor[] = [], captures: HintCapture[] = []) =>
  chooseHint(target(t), donors, captures, YEAR, NOW);

describe('streetKey', () => {
  it('compares streets without case, punctuation, suffix spelling or trailing place', () => {
    expect(streetKey('1200 Federal Blvd.')).toBe(streetKey('1200 federal boulevard, Denver, CO 80204'));
    expect(streetKey('100 West 14th Avenue Pkwy')).toBe(streetKey('100 W 14th Ave Parkway'));
    expect(streetKey('1200 Federal Blvd')).not.toBe(streetKey('1210 Federal Blvd'));
  });
});

describe('shared venue', () => {
  it('fills a missing state and ZIP from a verified listing on the exact same street, whatever the provider', () => {
    const h = hint({}, [donor()]);
    expect(h).toMatchObject({ kind: 'shared', state: 'CO', zip: '80204', fields: [['state', 'CO'], ['zip', '80204']], source: '/admin/camps/d' });
    expect(h!.manual).toBeUndefined();
    expect(JSON.stringify(h!.evidence)).toContain('Pottery Camp');
  });

  it('never matches on the provider alone, another city or community, or an unverified address', () => {
    expect(hint({ address: '' }, [donor({ providerId: 'p' })])).toBeUndefined();
    expect(hint({}, [donor({ address: '1300 Federal Blvd' , providerId: 'p' })])).toBeUndefined();
    expect(hint({}, [donor({ city: 'Lakewood' })])).toBeUndefined();
    expect(hint({}, [donor({ area: 'boulder' })])).toBeUndefined();
    for (const status of ['stale', 'disputed', 'assumed', null]) expect(hint({}, [donor({ addressStatus: status })])).toBeUndefined();
  });

  it('copies a ZIP or state only when the verified address states it or its own claim is verified', () => {
    expect(hint({}, [donor({ zipStatus: 'assumed' })])).toBeUndefined();
    expect(hint({}, [donor({ zipStatus: 'assumed', zip: null, address: '1200 Federal Blvd, Denver, CO 80204' })]))
      .toMatchObject({ zip: '80204', state: 'CO' });
  });

  it('rejects disagreeing donors, office or several-site donors and a listing value that conflicts', () => {
    expect(hint({}, [donor(), donor({ id: 'e', zip: '80211' })])).toBeUndefined();
    expect(hint({}, [donor({ address: '1200 Federal Blvd, Main Office' })])).toBeUndefined();
    expect(hint({}, [donor({ address: 'Multiple locations' })])).toBeUndefined();
    expect(hint({ zip: '80211' }, [donor()])).toBeUndefined();
    // Agreeing donors are one hint.
    expect(hint({}, [donor(), donor({ id: 'e', name: 'Glaze' })])!.label).toContain('+1');
  });

  it('suggests a named venue from the same provider only by hand', () => {
    const named = { address: 'Denver Art Museum', providerId: 'p' };
    const d = donor({ providerId: 'p', address: 'Denver Art Museum, 100 W 14th Ave Pkwy' });
    const h = hint(named, [d]);
    expect(h).toMatchObject({ address: 'Denver Art Museum, 100 W 14th Ave Pkwy', fields: [] });
    expect(h!.manual).toBeTruthy();
    expect(hint(named, [{ ...d, providerId: 'q' }])).toBeUndefined();
    expect(hint({ address: 'Main Campus', providerId: 'p' }, [donor({ providerId: 'p', address: 'Main Campus, 1 Elm St' })])).toBeUndefined();
  });

  it('gives nothing to a listing with staff edits, an open flag, a pending venue review or several sites', () => {
    for (const over of [{ edited: true }, { flagged: true }, { pending: true }, { neighborhood: 'Multiple' }, { type: 'VIRTUAL' }, { state: 'CO', zip: '80204' }])
      expect(hint(over, [donor()])).toBeUndefined();
  });
});

describe('stored provider page', () => {
  const page = 'Camp meets at 1200 Federal Blvd, Denver, CO 80204 each weekday.';

  it('reads one complete street address on the listing’s own site', () => {
    expect(readCapture(capture(page), target({ address: '' }), YEAR, NOW))
      .toEqual({ ok: true, street: '1200 Federal Blvd', city: 'Denver', state: 'CO', zip: '80204' });
    const h = hint({ address: '' }, [], [capture(page)]);
    expect(h).toMatchObject({ kind: 'capture', source: 'https://riverarts.org/camp',
      fields: [['address', '1200 Federal Blvd'], ['state', 'CO'], ['zip', '80204']], label: 'Provider page · 2026-11-15' });
    // The parsed venue, never the excerpt.
    expect(JSON.stringify(h)).not.toContain('each weekday');
  });

  it('rejects office, several-site, dated, other-site and other-city captures', () => {
    const t = target({ address: '' });
    const reason = (text: string, over: Partial<HintCapture> = {}, tOver: Partial<HintTarget> = {}) => {
      const r = readCapture(capture(text, over), { ...t, ...tOver }, YEAR, NOW);
      return r.ok ? 'ok' : r.reason;
    };
    expect(reason('Mail checks to our office: 1200 Federal Blvd, Denver, CO 80204')).toBe('office');
    expect(reason('1200 Federal Blvd, Denver, CO 80204 and 50 Elm St, Denver, CO 80206')).toBe('several');
    expect(reason('Camps at several locations including 1200 Federal Blvd, Denver, CO 80204')).toBe('several');
    expect(reason('Summer 2025 camp at 1200 Federal Blvd, Denver, CO 80204')).toBe('dated');
    expect(reason('Formerly at 1200 Federal Blvd, Denver, CO 80204')).toBe('dated');
    expect(reason(page, { at: '2024-01-01T00:00:00Z' })).toBe('dated');
    expect(reason(page, {}, { movedAt: '2026-12-01T00:00:00.000Z' })).toBe('dated');
    expect(reason(page, { at: '2026-12-22T00:00:00Z' })).toBe('dated');
    expect(reason(page, { url: 'https://riverarts.org/different-camp' })).toBe('host');
    expect(reason(page, { url: 'https://riverarts.org/camp?site=other' })).toBe('host');
    expect(reason('1200 Federal Blvd, Denver, CO 80204 or 24 Main St')).toBe('several');
    expect(reason(page, { url: 'https://jumbula.com/riverarts' })).toBe('host');
    expect(reason('1200 Federal Blvd, Lakewood, CO 80226')).toBe('conflict');
    expect(reason('1200 Federal Blvd, Denver, TX 75001')).toBe('conflict');
    // A house number like 2020 is not a past season.
    expect(reason('2020 Clay St, Denver, CO 80211')).toBe('ok');
  });

  it('keeps a tentative page or a suite to a manual suggestion', () => {
    const tentative = hint({ address: '' }, [], [capture('Tentative location: 1200 Federal Blvd, Denver, CO 80204')]);
    expect(tentative).toMatchObject({ fields: [], label: 'Provider page, tentative · 2026-11-15' });
    expect(hint({ address: '' }, [], [capture('1200 Federal Blvd Suite 4, Denver, CO 80204')])!.fields).toEqual([]);
  });

  it('blocks every hint when a stored excerpt conflicts or names several sites', () => {
    expect(hint({}, [donor()], [capture('50 Elm St, Denver, CO 80206')])).toBeUndefined();
    expect(hint({}, [donor()], [capture('1200 Federal Blvd, Lakewood, CO 80226')])).toBeUndefined();
    // Agreement from both is one hint with both sources.
    const both = hint({}, [donor()], [capture(page)])!;
    expect(both.kind).toBe('shared');
    expect(both.evidence.map((e) => e.icon)).toEqual(['organization', 'community', 'website']);
  });
});

describe('fill-venue from a hint', () => {
  const facts = (over: Partial<FixFacts> = {}): FixFacts => ({
    id: 't', area: 'denver', updatedAt: '2026-12-01', websiteUrl: 'https://riverarts.org/camp', applicationUrl: null,
    organizationName: null, providerId: 'p', providerName: 'River Arts', providerArea: 'denver', pending: [], upcomingYears: [], providers: [],
    venue: { slug: 't', city: 'Denver', address: '1200 Federal Blvd', state: null, zip: null, edited: [], flags: [] },
    hint: chooseHint(target(), [donor()], [], YEAR, NOW),
    ...over,
  });
  const fill = (f: FixFacts) => suggestFixes(f, YEAR).find((x) => x.action === 'fill-venue');

  it('offers the blank fields with the hint’s evidence', () => {
    expect(fill(facts())).toMatchObject({ action: 'fill-venue', fields: [['state', 'CO'], ['zip', '80204']], label: 'Fill from the verified listing' });
  });

  it('offers nothing for a manual hint, a filled or edited field, a flag or another city, and holds on a pending review', () => {
    const manual = chooseHint(target({ address: '' }), [], [capture('Tentative: 1200 Federal Blvd, Denver, CO 80204')], YEAR, NOW);
    expect(fill(facts({ hint: manual }))).toBeUndefined();
    const venue = facts().venue!;
    expect(fill(facts({ venue: { ...venue, zip: '80204' } }))).toBeUndefined();
    expect(fill(facts({ venue: { ...venue, edited: ['zip'] } }))).toBeUndefined();
    expect(fill(facts({ venue: { ...venue, flags: ['Confirm the fee'] } }))).toBeUndefined();
    expect(fill(facts({ venue: { ...venue, city: 'Lakewood' } }))).toBeUndefined();
    expect(fill(facts({ pending: ['zip'] }))!.held).toBeTruthy();
  });
});
