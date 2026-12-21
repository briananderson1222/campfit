import { describe, expect, it } from 'vitest';
import { continueExploring, personalShortcuts, type FollowRow } from '@/lib/home-personal';
import { clearRecent, readRecent, rememberSearch, takeRecentRestore } from '@/lib/recent-searches';
import { parsePreferences } from '@/lib/follow-filters';
import { browseOptions } from '@/lib/camp-search';
import { readHomeZip, removeHomeZip, saveHomeZip } from '@/lib/home-zip';

const communities = [
  { communitySlug: 'denver', displayName: 'Denver', count: 40 },
  { communitySlug: 'boulder', displayName: 'Boulder', count: 12 },
  { communitySlug: 'austin', displayName: 'Austin', count: 4 },
  { communitySlug: 'albuquerque', displayName: 'Albuquerque', count: 0 },
];

describe('home shortcuts from a parent’s follows', () => {
  const rows: FollowRow[] = [
    { communitySlug: 'boulder', filters: { category: 'ARTS' } },
    { communitySlug: 'boulder', filters: {} },
    { communitySlug: 'austin', filters: { campId: 'camp-1', sessionYear: 2027 } },
    { communitySlug: 'colorado', filters: { cities: ['Longmont', 'Erie'], week: '2027-06-07' } },
    { communitySlug: 'albuquerque', filters: { category: 'SPORTS' } },
    { communitySlug: 'retired-area', filters: {} },
    { communitySlug: 'boulder', filters: { category: 'ARTS' } },
  ];

  it('lists each live area once, most recent first, with its label and count', () => {
    expect(personalShortcuts(rows, communities).areas).toEqual([
      { slug: 'boulder', href: '/c/boulder', label: 'Boulder', count: 12 },
      { slug: 'austin', href: '/c/austin', label: 'Austin, TX', count: 4 },
      { slug: 'colorado', href: '/c/colorado', label: 'Colorado', count: 52 },
    ]);
  });

  it('offers filtered searches once each, never camp follows, plain area follows or empty areas', () => {
    const { searches } = personalShortcuts(rows, communities);
    expect(searches.map((s) => [s.area, s.href])).toEqual([
      ['boulder', '/c/boulder#saved-search'],
      ['colorado', '/c/colorado?city=Longmont&city=Erie#saved-search'],
    ]);
    expect(searches[0]).toMatchObject({ name: 'Boulder', filters: { category: 'ARTS' } });
    expect(searches[1].label).toContain('Longmont, Erie');
  });

  it('shows nothing without follows or listings', () => {
    expect(personalShortcuts([], communities)).toEqual({ areas: [], searches: [] });
    expect(personalShortcuts(rows, [])).toEqual({ areas: [], searches: [] });
    expect(personalShortcuts([{ communitySlug: 'colorado', filters: {} }], communities.slice(2)).areas).toEqual([]);
  });
});

const store = () => {
  const data = new Map<string, string>();
  return {
    data,
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};
const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };

describe('recent searches in this tab', () => {
  it('keeps structured filters per account, newest first, without typed text, location or camp ids', () => {
    const s = store();
    const chosen = { category: 'ARTS', query: 'secret text', near: { zip: '80206' }, campId: 'camp-1' } as never;
    expect(rememberSearch(s, 'parent-a', 'boulder', chosen)).toBe(true);
    expect(rememberSearch(s, 'parent-a', 'colorado', { cities: ['Erie'], week: '2027-06-07' })).toBe(true);
    expect(rememberSearch(s, 'parent-a', 'boulder', { category: 'ARTS' })).toBe(true);
    expect(rememberSearch(s, 'parent-a', 'denver', {})).toBe(false);
    expect(rememberSearch(s, '', 'denver', { category: 'ARTS' })).toBe(false);
    expect([...s.data.values()].join()).not.toMatch(/secret|80206|camp-1/);
    expect(readRecent(s, 'parent-a')).toEqual([
      { area: 'boulder', filters: { category: 'ARTS' } },
      { area: 'colorado', filters: { cities: ['Erie'], week: '2027-06-07' } },
    ]);
    expect(readRecent(s, 'parent-b')).toEqual([]);
  });

  it('drops malformed rows and fields instead of failing', () => {
    const s = store();
    s.setItem('campfit:recent-searches:v1:parent-a', JSON.stringify([
      { area: 'boulder', filters: { cities: 'x', week: 3, grade: '2', category: 'ARTS' } },
      { area: '../admin', filters: {} }, null, 'x', { area: 'denver', filters: [1] },
    ]));
    expect(readRecent(s, 'parent-a')).toEqual([{ area: 'boulder', filters: { category: 'ARTS' } }, { area: 'denver', filters: {} }]);
    s.setItem('campfit:recent-searches:v1:parent-a', '{not json');
    expect(readRecent(s, 'parent-a')).toEqual([]);
    expect(readRecent(blocked, 'parent-a')).toEqual([]);
    expect(rememberSearch(blocked, 'parent-a', 'boulder', { category: 'ARTS' })).toBe(false);
  });

  it('clears one account or, on sign-out, every account in the tab', () => {
    const s = store();
    s.setItem('unrelated', 'keep');
    rememberSearch(s, 'parent-a', 'boulder', { category: 'ARTS' });
    rememberSearch(s, 'parent-b', 'boulder', { category: 'SPORTS' });
    clearRecent(s, 'parent-a');
    expect(readRecent(s, 'parent-a')).toEqual([]);
    expect(readRecent(s, 'parent-b')).toHaveLength(1);
    clearRecent(s);
    expect([...s.data.keys()]).toEqual(['unrelated']);
    expect(() => clearRecent(blocked as never)).not.toThrow();
  });

  it('lists recent searches first, then followed ones, once each whatever the key order', () => {
    const followed = personalShortcuts([
      { communitySlug: 'boulder', filters: { week: '2027-06-07', category: 'ARTS' } },
      { communitySlug: 'denver', filters: { category: 'SPORTS' } },
    ], communities).searches;
    const rows = continueExploring([
      { area: 'boulder', filters: { category: 'ARTS', week: '2027-06-07' } },
      { area: 'albuquerque', filters: { category: 'ARTS' } },
      { area: 'retired-area', filters: { category: 'ARTS' } },
    ], followed, communities);
    expect(rows.map((r) => [r.href, !!r.recent])).toEqual([
      ['/c/boulder#recent-search', true],
      ['/c/denver#saved-search', false],
    ]);
    expect(continueExploring([{ area: 'colorado', filters: { cities: ['Erie'] } }], [], communities)[0].href)
      .toBe('/c/colorado?city=Erie#recent-search');
  });
});

describe('reopening a recent search', () => {
  const options = browseOptions([]);
  const leave = (s: ReturnType<typeof store>, data: unknown, expires = Date.now() + 60000) =>
    s.setItem('pendingRecent', JSON.stringify({ data, expires }));

  it('restores schedule-pending searches, which a follow still refuses', () => {
    expect(parsePreferences({ dateView: 'pending' }, options)).toBeNull();
    expect(parsePreferences({ dateView: 'pending' }, options, { pending: true })).toEqual({ dateView: 'pending' });
    const s = store();
    leave(s, { area: 'boulder', filters: { dateView: 'pending' } });
    expect(takeRecentRestore(s, 'boulder', options)).toEqual({ dateView: 'pending', ageGroup: undefined });
    expect(s.getItem('pendingRecent')).toBeNull();
  });

  it('restores an area filter once, for its own area, within a minute', () => {
    const s = store();
    leave(s, { area: 'boulder', filters: { grade: 3, dayHours: '09-16' } });
    expect(takeRecentRestore(s, 'boulder', options)).toMatchObject({ dayHours: '09-16', ageGroup: { minGrade: 3 } });
    expect(takeRecentRestore(s, 'boulder', options)).toBeUndefined();
    leave(s, { area: 'boulder', filters: { dayHours: '09-16' } });
    expect(takeRecentRestore(s, 'denver', options)).toBeUndefined();
    leave(s, { area: 'boulder', filters: { dayHours: '09-16' } }, Date.now() - 1);
    expect(takeRecentRestore(s, 'boulder', options)).toBeUndefined();
    leave(s, { area: 'boulder', filters: { category: 'NOT_OFFERED' } });
    expect(takeRecentRestore(s, 'boulder', options)).toBeUndefined();
    s.setItem('pendingRecent', '{oops');
    expect(takeRecentRestore(s, 'boulder', options)).toBeUndefined();
    expect(takeRecentRestore(blocked, 'boulder', options)).toBeUndefined();
  });
});

describe('home ZIP on this device', () => {
  it('saves only a supported ZIP, under one account, and removes it', () => {
    const s = store();
    for (const bad of ['8020', '802066', '99999', 'abcde', '']) expect(saveHomeZip(s, 'parent-a', bad)).toBe(false);
    expect(s.data.size).toBe(0);
    expect(saveHomeZip(s, 'parent-a', '80206')).toBe(true);
    expect(saveHomeZip(s, 'parent-b', '78701')).toBe(true);
    expect(readHomeZip(s, 'parent-a')).toBe('80206');
    expect(readHomeZip(s, 'parent-b')).toBe('78701');
    expect(readHomeZip(s, '')).toBeUndefined();
    expect(saveHomeZip(s, '', '80206')).toBe(false);
    removeHomeZip(s, 'parent-a');
    expect(readHomeZip(s, 'parent-a')).toBeUndefined();
    expect(readHomeZip(s, 'parent-b')).toBe('78701');
  });

  it('ignores tampered values and restricted storage', () => {
    const s = store();
    s.setItem('campfit:home-zip:v1:parent-a', '80206 <script>');
    expect(readHomeZip(s, 'parent-a')).toBeUndefined();
    expect(readHomeZip(blocked, 'parent-a')).toBeUndefined();
    expect(saveHomeZip(blocked, 'parent-a', '80206')).toBe(false);
    expect(removeHomeZip(blocked, 'parent-a')).toBe(false);
    // A browser that ignores removal is reported, so the page never claims it is gone.
    const sticky = { ...store(), getItem: () => '80206', removeItem: () => undefined };
    expect(removeHomeZip(sticky, 'parent-a')).toBe(false);
    const ok = store();
    saveHomeZip(ok, 'parent-a', '80206');
    expect(removeHomeZip(ok, 'parent-a')).toBe(true);
    expect(saveHomeZip(undefined, 'parent-a', '80206')).toBe(false);
  });
});
