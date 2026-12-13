import { expect, it } from 'vitest';
import { browseOptions, filterCamps } from '@/lib/camp-search';
import { type Camp, SUMMER_WEEKS } from '@/lib/types';

const [first, second] = SUMMER_WEEKS;
const hours = { startTime: null, endTime: null, earlyDropOff: null, latePickup: null };
const camp: Camp = {
  id: 'golden', slug: 'golden', description: '', notes: null, interestingDetails: null,
  state: 'CO', zip: null, websiteUrl: '', region: null, communitySlug: 'denver', displayName: 'Denver',
  address: '', latitude: null, longitude: null, lunchIncluded: false, registrationOpenDate: null,
  registrationOpenTime: null, registrationStatus: 'UNKNOWN', dataConfidence: 'PLACEHOLDER',
  lastVerifiedAt: null, sourceUrl: null, ageGroups: [], pricing: [],
  name: 'Übersummer', organizationName: 'Outdoor School', city: 'Golden', neighborhood: ' Northfield ',
  category: 'SPORTS', categories: ['SPORTS', 'NATURE'], campType: 'SUMMER_DAY', campTypes: [],
  schedules: [
    { ...hours, id: 'river', label: 'River skills', startDate: first.start, endDate: first.end },
    { ...hours, id: 'rock', label: 'Rock climbing', startDate: second.start, endDate: second.end },
  ],
};

it('finds the advertised labels, organization and location, including secondary activities', () => {
  for (const query of ['ubersummer', 'outdoor   school', 'Golden', 'northfield', 'Nature & Outdoors', ' Summer Day Camp ']) {
    expect(filterCamps([camp], { query })).toEqual([camp]);
  }
  const options = browseOptions([camp, camp]);
  expect(options.locations).toEqual(['Golden', 'Northfield']);
  expect(options.categories.map(([key]) => key)).toEqual(['SPORTS', 'NATURE']);
  expect(options.campTypes.map(([key]) => key)).toEqual(['SUMMER_DAY']);
  expect(filterCamps([camp], { neighborhood: 'Northfield', category: 'NATURE', campType: 'SUMMER_DAY' })).toEqual([camp]);
});

it('keeps singular classifications searchable, without adding stale values to a populated list', () => {
  const single = { ...camp, categories: [] };
  expect(filterCamps([single], { category: 'SPORTS' })).toEqual([single]);
  expect(filterCamps([{ ...camp, categories: ['STEM'] }], { category: 'SPORTS' })).toEqual([]);
  expect(filterCamps([{ ...camp, campTypes: ['FAMILY'] }], { campType: 'SUMMER_DAY' })).toEqual([]);
});

it('requires a matching session name and selected week to refer to the same dates', () => {
  const query = 'rock climbing';
  expect(filterCamps([camp], { query })).toEqual([camp]);
  expect(filterCamps([camp], { query, week: first.start })).toEqual([]);
  expect(filterCamps([camp], { query, week: second.start })).toEqual([camp]);
  expect(filterCamps([camp], { query, week: 'unknown' })).toEqual([]);
});

it('matches the selected year against the session that supplied the search result', () => {
  const sessionYear = Number(first.start.slice(0, 4));
  const mixed = { ...camp, schedules: [...camp.schedules,
    { ...hours, id: 'winter', label: 'Snow day', startDate: '2099-01-01', endDate: '2099-01-01' }] };
  expect(filterCamps([mixed], { sessionYear, query: 'snow day' })).toEqual([]);
  expect(filterCamps([mixed], { sessionYear: 2099, query: 'snow day' })).toEqual([mixed]);
  expect(filterCamps([camp], { sessionYear: 2099 })).toEqual([]);
});
