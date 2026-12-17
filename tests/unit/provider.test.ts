import { it, expect } from 'vitest';
import { domainMatches, newCampMessage } from '@/lib/provider';
import { providerProposal } from '@/lib/provider-proposals';

it('matches a work email to an exact site without inferring authority from a shared domain', () => {
  expect(domainMatches('Team@Camp.test', 'https://www.camp.test/activities')).toBe(true);
  for (const site of [
    'https://camp.test.evil.test',
    'https://camp.test@evil.test',
    'https://evil.test@camp.test',
    'https://school.camp.test',
    'bad',
  ])
    expect(domainMatches('a@camp.test', site)).toBe(false);
  expect(domainMatches('a@gmail.com', 'https://gmail.com')).toBe(false);
});
it('requires an authorized submission with a public website and season', () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    organization: 'School',
    camp: 'Summer',
    city: 'Golden',
    website: 'https://camp.test',
    season: '2027',
    hours: 'Pickup at 5 PM',
  }))
    form.set(key, value);
  expect(newCampMessage(form)).toBeNull();
  form.set('confirm', 'on');
  expect(newCampMessage(form)).toContain('Pickup at 5 PM');
  for (const site of [
    'http://camp.test',
    'https://localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'https://foo.local',
    'https://camp.test/?a=1',
    'https://camp.test/#test',
    'https://user@camp.test',
  ]) {
    form.set('website', site);
    expect(newCampMessage(form)).toBeNull();
  }
});
it('returns only the public part of unapplied suggestions', () => {
  const row = {
    id: 'p',
    appliedFields: ['name'],
    sent: false,
    proposedChanges: {
      name: { new: 'hidden' },
      city: { new: 'Golden', old: 'hidden', excerpt: 'hidden' },
      contactEmail: { new: 'hidden' },
      schedules: { new: [{ latePickup: '17:30', notes: 'hidden' }] },
      pricing: { new: [{ amount: 150, internal: 'hidden' }] },
    },
  };
  const preview = providerProposal(row);
  expect(JSON.stringify(preview)).not.toContain('hidden');
  expect(preview?.changes.map((c) => c.values)).toEqual([['Golden'], ['Late pickup 5:30 PM'], ['$150']]);
  expect(providerProposal({ ...row, appliedFields: Object.keys(row.proposedChanges) })).toBeNull();
});

it('attaches research only to an exact Denver discovery lead', async () => {
  const { leadReview } = await import('@/lib/admin/provider-lead-review');
  const { getDiscoverySource } = await import('@/lib/ingestion/discovery');
  for (const sourceKey of ['denver-camp-programs', 'denver-camp-referrals']) {
    const { candidates } = await getDiscoverySource(sourceKey)!.discover();
    for (const c of candidates) {
      const lead = { ...c, sourceKey, communitySlug: 'denver' };
      expect(leadReview(lead)?.title).toBeTruthy();
      for (const mismatch of [
        { sourceKey: 'other' },
        { name: 'other' },
        { websiteUrl: 'https://other.test' },
        { communitySlug: 'boulder' },
      ])
        expect(leadReview({ ...lead, ...mismatch })).toBeUndefined();
    }
  }
});
