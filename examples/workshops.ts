// A separate, fictional consumer. No CampFit imports or accounts.
import { defineDirectory, matchChanges, parseSelection } from '@kontourai/directory';

export const site = defineDirectory({
  brand: 'Open Bench', origin: 'https://workshops.example', region: 'Front Range',
  item: 'workshop', items: 'workshops',
  areas: [
    { slug: 'north', name: 'North', cities: ['Boulder', 'Longmont'] },
    { slug: 'south', name: 'South', cities: ['Colorado Springs'] },
  ],
});

const workshops = [
  { slug: 'clay', name: 'Throw a stoneware bowl', city: 'Longmont', craft: 'Ceramics', level: 'Beginner', public: true },
  { slug: 'print', name: 'Carve a block print', city: 'Boulder', craft: 'Printing', level: 'Beginner', public: true },
  { slug: 'kiln', name: 'Kiln maintenance', city: 'Boulder', craft: 'Ceramics', level: 'Advanced', public: false },
  { slug: 'glaze', name: 'Mix a glaze', city: 'Colorado Springs', craft: 'Ceramics', level: 'Advanced', public: true },
];

export function browse(area: string, input: unknown, seen: string[] = []) {
  const filters = parseSelection({ craft: ['Ceramics', 'Printing'], level: ['Beginner', 'Advanced'] }, input);
  if (!filters) throw new Error('Invalid workshop filters');
  const visible = workshops.filter(w => w.public && site.includes(area, w.city)
    && (!filters.craft || filters.craft === w.craft) && (!filters.level || filters.level === w.level));
  const changes = matchChanges(visible, row => row.slug, seen);
  const list = site.itemList(changes.all.map(w => ({ name: w.name, path: '/' + area + '.html#' + w.slug })));
  return { ...changes, list };
}
