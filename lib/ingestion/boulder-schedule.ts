import { load } from 'cheerio';
import type { Camp } from '../types';
import { boulderWeeks } from './boulder-weeks';

// The page also advertises Anschutz. Require the correct campus link and
// exactly the document whose columns were compared with boulder-weeks.ts.
// A change to either PDF requires a new comparison, even at the same URL.
export function boulderSchedule(grades: keyof typeof boulderWeeks) {
  return grades === '9-12'
    ? {
        label: 'High School Class Schedule (CU Boulder)',
        url: 'https://www.colorado.edu/sciencediscovery/media/1641',
        hash: '3b6fb1fd64b159bb778ce24587bf7dd1d4d72011f860277dd1867328adc1e8a9',
      }
    : {
        label: 'K-8 Camp Schedule (CU Boulder)',
        url: 'https://www.colorado.edu/sciencediscovery/media/1645',
        hash: '4ce1ac3f950f18c7acb80fcddbbc249928cc939bd80bef7aa9d1e57ed2af1a79',
      };
}

export function linkedBoulderSchedule(html: string, base: string, grades: keyof typeof boulderWeeks) {
  const doc = boulderSchedule(grades);
  const $ = load(html);
  const main = $('main');
  main.find('style, script').remove();
  if (
    main.length !== 1 ||
    !/summer\s+2027\s+catalog/i.test(main.text()) ||
    /cancelled|canceled|postponed|rescheduled/i.test(main.text())
  )
    return;
  const links = main
    .find('a[href]')
    .filter((_, el) => $(el).text().trim().replace(/\s+/g, ' ') === doc.label);
  if (links.length === 1 && URL.parse(links.attr('href')!, base)?.href === doc.url) return doc;
}

const weeks = [
  ['06-01', '06-04'],
  ['06-07', '06-11'],
  ['06-14', '06-17'],
  ['06-21', '06-25'],
  ['06-28', '07-02'],
  ['07-12', '07-16'],
  ['07-19', '07-23'],
  ['07-26', '07-30'],
] as const;
const times = {
  '9-4': ['9:00 AM', '4:00 PM'],
  '1-4': ['1:00 PM', '4:00 PM'],
  '9-12': ['9:00 AM', '12:00 PM'],
  '9:30-3': ['9:30 AM', '3:00 PM'],
} as const;

export function compareBoulderSchedule(
  grades: keyof typeof boulderWeeks,
  hash: string | undefined,
  camp: Pick<Camp, 'city' | 'schedules'>,
) {
  if (camp.city !== 'Boulder' || hash !== boulderSchedule(grades).hash) return;
  const remaining = new Set<string>();
  for (const [title, hours, columns] of boulderWeeks[grades]) {
    for (const column of columns) {
      const [start, end] = weeks[column - 1];
      const [from, to] = times[hours];
      // June 14–17 ends on Thursday. Other full/afternoon camps close early on Fridays.
      const early = to === '4:00 PM' && end !== '06-17';
      const label = early ? title + ' (ends 4 PM, 3 PM Friday)' : title;
      remaining.add(JSON.stringify([label, '2027-' + start, '2027-' + end, from, early ? null : to]));
    }
  }
  const count = remaining.size;
  for (const s of camp.schedules.filter((s) => s.startDate?.startsWith('2027-'))) {
    if (!remaining.delete(JSON.stringify([s.label, s.startDate, s.endDate, s.startTime, s.endTime]))) return;
  }
  if (!remaining.size) return count;
}
