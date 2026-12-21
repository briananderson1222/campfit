import { describe, expect, it } from 'vitest';
import { careDrafts, preparedSessionDrafts, sessionDraftSources } from '@/lib/admin/aftercare-drafts';

// The real data/sessions files, offline. `npx tsx scripts/session-drafts.ts`
// prints the same check as an overview.
describe.each(sessionDraftSources.map((s) => [s.communitySlug, s] as const))('%s 2027 sessions', (communitySlug, source) => {
  it('validates and offers every listing', () => {
    expect(source.errors).toEqual([]);
    expect(source.drafts.length).toBeGreaterThan(0);
    expect(source.drafts).toBe(source.data);
  });

  it('is checked on the stated day and bound to its own discovery leads', () => {
    for (const d of source.drafts) {
      expect(['2026-12-20', '2026-12-21'], d.slug).toContain(d.checkedOn);
      expect(preparedSessionDrafts({ communitySlug, sourceKey: communitySlug + '-camp-programs', name: d.provider, websiteUrl: d.site })).toBeGreaterThan(0);
    }
  });
});

it('keeps the Denver aftercare drafts as they were', () => {
  expect(careDrafts.map((d) => d.sessions.length)).toEqual([13, 13, 18, 6]);
  expect(careDrafts.every((d) => !d.communitySlug)).toBe(true);
});
