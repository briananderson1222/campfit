import { prepareAndChunk, type ExtractionProposal } from '@kontourai/traverse';
import { load } from 'cheerio';
import { summerYear } from '@/lib/types';
import { lakewoodHeadings, sectionReader } from './program-headings';
import { priorCalendar } from './schedule-documents';
import type { SnapshotProvider } from './traverse-fetch-extract';
import type { AssembledItem } from './traverse-item-grouping';

// Lakewood publishes break camps, summer day camps and therapeutic programs
// on one page. Read only the reviewed block, with no fields shared across it.
function sections(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const start = lines.indexOf('## Camp Descriptions');
  const end = lines.indexOf('### How to Register:', start + 1);
  if (start < 0 || end < 0 || start !== lines.lastIndexOf('## Camp Descriptions')) return [];
  const block = lines.slice(start + 1, end);
  if (block.filter(line => line.startsWith('#')).length !== lakewoodHeadings.length * 2) return [];

  if (block.some(line => !line.startsWith('#') && /\b(?:ages?|grades?|months?|years? old)\b/i.test(line))) return [];

  const rows = [];
  for (const name of lakewoodHeadings) {
    const heading = '## ' + name;
    const i = block.indexOf(heading);
    if (i < 0 || lines.filter(line => line.toLowerCase() === heading.toLowerCase()).length !== 1) return [];
    const ageLine = block[i + 1] ?? '';
    const match = /^### For (?:children|youth) (ages (\d{1,2})[-–](\d{1,2}))$/.exec(ageLine);
    if (!match || Number(match[2]) > Number(match[3]) || Number(match[3]) > 18) return [];
    const ages = match[1];
    // A repeat could put an otherwise valid citation under another heading.
    if (text.indexOf(ages) !== text.lastIndexOf(ages)) return [];
    rows.push({ name, heading, ages, minAge: Number(match[2]), maxAge: Number(match[3]) });
  }
  return rows;
}

// Lakewood now omits the year on the registration notice. Require the city
// PDF and embedded guide to agree before treating the guide as historical.
// Iframe sources aren't part of the prepared text. Never fetch them here.
function earlierGuide(body: string, url: string, text: string, season: number) {
  const $ = load(body);
  const frames = $('iframe[src]').toArray().map(node => $(node).attr('src')!);
  const current = (s: string) => [...s.matchAll(/(?<!\d)20\d\d(?!\d)/g)].some(m => Number(m[0]) >= season);
  if (current(text) || frames.some(current)) return false;
  if (!frames.length) return /Registration for 20\d\d camps is open now\./.test(text);
  if (frames.length !== 1) return false;
  const embed = URL.parse(frames[0]);
  if (embed?.origin !== 'https://e.issuu.com' || embed.pathname !== '/embed.html' ||
      embed.searchParams.get('u') !== 'cityoflakewood') return false;
  const year = /^lakewood_(20\d\d)_summer_camps_guide$/.exec(embed.searchParams.get('d') ?? '')?.[1];
  if (!year || Number(year) >= season) return false;
  const source = new URL(url);
  const years = new Set<string>();
  for (const node of $('a[href]').toArray()) {
    const pdf = URL.parse($(node).attr('href')!, source);
    if (pdf?.origin !== source.origin) continue;
    const copy = /\/accessibility-copy-of-camps-guide-(20\d\d)\.pdf$/.exec(pdf.pathname);
    if (copy) years.add(copy[1]);
  }
  return years.size === 1 && years.has(year);
}

// Called only for a matching community, URL, listing name and slug.
export const priorGuideProvider: SnapshotProvider = snapshot => {
  const season = summerYear(new Date());
  if (snapshot.contentType !== 'html' || !priorCalendar(snapshot.body, snapshot.url, season)) return;
  const { fullText } = prepareAndChunk(snapshot.body, 'html');
  if (!earlierGuide(snapshot.body, snapshot.url, fullText, season)) return;

  const rows = sections(fullText);
  return {
    name: sectionReader,
    async extract({ content }) {
      const proposals: ExtractionProposal[] = [];
      function cite(excerpt: string) {
        const start = content.indexOf(excerpt);
        return { excerpt, locator: 'chars:' + start + '-' + (start + excerpt.length) };
      }
      for (const [i, row] of rows.entries()) {
        // Traverse may split the page into structural chunks. Never join
        // a heading from one request to an age range from a different one.
        if (!content.includes(row.heading) || !content.includes(row.ages)) continue;
        proposals.push({
          fieldPath: 'items[].name', pathIndices: [i], candidateValue: row.name,
          provenance: cite(row.heading), extractor: sectionReader,
        });
        for (const bound of ['minAge', 'maxAge'] as const) {
          proposals.push({
            fieldPath: 'items[].ageGroups[].' + bound, pathIndices: [i, 0], candidateValue: row[bound],
            provenance: cite(row.ages), extractor: sectionReader,
          });
        }
      }
      return { proposals, raw: { model: sectionReader, tokensUsed: 0, response: '' } };
    },
  };
};

export function completeProgramAges(items: AssembledItem[]) {
  return items.length === lakewoodHeadings.length && lakewoodHeadings.every(heading =>
    items.some(item => item.scalars.name?.candidateValue === heading && !item.multiProgram &&
      item.ageGroups.length === 1 && item.ageGroups[0].minAge != null && item.ageGroups[0].maxAge != null));
}
