import { describe, expect, it } from 'vitest';
import {
  areaName, areas, byState, exampleZip, communityLabel, communityTimeZone, directory, inColorado, inDirectory, listedArea,
  marketNames, namesCommunity, namesState, outsideColorado, pilotFor, placeInState, staffAreas, stateFor, stateNameFor,
  stateShortcut, states, statewide,
} from '@/lib/communities';
import { cityPath, placesPath, requestedPlaces } from '@/lib/places';
import { readDatePage } from '@/lib/ingestion/date-discovery';

describe('pilot directories', () => {
  it('lists exactly Colorado plus Albuquerque and Austin, available to staff before listings exist', () => {
    expect(outsideColorado).toEqual(['albuquerque', 'austin']);
    expect(staffAreas()).toEqual(expect.arrayContaining(['denver', 'albuquerque', 'austin']));
    expect([areaName('albuquerque'), areaName('austin'), areaName(statewide)]).toEqual(['Albuquerque', 'Austin', 'Colorado']);
    expect(listedArea('albuquerque') && listedArea('austin') && listedArea(statewide) && listedArea('denver')).toBe(true);
    expect(listedArea('old-area')).toBe(false);
    expect(pilotFor('abq')).toBeUndefined();
    expect(pilotFor('albuquerque')?.aliases).toContain('abq');
    expect(pilotFor('austin')?.aliases).toContain('atx');
  });

  it('matches venues to their own pilot only', () => {
    expect(directory.includes('albuquerque', 'Rio Rancho')).toBe(true);
    expect(directory.includes('austin', ' round  ROCK ')).toBe(true);
    expect(directory.includes('albuquerque', 'Austin')).toBe(false);
    expect(directory.includes('denver', 'Albuquerque')).toBe(false);
  });

  it('keeps every Colorado community, including legacy ones, in the statewide directory and pilots out', () => {
    for (const slug of ['denver', 'telluride', 'old-area']) {
      expect(inColorado(slug)).toBe(true);
      expect(inDirectory(statewide, slug)).toBe(true);
    }
    for (const slug of ['albuquerque', 'austin']) {
      expect(inColorado(slug)).toBe(false);
      expect(inDirectory(statewide, slug)).toBe(false);
      expect(inDirectory(slug, slug)).toBe(true);
    }
    expect(inDirectory('albuquerque', 'austin')).toBe(false);
    expect(inDirectory('denver', 'boulder')).toBe(false);
  });

  it('defaults each listing to its own state and zone, and leaves unknown zones unset', () => {
    expect([stateFor('denver'), stateFor('old-area'), stateFor(null), stateFor('albuquerque'), stateFor('austin')])
      .toEqual(['CO', 'CO', 'CO', 'NM', 'TX']);
    expect([stateNameFor('pueblo'), stateNameFor('albuquerque'), stateNameFor('austin')]).toEqual(['Colorado', 'New Mexico', 'Texas']);
    expect(communityTimeZone('denver')).toBe('America/Denver');
    expect(communityTimeZone(statewide)).toBe('America/Denver');
    expect(communityTimeZone('albuquerque')).toBe('America/Denver');
    expect(communityTimeZone('austin')).toBe('America/Chicago');
    expect(communityTimeZone('old-area')).toBeNull();
    expect(communityTimeZone(undefined)).toBeNull();
  });

  it('links a city to the directory that holds it, never Colorado for a pilot', () => {
    expect(cityPath('boulder', 'Longmont')).toBe(placesPath({ cities: ['Longmont'] }));
    expect(cityPath('old-area', 'Estes Park')).toBe('/c/colorado?city=Estes+Park');
    expect(cityPath('albuquerque', 'Rio Rancho')).toBe('/c/albuquerque?city=Rio+Rancho');
    expect(cityPath('austin', 'Austin')).toBe('/c/austin?city=Austin');
  });

  it('offers only Colorado areas as statewide filters', () => {
    expect(requestedPlaces({ area: 'boulder' }, [])).toEqual({ cities: undefined, areas: ['boulder'] });
    expect(requestedPlaces({ area: 'albuquerque' }, [])).toBeNull();
    expect(requestedPlaces({ area: 'austin' }, [])).toBeNull();
  });
});

describe('home page by state', () => {
  // Ten live Colorado areas plus both pilots: the realistic launch mix.
  const live = [
    ...areas.map((a, i) => ({ communitySlug: a.slug, displayName: a.name, count: 20 - i, cities: [a.name] })),
    { communitySlug: 'albuquerque', displayName: 'Albuquerque', count: 6, cities: ['Albuquerque', 'Rio Rancho'] },
    { communitySlug: 'austin', displayName: 'Austin', count: 9, cities: ['Austin'] },
    { communitySlug: 'old-area', displayName: 'Old Area', count: 1 },
  ];

  it('groups live communities by state in configured order and drops empty ones', () => {
    const groups = byState(live);
    expect(groups.map((g) => [g.state.abbr, g.areas.length, g.count])).toEqual([['CO', 11, 156], ['NM', 1, 6], ['TX', 1, 9]]);
    expect(byState(live.filter((c) => c.communitySlug !== 'austin')).map((g) => g.state.abbr)).toEqual(['CO', 'NM']);
    expect(byState([{ ...live[0], count: 0 }])).toEqual([]);
  });

  it('gives every state one tap without claiming statewide coverage for a pilot', () => {
    expect(byState(live).map(stateShortcut)).toEqual([
      { href: '/c/colorado', name: 'Colorado' },
      { href: '/c/albuquerque', name: 'Albuquerque' },
      { href: '/c/austin', name: 'Austin' },
    ]);
    const second = { communitySlug: 'albuquerque', displayName: 'Albuquerque', count: 2 };
    const [nm] = byState([second, { ...second, communitySlug: 'austin' }]).filter((g) => g.state.abbr === 'NM');
    expect(stateShortcut({ ...nm, areas: [second, second] })).toEqual({ href: '#state-nm', name: 'New Mexico' });
    expect(marketNames(live)).toEqual(['Colorado', 'Albuquerque, NM', 'Austin, TX']);
    expect(marketNames(live.slice(0, 3))).toEqual(['Colorado']);
  });

  it('shows a local example ZIP for each market', () => {
    expect([exampleZip('colorado'), exampleZip('denver'), exampleZip('old-area'), exampleZip('albuquerque'), exampleZip('austin')])
      .toEqual(['80206', '80206', '80206', '87102', '78701']);
  });

  it('reads a place typed with its state', () => {
    const [co, nm, tx] = states;
    expect(placeInState('austin, tx')).toEqual({ place: 'austin', state: tx });
    expect(placeInState('albuquerque, nm')).toEqual({ place: 'albuquerque', state: nm });
    expect(placeInState('rio rancho new mexico')).toEqual({ place: 'rio rancho', state: nm });
    expect(placeInState('denver co')).toEqual({ place: 'denver', state: co });
    for (const term of ['new mexico', 'texas', 'fort collins', 'tx', 'pueblo west']) expect(placeInState(term)).toEqual({ place: term });
  });

  it('names states by code or name and pilots by alias or state', () => {
    const [co, nm, tx] = states;
    expect(['tx', 'texas', 'tex'].every((t) => namesState(tx, t))).toBe(true);
    expect(['nm', 'new mexico', 'new m'].every((t) => namesState(nm, t))).toBe(true);
    expect(['co', 'colorado'].every((t) => namesState(co, t))).toBe(true);
    expect(['t', 'te', 'mexico', 'n'].some((t) => namesState(tx, t) || namesState(nm, t))).toBe(false);
    expect(namesCommunity('albuquerque', 'abq') && namesCommunity('austin', 'atx')).toBe(true);
    expect(namesCommunity('austin', 'abq') || namesCommunity('denver', 'den')).toBe(false);
    expect([communityLabel('austin', 'Austin'), communityLabel('boulder', 'Boulder'), communityLabel('old-area', 'Old Area')])
      .toEqual(['Austin, TX', 'Boulder', 'Old Area']);
  });
});

describe('date pages outside Colorado', () => {
  const now = new Date('2026-12-16T00:00:00Z');
  const page = (region: string) => `<script type="application/ld+json">${JSON.stringify({
    '@type': 'Event', name: 'Explora Camp', eventStatus: 'https://schema.org/EventScheduled',
    startDate: '2027-06-08', endDate: '2027-06-12',
    location: { address: { streetAddress: '1701 Mountain Rd NW', addressLocality: 'Albuquerque', addressRegion: region } },
  })}</script>`;
  const subject = { area: 'albuquerque', name: 'Explora Camp', city: 'Albuquerque', address: '1701 Mountain Rd NW' };

  it('reads an event in the listing’s own state and not a Colorado one', () => {
    for (const region of ['NM', 'New Mexico']) {
      expect(readDatePage(page(region), subject, now)).toMatchObject({ conflict: false, dates: ['2027-06-08/2027-06-12'] });
    }
    expect(readDatePage(page('CO'), subject, now).conflict).toBe(true);
    expect(readDatePage(page('NM'), { ...subject, area: 'denver' }, now).conflict).toBe(true);
  });
});
