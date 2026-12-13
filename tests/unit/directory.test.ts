import { describe, expect, it } from 'vitest';
import { areaCards, defineDirectory, matchChanges, parseSelection, selectedScope } from '@kontourai/directory';
import { directory } from '@/lib/communities';
import { publicEvent } from '@/lib/public-metrics';

describe('directory boundaries', () => {
  it('matches only venues in the source area and keeps the full Denver coverage', () => {
    expect(directory.includes('denver', 'Highlands Ranch')).toBe(true);
    expect(directory.includes('denver', 'Boulder')).toBe(false);
    expect(directory.includes('northern-colorado', ' fort   COLLINS ')).toBe(true);
    expect(directory.includes('boulder', 'Longmont')).toBe(true);
    expect(directory.includes('unknown', 'Denver')).toBe(false);
    expect(directory.includes('boulder', '')).toBe(false);
    expect(directory.options(['old-area', 'boulder'])).toHaveLength(directory.areas.length + 1);
  });

  it('keeps empty and disallowed scopes separate from global admin access', () => {
    expect(selectedScope(undefined)).toBeUndefined();
    expect(selectedScope(undefined, 'boulder')).toEqual(['boulder']);
    expect(selectedScope([], 'boulder')).toEqual([]);
    expect(selectedScope([])).toEqual([]);
    expect(selectedScope(['denver'], 'boulder')).toEqual([]);
    expect(selectedScope(['denver', 'boulder'], 'boulder')).toEqual(['boulder']);
  });

  it('puts matching cities first and omits empty areas', () => {
    const area = { displayName: 'Northern Colorado', communitySlug: 'northern-colorado', cities: ['Greeley', 'Fort Collins'], count: 2 };
    expect(areaCards([area, { ...area, count: 0 }], '  FORT ', 1)).toEqual([{ ...area, visible: ['Fort Collins'], remaining: 1 }]);
    expect(areaCards([area], 'denver')).toEqual([]);
  });

  it('validates canonical origins, duplicate area keys and supported facet values', () => {
    expect(() => defineDirectory({ ...directory, areas: [directory.areas[0], directory.areas[0]] })).toThrow();
    expect(() => directory.canonical('//example.org/')).toThrow();
    const allowed = { cost: [10, 30] };
    expect(parseSelection(allowed, { cost: 10 })).toEqual({ cost: 10 });
    for (const value of [{ cost: '10' }, { cost: null }, { query: 'name' }, { constructor: 'x' }, [], null]) {
      expect(parseSelection(allowed, value)).toBeNull();
    }
  });

  it('ignores previously seen, reordered and duplicate identities', () => {
    const result = matchChanges(['x', 'x', 'a', 'b'], id => id, ['b','a']);
    expect(result.ids).toEqual(['x','a','b']);
    expect(result.added).toEqual(['x']);
  });

  it('keeps private paths and user-entered values out of metrics', () => {
    const origin = 'https://camp.fit';
    for (const url of ['/admin/camps', '/dashboard', '/invite?code=secret', '/auth/callback', '/api/follows', 'https://example.org/']) {
      expect(publicEvent({ url }, origin)).toBeNull();
    }
    expect(publicEvent({ type: 'pageview', url: '/c/pikes-peak/compare?camps=x#notes' }, origin))
      .toEqual({ type: 'pageview', url: origin + '/c/pikes-peak/compare' });
  });
});

it('serves independent workshop listings, filters, links and new matches', async () => {
  const { browse, site } = await import('../../examples/workshops');
  const first = browse('north', { craft: 'Ceramics' });
  expect(first.ids).toEqual(['clay']);
  expect(site.countLabel(first.all.length)).toBe('1 workshop');
  expect(first.list.itemListElement[0].url).toBe('https://workshops.example/north.html#clay');
  expect(browse('north', {}, first.ids).added.map(w => w.slug)).toEqual(['print']);
  expect(browse('south', { level: 'Advanced' }).ids).toEqual(['glaze']);
  expect(() => browse('north', { grade: 1 })).toThrow();
});
