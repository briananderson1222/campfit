import type { ExtractionProposal } from '@kontourai/traverse';
import { expect, it } from 'vitest';
import type { Camp } from '@/lib/types';
import { assembleItems } from '@/lib/ingestion/traverse-item-grouping';
import { itemToProposedChanges } from '@/lib/ingestion/traverse-extractor';
import { assembledItemToDiffInputs } from '@/lib/ingestion/traverse-diff-inputs';
import { computeDiff } from '@/lib/ingestion/diff-engine';

function quote(field: string, candidateValue: string, excerpt = candidateValue, text = excerpt): ExtractionProposal {
  const start = text.indexOf(excerpt);
  return { fieldPath: 'items[].' + field, pathIndices: field.includes('[]') ? [0, 0] : [0], candidateValue,
    provenance: { excerpt, locator: 'chars:' + start + '-' + (start + excerpt.length) }, extractor: 'test' };
}

it('ignores a quoted city under a review heading before checking conflicting facts', () => {
  const preparedText = '## Parent reviews\nA great experience!\nWe visited Orange Beach.\n## Location\nAustin';
  const text = 'It was a wonderful experience for my son.';
  const [item] = assembleItems([
    quote('city', 'Orange Beach', 'Orange Beach', preparedText), quote('city', 'Austin', 'Austin', preparedText),
    quote('interestingDetails', text), quote('categories[]', 'ARTS', 'My daughter loved art!'),
  ], { preparedText });
  expect(assembledItemToDiffInputs(item!).extracted).toEqual({ city: 'Austin' });
  expect(Object.keys(itemToProposedChanges(item!))).toEqual(['city']);
  expect(item!.conflictingValues).toEqual({});
  expect(item!.operatorWarnings.join(' ')).toContain('testimonial');
  expect(item!.allProposals).toHaveLength(4);
});

it('screens direct evidence without treating a provider FAQ as a review', () => {
  const changes = computeDiff({} as Camp, { city: 'Orange Beach', description: 'Bring lunch.' }, {}, {
    city: 'My daughter loved Orange Beach.', description: 'What should my child bring? Bring lunch.',
  });
  expect(Object.keys(changes)).toEqual(['description']);
});

it.each([
  ['Camp Invention at Roxborough Intermediate School', 'Camp Invention: Gear-Up'],
  ['Austin Sunshine Camps Overnight Summer Camp at Zilker Park', 'Summer Camp'],
  ['Mission Wild Summer Camp at Garey Park', 'Mission Wild Summer Camp'],
  ['UT Physics & Math Camp', 'Physics & Math Camp'],
])('keeps the more specific program name %s', (name, heading) => {
  const [item] = assembleItems([quote('name', heading)]);
  expect(itemToProposedChanges(item!, { name }).name).toBeUndefined();
  expect(computeDiff({ name } as Camp, { name: heading }, {}).name).toBeUndefined();
});

it('still proposes genuine renames and more specific names for review', () => {
  for (const name of ['North Robotics', 'Art Camp at Sunset Park']) {
    expect(computeDiff({ name: 'Art Camp' } as Camp, { name }, {}).name?.new).toBe(name);
  }
});

it('withholds a whole list when one fee cell is from a testimonial', () => {
  const amount = { ...quote('pricing[].amount', '40', '$40 per day'), candidateValue: 40 };
  const unit = quote('pricing[].unit', 'PER_DAY', '$40 per day');
  const second = { ...amount, pathIndices: [0, 1], candidateValue: 60 };
  const review = { ...quote('pricing[].unit', 'PER_DAY', 'My son loved the $60 day!'), pathIndices: [0, 1] };
  const [item] = assembleItems([amount, unit, second, review]);
  expect(item!.pricing).toEqual([]);
  expect(item!.operatorWarnings.join(' ')).toContain('testimonial evidence for pricing');
  expect(itemToProposedChanges(item!).pricing).toBeUndefined();
});
