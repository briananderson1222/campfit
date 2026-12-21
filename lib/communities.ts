import { denverCities } from './ingestion/discovery/denver-metro';
import { defineDirectory } from '@kontourai/directory';

// A community is a practical day-camp search area. A camp's actual venue
// lives in city/address and may differ, especially for overnight programs.
export const statewide = 'colorado';
// Colorado's areas, offered as filters in the statewide directory.
export const areas = [
  { slug: 'denver', name: 'Denver', cities: denverCities },
  { slug: 'boulder', name: 'Boulder', cities: ['Boulder', 'Longmont', 'Lafayette', 'Louisville', 'Erie', 'Superior', 'Niwot'] },
  { slug: 'northern-colorado', name: 'Northern Colorado', cities: ['Fort Collins', 'Loveland', 'Windsor', 'Greeley', 'Eaton', 'Evans', 'Timnath', 'Johnstown', 'Berthoud'] },
  { slug: 'pikes-peak', name: 'Pikes Peak', cities: ['Colorado Springs', 'Manitou Springs', 'Monument', 'Woodland Park', 'Fountain', 'Black Forest'] },
  { slug: 'yampa-valley', name: 'Yampa Valley', cities: ['Steamboat Springs', 'Hayden', 'Oak Creek'] },
  { slug: 'summit-county', name: 'Summit County', cities: ['Keystone', 'Dillon', 'Frisco', 'Breckenridge', 'Silverthorne', 'Copper Mountain'] },
  { slug: 'pueblo', name: 'Pueblo', cities: ['Pueblo', 'Pueblo West'] },
  { slug: 'grand-valley', name: 'Grand Valley', cities: ['Grand Junction', 'Fruita', 'Palisade'] },
  { slug: 'durango', name: 'Durango', cities: ['Durango', 'Bayfield', 'Ignacio'] },
  { slug: 'telluride', name: 'Telluride', cities: ['Telluride', 'Mountain Village'] },
];

// The states CampFit covers. Only a state with a statewide directory is
// browsed as a whole; elsewhere each community stands alone, so a pilot
// never implies statewide coverage. Unknown communities belong to the first.
export const states = [
  { abbr: 'CO', name: 'Colorado', statewide, timeZone: 'America/Denver' },
  { abbr: 'NM', name: 'New Mexico', statewide: null, timeZone: 'America/Denver' },
  { abbr: 'TX', name: 'Texas', statewide: null, timeZone: 'America/Chicago' },
] as const;
export type State = (typeof states)[number];

// Pilot directories outside Colorado: never part of the statewide Colorado
// directory, its counts, follows, plans or links.
export const pilots = [
  {
    slug: 'albuquerque', name: 'Albuquerque', state: 'NM', aliases: ['abq'], zip: '87102',
    cities: ['Albuquerque', 'Rio Rancho', 'Corrales', 'Los Ranchos de Albuquerque', 'Bernalillo', 'Placitas', 'Tijeras', 'Edgewood', 'Bosque Farms', 'Los Lunas'],
  },
  {
    slug: 'austin', name: 'Austin', state: 'TX', aliases: ['atx'], zip: '78701',
    cities: ['Austin', 'Round Rock', 'Cedar Park', 'Pflugerville', 'Georgetown', 'Leander', 'Lakeway', 'Bee Cave', 'West Lake Hills', 'Dripping Springs', 'Buda', 'Kyle', 'Manor', 'Hutto'],
  },
] as const;

export const pilotFor = (slug: string | null | undefined) => pilots.find((p) => p.slug === slug);
/** A familiar ZIP to show as an example in a community's distance search. */
export const exampleZip = (slug: string | null | undefined) => pilotFor(slug)?.zip ?? '80206';
export const stateOf = (slug: string | null | undefined): State =>
  states.find((s) => s.abbr === pilotFor(slug)?.state) ?? states[0];
/** Every other community, configured or legacy, is in Colorado. */
export const outsideColorado: string[] = pilots.filter((p) => stateOf(p.slug).statewide !== statewide).map((p) => p.slug);
export const inColorado = (slug: string | null | undefined) => !outsideColorado.includes(slug ?? '');
/** Two-letter state for a community's listings when a listing records none. */
export const stateFor = (slug: string | null | undefined) => stateOf(slug).abbr;
export const stateNameFor = (slug: string | null | undefined) => stateOf(slug).name;
/** A listing from `slug` belongs to the directory at `area`. */
export const inDirectory = (area: string, slug: string | null | undefined) =>
  area === statewide ? inColorado(slug) : slug === area;
/** "Albuquerque, NM": a community outside a statewide directory names its state. */
export const communityLabel = (slug: string, name: string) =>
  slug === statewide || stateOf(slug).statewide ? name : name + ', ' + stateOf(slug).abbr;

export const directory = defineDirectory({ brand: 'CampFit', region: 'Colorado', origin: process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === '1' ? 'https://dev.camp.fit' : 'https://camp.fit', item: 'camp', items: 'camps', areas: [...areas, ...pilots] });
/** The statewide directory or a configured area, including pilots before they have listings. */
export const listedArea = (slug: string | null | undefined) =>
  slug === statewide || directory.areas.some((a) => a.slug === slug);
/** Configured directories only. Unknown, including legacy, slugs get no zone. */
export const communityTimeZone = (slug: string | null | undefined): State['timeZone'] | null =>
  listedArea(slug) ? stateOf(slug).timeZone : null;
export const areaName = (slug:string) => slug === statewide ? 'Colorado' : directory.name(slug);
export const staffAreas = directory.options;

type Live = { communitySlug: string; displayName: string; count: number; cities?: string[] };
/** Live communities grouped by state, in configured order. Empty states are omitted. */
export function byState<T extends Live>(communities: readonly T[]) {
  return states.flatMap((state) => {
    const areas = communities.filter((c) => c.count > 0 && stateOf(c.communitySlug) === state);
    const count = areas.reduce((sum, c) => sum + c.count, 0);
    return count ? [{ state, areas, count }] : [];
  });
}
/** One tap per state: its statewide directory, its only community, or its section. */
export function stateShortcut(group: ReturnType<typeof byState>[number]) {
  const { state, areas } = group;
  if (state.statewide) return { href: '/c/' + state.statewide, name: state.name };
  if (areas.length === 1) return { href: '/c/' + areas[0].communitySlug, name: areas[0].displayName };
  return { href: '#state-' + state.abbr.toLowerCase(), name: state.name };
}
/** "tx", "texas", "new mex": a state named by its code or the start of its name. */
export const namesState = (state: State, term: string) =>
  term === state.abbr.toLowerCase() || (term.length > 2 && state.name.toLowerCase().startsWith(term));
/** "Austin, TX" or "denver colorado": a place, then optionally its state. */
export function placeInState(term: string): { place: string; state?: State } {
  for (const state of states) {
    for (const name of [state.abbr, state.name]) {
      const match = term.match(new RegExp('^(.+?)[\\s,]+' + name + '$', 'i'));
      if (match) return { place: match[1], state };
    }
  }
  return { place: term };
}
/** "abq", "atx": a community named by an alias. */
export const namesCommunity = (slug: string, term: string) =>
  !!pilotFor(slug)?.aliases.some((alias) => alias === term);
/** Where families can browse: whole states with a statewide directory, otherwise each community. */
export const marketNames = (communities: readonly Live[]) =>
  byState(communities).flatMap(({ state, areas }) =>
    state.statewide ? [state.name] : areas.map((c) => communityLabel(c.communitySlug, c.displayName)));
