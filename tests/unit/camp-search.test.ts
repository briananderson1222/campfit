import { browseCamp } from '@/lib/browse-camp';
import { expect, it } from 'vitest';
import { browseOptions, filterCamps, matchingSessions } from '@/lib/camp-search';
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

it('matches one session covering the whole time window and excludes optional care', () => {
  const listing = { ...camp, schedules: [
    { ...camp.schedules[0], startTime: '8:00 AM', endTime: '3:50 PM', latePickup: '5:00 PM' },
    { ...camp.schedules[1], startTime: '9:00 AM', endTime: '4:00 PM' },
  ] };
  const f = { dayHours: '09-16' } as const;
  expect(filterCamps([listing], { ...f, week: first.start })).toEqual([]);
  expect(filterCamps([listing], { ...f, query: 'river skills' })).toEqual([]);
  expect(filterCamps([camp], f)).toEqual([]);
  expect(filterCamps([listing], { ...f, week: second.start })).toEqual([listing]);
  expect(matchingSessions(listing, f).map(s => s.id)).toEqual(['rock']);
  expect(matchingSessions(listing, {query:'river skills'}).map(s => s.id)).toEqual(['river']);
});

it('keeps the fields used to find camps and omits details from the search payload', () => {
  const projected = browseCamp({ ...camp, contactEmail: 'contact@example.test', sourceUrl: 'https://source.example' });
  expect(projected).not.toHaveProperty('contactEmail');
  expect(projected).not.toHaveProperty('sourceUrl');
  expect(projected).not.toHaveProperty('notes');
  expect(filterCamps([projected], { query:'climbing' })).toEqual([projected]);
});

it('separates pending, upcoming and summer and ranks evidence only for this year', async () => {
  const { listingRank, dateEvidence } = await import('@/lib/listing-evidence');
  const winter = { ...camp, schedules:[{...camp.schedules[0], startDate:'2099-01-01', endDate:'2099-01-01'}] };
  const pending = { ...camp, schedules:[], dataConfidence:'VERIFIED' as const, lastVerifiedAt:'2026-12-01' };
  const checked = { ...camp, dateChecks:{river:'2026-12-12',rock:'2026-12-12'} };
  const partial = { ...camp, dateChecks:{river:'2026-12-12'} };
  expect(filterCamps([camp,winter,pending],{dateView:'summer'})).toEqual([camp]);
  expect(filterCamps([camp,winter,pending],{dateView:'upcoming'})).toEqual([camp,winter]);
  expect(filterCamps([camp,winter,pending],{dateView:'pending'})).toEqual([winter,pending]);
  expect(filterCamps([pending],{dateView:'pending',week:first.start})).toEqual([]);
  expect([checked,partial,camp,pending].map(listingRank)).toEqual([1,2,3,4]);
  expect(dateEvidence(partial,[camp.schedules[1]])).toMatchObject({status:'unconfirmed',covered:0});
});

it('separates the venue from the area, neighborhood and conflicting legacy defaults', async () => {
  const { requestedCity, venueLabel } = await import('@/lib/venue');
  const { parsePreferences } = await import('@/lib/follow-filters');
  const ambiguous = {...camp, city:'Denver', neighborhood:'Multiple (outside of Denver)'};
  const nearby = {...camp, city:'Lakewood', neighborhood:'Golden'};
  const camps = [ambiguous, nearby, camp];
  expect(requestedCity(camps, ' goldEN ')).toBe('Golden');
  expect(requestedCity(camps, 'Denver')).toBeUndefined();
  expect(venueLabel(nearby)).toBe('Lakewood · Golden');
  expect(venueLabel(ambiguous)).toBe('Multiple (outside of Denver)');
  expect(filterCamps(camps, {city:'Golden'})).toEqual([camp]);
  expect(parsePreferences({city:'Golden'},browseOptions(camps))).toEqual({city:'Golden'});
  expect(parsePreferences({city:'Denver'},browseOptions(camps))).toBeNull();
});

it('combines cities and overlapping areas across owners before applying the other filters', async () => {
  const { requestedPlaces, placesPath } = await import('@/lib/places');
  const east = { ...camp,id:'east',city:'Superior' };
  const wrong = { ...camp,id:'unknown',city:'Denver',neighborhood:'Multiple (outside of Denver)' };
  const input = [camp,east,wrong];
  const selection = requestedPlaces({city:['superior','Golden'],area:'boulder'},browseOptions(input).cities)!;
  expect(placesPath(selection)).toBe('/c/colorado?city=Golden&city=Superior&area=boulder');
  expect(filterCamps(input,selection)).toEqual([camp,east]);
  expect(filterCamps(input,{areas:['boulder']})).toEqual([east]);
  expect(filterCamps(input,{areas:['denver']})).toEqual([camp]);
  expect(filterCamps(input,{...selection,campType:'SLEEPAWAY'})).toEqual([]);
  expect(requestedPlaces({city:['Golden','unknown']},browseOptions(input).cities)).toBeNull();
});

it('matches the latest pickup on the same session and preserves exact matches in calendars and follows', async () => {
  const {calendarCamp,calendarAftercare}=await import('@/lib/browse-camp');
  const {aftercareEnd,latestPickup}=await import('@/lib/aftercare');
  const {preferences,parsePreferences,describePreferences}=await import('@/lib/follow-filters');
  const early={...camp.schedules[0], startTime:'9 AM',endTime:'4 PM',latePickup:'5 PM'};
  const late={...early,id:'late',label:'Late group',startTime:'10 AM',latePickup:'5:30 p.m.'};
  // An afternoon session that ends late is not a full day.
  const regular={...camp.schedules[1],startTime:'1 PM',endTime:'6 PM'};
  const listing={...camp,schedules:[early,late,regular]};
  const filter={aftercare:'5:30 PM'} as const;
  expect(matchingSessions(listing,filter)).toEqual([late]);
  for (const constraint of [{dayHours:'09-16' as const},{dateView:'pending' as const},{week:second.start},{query:'river'}])
    expect(filterCamps([listing],{...filter,...constraint})).toEqual([]);
  expect(matchingSessions(listing,{aftercare:'listed'})).toEqual([early,late]);
  expect(aftercareEnd({...late,latePickup:'17:30'})).toBe('5:30 PM');
  for(const latePickup of ['5:30','4 PM','3 PM','5 AM','12 PM','call','25:00',null]) expect(aftercareEnd({...late,latePickup})).toBeNull();
  const calendar=calendarCamp(listing);
  expect(calendar.anchors.slice(0,2)).toEqual(['river','rock']);
  expect(calendarAftercare([calendar],filter.aftercare)[0].anchors.slice(0,2)).toEqual(['late',null]);
  expect(calendarAftercare([calendar],'6:00 PM')).toEqual([]);
  expect(parsePreferences(JSON.parse(JSON.stringify(preferences(filter))),browseOptions([camp]))).toEqual(filter);
  // A camp that runs late on its own answers a time, but it is not aftercare.
  const long={...regular,id:'long',label:'Long day',startTime:'8 AM'};
  const both={...camp,schedules:[early,long]};
  expect(latestPickup(long)).toEqual({until:'6:00 PM',care:false});
  expect(latestPickup(late)).toEqual({until:'5:30 PM',care:true});
  for (const hours of [{endTime:'3:30 PM'},{startTime:null},{endTime:null}]) expect(latestPickup({...long,...hours})).toBeNull();
  expect(latestPickup({...long,startTime:null,endTime:null,hoursGuide:{note:'',start:'9:00 AM',end:'5:00 PM'}})?.until).toBe('5:00 PM');
  expect(matchingSessions(both,{aftercare:'5:30 PM'})).toEqual([long]);
  expect(matchingSessions(both,{aftercare:'listed'})).toEqual([early]);
  expect(calendarAftercare([calendarCamp(both)],'5:30 PM')[0].anchors).toContain('long');
  expect(calendarAftercare([calendarCamp({...camp,schedules:[long]})],'listed')).toEqual([]);
  expect(describePreferences(filter)).toContain('Pickup at 5:30 PM or later');
  expect(parsePreferences({aftercare:'maybe'},browseOptions([camp]))).toBeNull();
});

it('offers only actual afternoon times, ordered by clock, including nonstandard minutes and saved preferences', async () => {
  const {pickupOptions}=await import('@/lib/aftercare');
  const {parsePreferences}=await import('@/lib/follow-filters');
  const at=(until:string,care=true)=>({until,care});
  expect(pickupOptions([null,...['3:00 AM','4:00 PM','4:00 PM','12:45 PM','5:45 PM','10:00 PM'].map(t=>at(t))])).toEqual(['listed','12:45 PM','4:00 PM','5:45 PM','10:00 PM']);
  expect(pickupOptions([])).toEqual([]);
  expect(pickupOptions([], '4:30 PM')).toEqual(['4:30 PM']);
  expect(pickupOptions([at('6:00 PM',false)])).toEqual(['6:00 PM']);
  expect(pickupOptions([null],'listed')).toEqual(['listed']);
  for (const aftercare of ['listed','5:45 PM','4:00 PM','6:10 PM'])
    expect(parsePreferences({aftercare},browseOptions([camp]))).toEqual({aftercare});
  for (const aftercare of ['5PM','17:45','1:61 PM','12:00 PM','8:00 AM','4:00 PM ',null,[],true])
    expect(parsePreferences({aftercare},browseOptions([camp]))).toBeNull();
});

it('does not treat a crawl omitting care as a removal or copy it to a different track', async()=>{
  const {keepUnstatedSessionTimes}=await import('@/lib/ingestion/diff-engine');
  const pm={...camp.schedules[0],startTime:'1:00 PM',endTime:'4:00 PM',latePickup:'5:45 PM'};
  const am={...pm,startTime:'9:00 AM',endTime:'12:00 PM',latePickup:null,earlyDropOff:'8:00 AM'};
  const read={...pm,latePickup:null};
  expect(keepUnstatedSessionTimes([pm],[read])).toEqual([pm]);
  expect(keepUnstatedSessionTimes([am,pm],[read,{...am,earlyDropOff:null}])).toEqual([pm,am]);
  expect(keepUnstatedSessionTimes([pm],[am,read])).toEqual([am,pm]);
  expect(keepUnstatedSessionTimes([pm],[{...read,label:'Other'}])).toEqual([{...read,label:'Other'}]);
});
