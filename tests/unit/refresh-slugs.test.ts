import { expect, it } from 'vitest';
import { parseRefreshSlugs } from '@/lib/admin/refresh-slugs';

it('leaves an omitted selector unbounded and deduplicates exact targets', () => {
  expect(parseRefreshSlugs('', 'refresh', 1)).toBeUndefined();
  expect(parseRefreshSlugs(undefined, 'retry-extraction', 1)).toBeUndefined();
  expect(parseRefreshSlugs(' studio-1, arts,studio-1 ', 'refresh', 2)).toEqual(['studio-1', 'arts']);
});

it.each([' ', ',', 'arts,', 'arts,,studio', 'arts*', 'https://example.org', 'arts,studio,extra'])(
  'refuses an invalid or oversized selector %j', input => {
    expect(() => parseRefreshSlugs(input, 'refresh', 2)).toThrow();
  },
);

it('never ignores a selector for another operation', () => {
  expect(parseRefreshSlugs('arts', 'retry-extraction', 1)).toEqual(['arts']);
  expect(() => parseRefreshSlugs('arts,', 'retry-extraction', 1)).toThrow();
  expect(() => parseRefreshSlugs('arts', 'stale-reviews', 1)).toThrow();
});

it.each(['retry-match', 'retry-empty'])('requires explicit targets for %s', operation => {
  expect(parseRefreshSlugs('parks,arts', operation, 2)).toEqual(['parks', 'arts']);
  for (const input of [undefined, '', ' ', 'parks,', 'parks,arts,other']) {
    expect(() => parseRefreshSlugs(input, operation, 2)).toThrow();
  }
});
