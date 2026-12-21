import { describe, expect, it } from 'vitest';
import { freeSaveLimitFor, MAX_FREE_SAVE_LIMIT, rewardProgress } from '@/lib/save-limits';
import { sameMailbox } from '@/lib/referrals';
import { inviteCopy } from '@/components/invite-copy';

describe('referral save limits', () => {
  it('start at 5 and add 5 per qualified connection up to 25', () => {
    expect([0, 1, 2, 3, 4, 5, 40].map(freeSaveLimitFor)).toEqual([5, 10, 15, 20, 25, 25, 25]);
    expect([-1, NaN, Infinity, 1.9].map(freeSaveLimitFor)).toEqual([5, 5, 5, 10]);
    expect(MAX_FREE_SAVE_LIMIT).toBe(25);
  });

  it('describe progress and the next reward from a limit', () => {
    expect(rewardProgress(5)).toEqual({ limit: 5, earned: 0, steps: 4, maxed: false, next: 10 });
    expect(rewardProgress(15)).toEqual({ limit: 15, earned: 2, steps: 4, maxed: false, next: 20 });
    expect(rewardProgress(25)).toMatchObject({ earned: 4, maxed: true, next: null });
    expect(rewardProgress(99)).toMatchObject({ limit: 25, maxed: true });
    expect(rewardProgress(0)).toMatchObject({ limit: 5, earned: 0 });
  });
});

describe('self-referral mailbox check', () => {
  it('treats case, +tags and Gmail dots as the same mailbox', () => {
    expect(sameMailbox('Parent@Example.org', 'parent+camp@example.org')).toBe(true);
    expect(sameMailbox('a.b.c@gmail.com', 'abc+x@googlemail.com')).toBe(true);
    expect(sameMailbox('a.b@example.org', 'ab@example.org')).toBe(false);
    expect(sameMailbox('parent@example.org', 'parent@example.com')).toBe(false);
  });
});

describe('invite copy', () => {
  it('has the same keys and reward numbers in English and Spanish', () => {
    const en = inviteCopy('en');
    const es = inviteCopy('es');
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    expect(en.progress(15, 25)).toBe('15 of 25 free saves unlocked');
    expect(es.progress(15, 25)).toContain('15 de 25');
    for (const copy of [en, es]) {
      expect(copy.rewardRule).toMatch(/5/);
      expect(copy.askReward).toMatch(/5/);
      expect(JSON.stringify(copy)).not.toMatch(/\b10\b/);
    }
  });
});
