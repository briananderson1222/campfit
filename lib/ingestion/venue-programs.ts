import { prepareAndChunk, type ExtractionProposal } from '@kontourai/traverse';
import catalog from '../../scripts/front-range-2027.json';
import { summerYear } from '../types';
import { clockMinutes, readTimes } from './session-time';
import type { SnapshotProvider } from './traverse-fetch-extract';
import type { AssembledItem } from './traverse-item-grouping';
import { venueReader } from './program-headings';

// The venue suffix belongs to CampFit. Only remove it for the four reviewed
// records on this exact page. No fuzzy matching across branches or programs.
const programs = catalog.programs.map((p) => ({ ...p, heading: p.name.replace(/ at Barr Lake$/, '') }));
export function venueHeading(url: string, community: string, slug: string, listing: string) {
  if (community !== 'denver' || url !== catalog.source.url) return;
  return programs.find((p) => p.slug === slug && p.name === listing)?.heading;
}

// Read one complete day-camp block, including its physical venue. The rest
// of this page also advertises other cities, overnight trips and school breaks.
function readBlock(text: string, name: string) {
  const heading = '### ' + name;
  const blocks = text.split(/(?=^#{1,6} )/m).filter((section) => section.startsWith(heading + '\n'));
  if (
    blocks.length !== 1 ||
    text.split('\n').filter(
      (line) =>
        line
          .replace(/^#+\s*/, '')
          .trim()
          .toLowerCase() === name.toLowerCase(),
    ).length !== 1
  )
    return;
  const section = blocks[0];
  if (/\b(?:cancelled|canceled|rescheduled|postponed)\b/i.test(section)) return;
  if (section.match(/^(?:Ages|When|Tuition|Location):/gm)?.length !== 4) return;
  const [age, when, tuition, location] = section
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(1, 5);
  const ages = /^Ages: (\d{1,2})[-–](\d{1,2})$/.exec(age);
  const dates = /^When: (June|July|August) (\d{1,2})[-–](\d{1,2}), (20\d\d)\. (.+) Daily\.?$/.exec(when);
  const fee = /^Tuition: \$([1-9]\d{0,3})\/week(?:; scholarships are available\.?)?$/.exec(tuition);
  if (!ages || !dates || !fee || !/^Location:\s.+, 14500 Lark Bunting Lane, Brighton, CO$/.test(location)) return;
  if (+ages[1] > +ages[2] || +ages[2] > 18 || +dates[4] !== summerYear(new Date())) return;
  const times = readTimes(dates[5]);
  if (times.ranges.length !== 1 || times.times.size !== 2) return;
  if (clockMinutes(times.ranges[0].start)! >= clockMinutes(times.ranges[0].end)!) return;
  const month = ['June', 'July', 'August'].indexOf(dates[1]) + 6;
  const day = (d: string) => dates[4] + '-0' + month + '-' + d.padStart(2, '0');
  const first = day(dates[2]),
    last = day(dates[3]);
  if (
    +dates[3] - +dates[2] !== 4 ||
    new Date(first).getUTCDay() !== 1 ||
    new Date(last).getUTCMonth() !== month - 1
  )
    return;
  const block = section.slice(0, section.indexOf(location) + location.length);
  if (!block.includes(tuition) || !block.includes(when) || !block.includes(age)) return;
  return {
    name,
    heading,
    block,
    age,
    when,
    tuition,
    minAge: +ages[1],
    maxAge: +ages[2],
    amount: +fee[1],
    startDate: first,
    endDate: last,
    startTime: times.ranges[0].start,
    endTime: times.ranges[0].end,
  };
}

export const venueProgramProvider: SnapshotProvider = (snapshot) => {
  if (snapshot.url !== catalog.source.url || snapshot.contentType !== 'html') return;
  const { fullText } = prepareAndChunk(snapshot.body, 'html');
  const blocks = programs.map((p) => readBlock(fullText, p.heading));
  return {
    name: venueReader,
    async extract({ content }) {
      const proposals: ExtractionProposal[] = [];
      for (const [i, row] of blocks.entries()) {
        if (!row || !content.includes(row.block)) continue;
        const push = (path: string, candidateValue: string | number, excerpt: string) => {
          const start = content.indexOf(row.block) + row.block.indexOf(excerpt);
          proposals.push({
            fieldPath: 'items[].' + path,
            pathIndices: path === 'name' ? [i] : [i, 0],
            candidateValue,
            provenance: { excerpt, locator: 'chars:' + start + '-' + (start + excerpt.length) },
            extractor: venueReader,
          });
        };
        push('name', row.name, row.heading);
        for (const key of ['minAge', 'maxAge'] as const) push('ageGroups[].' + key, row[key], row.age);
        for (const key of ['startDate', 'endDate', 'startTime', 'endTime'] as const)
          push('schedules[].' + key, row[key], row.when);
        push('pricing[].amount', row.amount, row.tuition);
        push('pricing[].unit', 'PER_WEEK', row.tuition);
      }
      return { proposals, raw: { model: venueReader, tokensUsed: 0, response: '' } };
    },
  };
};

export function completeVenueProgram(item: AssembledItem) {
  const [ages] = item.ageGroups,
    [week] = item.schedules;
  return (
    item.ageGroups.length === 1 &&
    ages.minAge != null &&
    ages.maxAge != null &&
    item.schedules.length === 1 &&
    week.startDate &&
    week.endDate &&
    week.startTime &&
    week.endTime &&
    item.pricing.length === 1 &&
    item.pricing[0].unit === 'PER_WEEK'
  );
}
