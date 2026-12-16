import { describe, expect, it } from 'vitest';
import { chatScope, cleanName, internalHref, likePattern, normalizeListingQuery } from '@/lib/admin/chat-tools';
import { COMMENT_MAX, parseChatFlag } from '@/lib/admin/chat-flag';

describe('admin chat report helpers', () => {
  it('scopes moderators to their own communities and admins to everything', () => {
    const base = { userId: 'u', email: 'u@campfit.test', isModerator: true };
    expect(chatScope({ ...base, isAdmin: true, communities: ['denver'] })).toBeUndefined();
    expect(chatScope({ ...base, isAdmin: false, communities: ['denver'] })).toEqual(['denver']);
    expect(chatScope({ ...base, isAdmin: false, communities: [] })).toEqual([]);
  });

  it('shortens names and removes links, addresses and control characters', () => {
    expect(cleanName('Clay https://evil.example/x?a=1 owner@evil.example Camp')).toBe('Clay Camp');
    expect(cleanName('www.evil.example Art')).toBe('Art');
    expect(cleanName('A\u202eB\u0000C [x](y) <b>')).toBe('A B C x (y) b');
    expect(cleanName('   ')).toBe('Unnamed listing');
    expect(cleanName(null, 'Deleted record')).toBe('Deleted record');
    const long = cleanName('x'.repeat(200));
    expect(long.length).toBe(60);
    expect(long.endsWith('…')).toBe(true);
  });

  it('allows only internal admin links', () => {
    expect(internalHref('/admin/camps/a')).toBe('/admin/camps/a');
    expect(internalHref('/admin?work=needs')).toBe('/admin?work=needs');
    expect(internalHref('/admin')).toBe('/admin');
    for (const bad of ['https://evil.example', '//evil.example/admin', '/administrator', '/admin/\\evil', '/camps/a', 'javascript:alert(1)'])
      expect(internalHref(bad)).toBe('/admin');
  });

  it('escapes LIKE wildcards and bounds the listing query', () => {
    expect(likePattern('50%')).toBe('%50\\%%');
    expect(likePattern('a_b\\c')).toBe('%a\\_b\\\\c%');
    expect(normalizeListingQuery('  Clay   Kiln ')).toBe('Clay Kiln');
    expect(normalizeListingQuery('x')).toBeNull();
    expect(normalizeListingQuery(undefined)).toBeNull();
    expect(normalizeListingQuery('x'.repeat(81))).toBeNull();
  });
});

describe('parseChatFlag', () => {
  const valid = { campId: 'camp-1', comment: ' Check the dates \r\n please ', confirmed: true };

  it('accepts a confirmed flag and normalizes the comment', () => {
    expect(parseChatFlag(valid)).toEqual({ input: { campId: 'camp-1', comment: 'Check the dates \n please' } });
  });

  it('rejects unconfirmed or malformed requests', () => {
    for (const body of [
      null,
      [],
      'text',
      { ...valid, confirmed: undefined },
      { ...valid, confirmed: 1 },
      { ...valid, campId: 7 },
      { ...valid, campId: '-x' },
      { ...valid, campId: 'a b' },
      { ...valid, comment: 'ab' },
      { ...valid, comment: 'x'.repeat(COMMENT_MAX + 1) },
      { ...valid, comment: 'bad\u0007bell' },
      { ...valid, comment: 'flip\u202eme' },
    ])
      expect(parseChatFlag(body)).toHaveProperty('error');
  });
});
