import { denverCities } from './ingestion/discovery/denver-metro';
import { defineDirectory } from '@kontourai/directory';

// A community is a practical day-camp search area. A camp's actual venue
// lives in city/address and may differ, especially for overnight programs.
export const statewide = 'colorado';
export const areas = [
  { slug: 'denver', name: 'Denver', cities: denverCities },
  { slug: 'boulder', name: 'Boulder', cities: ['Boulder', 'Longmont', 'Lafayette', 'Louisville', 'Erie', 'Superior', 'Niwot'] },
  { slug: 'northern-colorado', name: 'Northern Colorado', cities: ['Fort Collins', 'Loveland', 'Windsor', 'Greeley', 'Timnath', 'Johnstown', 'Berthoud'] },
  { slug: 'pikes-peak', name: 'Pikes Peak', cities: ['Colorado Springs', 'Manitou Springs', 'Monument', 'Woodland Park', 'Fountain', 'Black Forest'] },
  { slug: 'yampa-valley', name: 'Yampa Valley', cities: ['Steamboat Springs', 'Hayden', 'Oak Creek'] },
  { slug: 'summit-county', name: 'Summit County', cities: ['Keystone', 'Dillon', 'Frisco', 'Breckenridge', 'Silverthorne', 'Copper Mountain'] },
  { slug: 'pueblo', name: 'Pueblo', cities: ['Pueblo', 'Pueblo West'] },
  { slug: 'grand-valley', name: 'Grand Valley', cities: ['Grand Junction', 'Fruita', 'Palisade'] },
  { slug: 'durango', name: 'Durango', cities: ['Durango', 'Bayfield', 'Ignacio'] },
  { slug: 'telluride', name: 'Telluride', cities: ['Telluride', 'Mountain Village'] },
];

export const directory = defineDirectory({ brand: 'CampFit', region: 'Colorado', origin: 'https://camp.fit', item: 'camp', items: 'camps', areas });
export const areaName = (slug:string) => slug === statewide ? 'Colorado' : directory.name(slug);
export const staffAreas = directory.options;
