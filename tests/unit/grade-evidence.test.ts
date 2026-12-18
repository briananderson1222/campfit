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
