import { expect, it } from 'vitest';
import { exactDateSelection, parseRefreshSlugs } from '@/lib/admin/refresh-slugs';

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
  expect(parseRefreshSlugs('arts', 'retry-setup', 1)).toEqual(['arts']);
  expect(() => parseRefreshSlugs('a,b', 'retry-setup', 1)).toThrow();
  expect(parseRefreshSlugs('arts', 'retry-extraction', 1)).toEqual(['arts']);
  expect(() => parseRefreshSlugs('arts,', 'retry-extraction', 1)).toThrow();
  expect(parseRefreshSlugs('arts', 'stale-reviews', 1)).toEqual(['arts']);
  expect(() => parseRefreshSlugs('arts,', 'stale-reviews', 1)).toThrow();
});

it.each(['retry-match', 'retry-empty', 'check-facts', 'check-dates', 'stage-dates', 'discover-dates'])('requires explicit targets for %s', operation => {
  expect(parseRefreshSlugs('parks,arts', operation, 2)).toEqual(['parks', 'arts']);
  for (const input of [undefined, '', ' ', 'parks,', 'parks,arts,other']) {
    expect(() => parseRefreshSlugs(input, operation, 2)).toThrow();
  }
});

it('requires exactly one eligible date check per requested listing, regardless of order', () => {
  const requested = ['arts', 'parks'];
  const selected = [{ id: '1' }, { id: '2' }];
  const eligible = new Map([['1', 'parks'], ['2', 'arts']]);
  expect(exactDateSelection(requested, selected, eligible)).toBe(true);
  expect(exactDateSelection(requested, selected.slice(1), eligible)).toBe(false);
  expect(exactDateSelection(requested, selected, new Map([['2', 'arts']]))).toBe(false);
  expect(exactDateSelection(requested, selected, new Map([['1', 'arts'], ['2', 'arts']]))).toBe(false);
  expect(exactDateSelection([], [], eligible)).toBe(false);
});
