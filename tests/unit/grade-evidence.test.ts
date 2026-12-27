import type { ExtractionProposal } from '@kontourai/traverse';
import { expect, it } from 'vitest';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';
import { itemToProposedChanges } from '@/lib/ingestion/traverse-extractor';
import { assembledItemToDiffInputs } from '@/lib/ingestion/traverse-diff-inputs';

function field(name: string, value: number, excerpt: string, row = 0): ExtractionProposal {
  return { fieldPath: 'items[].ageGroups[].' + name, pathIndices: [0, row], candidateValue: value,
    provenance: { excerpt, locator: 'chars:0-' + excerpt.length }, extractor: 'test' };
}
function grades(text: string, min: number, max: number, row = 0) {
  return [field('minGrade', min, text, row), field('maxGrade', max, text, row)];
}

it.each([
  ['children entering kindergarten through sixth grade', 0, 6],
  ['Grades 4–6', 4, 6],
  ['Entering Pre-K – 2nd grade', -1, 2],
  ['1st through 12th grades', 1, 12],
  ['Kindergarten only', 0, 0],
  ['Open To 1st - 6th Graders', 1, 6],
  ['2nd - 5th grade Graders', 2, 5],
] as const)('keeps the stated grades in both proposal paths for %s', (label, minGrade, maxGrade) => {
  const [item] = assembleItems(grades(label, minGrade, maxGrade));
  const expected = [{ label, minGrade, maxGrade, minAge: null, maxAge: null }];
  expect(assembledItemToDiffInputs(item!).extracted.ageGroups).toEqual(expected);
  expect(itemToProposedChanges(item!, {}, 'https://example.org').ageGroups?.new).toEqual(expected);
});

it('keeps different grade bands with no age bounds distinct', () => {
  const [item] = assembleItems([...grades('K–3', 0, 3), ...grades('Grades 4–6', 4, 6, 1)]);
  expect(item!.ageGroups.map(g => g.maxGrade)).toEqual([3, 6]);
});

it('withholds the whole eligibility list if grades and ages were confused or a bound is missing', () => {
  for (const bad of [
    grades('ages 7-10', 7, 10), grades('Grades 1–4 and grades 6–8', 1, 8),
    grades('1st - 4th graders and 6th graders', 1, 4), grades('Open to 7 - 10 year olds', 7, 10),
    grades('Grades 1–4 and 6', 1, 4), grades('Grades 1, 3–5', 3, 5),
    grades('Grades K–6', 0, 8), [field('minGrade', 1, 'Grades 1–4')],
    [field('minGrade', 1, 'Grades 1–4'), field('maxGrade', 6, 'Grades 2–6')],
    [field('minAge', 5, 'entering kindergarten through sixth grade'), field('maxAge', 12, 'entering kindergarten through sixth grade')],
  ]) {
    const [item] = assembleItems([...bad, ...grades('Grades 9–10', 9, 10, 1)]);
    expect(item!.ageGroups).toEqual([]);
    expect(item!.operatorWarnings.join(' ')).toContain('Eligibility change withheld');
  }
});

function named(name: string): ExtractionProposal {
  return { fieldPath: 'items[].name', pathIndices: [0], candidateValue: name,
    provenance: { excerpt: name, locator: 'chars:0-' + name.length }, extractor: 'test' };
}

it.each(['Leaders-in-Training', 'Counselors in Training', 'CIT', 'LIT'])(
  'separates %s eligibility from camper grades, even when only the range is quoted', role => {
    const preparedText = 'Campers: Grades K–6; ' + role + ': Grades 7–9';
    const input = [...grades('Grades K–6', 0, 6), ...grades('Grades 7–9', 7, 9, 1)];
    for (const p of input) {
      const start = preparedText.indexOf(p.provenance.excerpt);
      p.provenance.locator = 'chars:' + start + '-' + (start + p.provenance.excerpt.length);
    }
    const [item] = assembleItems(input, { preparedText });
    const expected = [{ label: 'Grades K–6', minGrade: 0, maxGrade: 6, minAge: null, maxAge: null }];
    expect(assembledItemToDiffInputs(item!).extracted.ageGroups).toEqual(expected);
    expect(itemToProposedChanges(item!).ageGroups?.new).toEqual(expected);
    expect(item!.operatorWarnings.join(' ')).toContain('Training eligibility');
  },
);

it('keeps training bands on their own listing and out of combined camper programs', async () => {
  const { selectTargetItem } = await import('@/lib/ingestion/traverse-recrawl-adapter');
  const leader = 'Science Camp Leaders-in-Training';
  const range = grades('Leaders-in-Training: Grades 7–9', 7, 9);
  const [training] = assembleItems([named(leader), ...range]);
  const [campers] = assembleItems([named('Science Camp'), ...grades('Grades K–6', 0, 6)]);
  expect(training!.ageGroups[0]?.minGrade).toBe(7);
  expect(assembleItems(range)[0]!.ageGroups).toEqual([]);
  expect(selectTargetItem([training!], 'Science Camp')).toHaveProperty('reason', 'program-mismatch');
  expect(selectTargetItem([training!, campers!], 'Science Camp')).toEqual({ item: campers });
  expect(selectTargetItem([training!, campers!], leader)).toEqual({ item: training });
  expect(assembleItems([named('Leadership Camp'), ...grades('Grades 7–9', 7, 9)])[0]!.ageGroups).toHaveLength(1);
});
