import { describe, expect, it } from 'vitest';
import { decideProviderBranch, visibleProviderBranches, type ProviderBranch } from '@/lib/admin/provider-repository';

const branch = (id: string, communitySlug: string, archivedAt: string | null = null): ProviderBranch =>
  ({ id, name: `YMCA ${communitySlug}`, slug: `ymca-${id}`, communitySlug, archivedAt });

describe('decideProviderBranch', () => {
  const denver = branch('d', 'denver');

  it('allows a branch in a community with no provider on the domain', () => {
    const decision = decideProviderBranch({ branches: [denver], communitySlug: 'austin', sourceProviderId: 'd' });
    expect(decision).toEqual({ ok: true, source: denver });
  });

  it('refuses a second active provider in the same community', () => {
    const decision = decideProviderBranch({ branches: [denver], communitySlug: 'denver', sourceProviderId: 'd' });
    expect(decision).toMatchObject({ ok: false, reason: 'local-exists', provider: { id: 'd' } });
  });

  it('keeps an archived decision in the target community', () => {
    const decision = decideProviderBranch({
      branches: [denver, branch('a', 'austin', '2026-06-01')], communitySlug: 'austin', sourceProviderId: 'd',
    });
    expect(decision).toMatchObject({ ok: false, reason: 'archived-local', provider: { id: 'a' } });
  });

  it('refuses an archived or unrelated source', () => {
    expect(decideProviderBranch({
      branches: [branch('d', 'denver', '2026-06-01')], communitySlug: 'austin', sourceProviderId: 'd',
    })).toEqual({ ok: false, reason: 'source-missing' });
    expect(decideProviderBranch({ branches: [denver], communitySlug: 'austin', sourceProviderId: 'other' }))
      .toEqual({ ok: false, reason: 'source-missing' });
  });

  it('allows a third branch beside two others', () => {
    const decision = decideProviderBranch({
      branches: [denver, branch('b', 'boulder')], communitySlug: 'austin', sourceProviderId: 'b',
    });
    expect(decision).toMatchObject({ ok: true, source: { id: 'b' } });
  });
});

describe('visibleProviderBranches', () => {
  const rows = [branch('d', 'denver'), branch('b', 'boulder'), branch('a', 'austin'), branch('x', 'dallas', '2026-01-01')];

  it('shows an admin every other active branch', () => {
    expect(visibleProviderBranches(rows, 'd', null).map(row => row.id)).toEqual(['b', 'a']);
  });

  it('hides branches outside a moderator’s communities entirely', () => {
    expect(visibleProviderBranches(rows, 'd', ['denver', 'boulder']).map(row => row.id)).toEqual(['b']);
    expect(visibleProviderBranches(rows, 'd', ['denver'])).toEqual([]);
  });
});
