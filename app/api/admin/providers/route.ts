import { validSlug } from '@kontourai/directory';
import { NextResponse } from 'next/server';
import {
  getProviders, createProvider, createProviderBranch, findProviderByDomain, type ProviderBranchRefusal,
} from '@/lib/admin/provider-repository';
import { requireAdminAccess } from '@/lib/admin/access';
import { isValidHttpUrl, parseDomain, isProviderDomain } from '@/lib/admin/onboarding-validation';
import { areaName, staffAreas } from '@/lib/communities';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const community = searchParams.get('community') ?? 'denver';
  const auth = await requireAdminAccess({ communitySlug: community, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const providers = await getProviders(community);
  return NextResponse.json(providers);
}

function branchRefusal(refusal: ProviderBranchRefusal) {
  switch (refusal.reason) {
    case 'local-exists':
      return NextResponse.json({
        error: 'This community already has a provider with this domain',
        existingProviderId: refusal.provider.id,
        existingProviderName: refusal.provider.name,
        existingProviderSlug: refusal.provider.slug,
        existingCommunitySlug: refusal.provider.communitySlug,
      }, { status: 409 });
    case 'archived-local':
      return NextResponse.json({
        error: 'This provider was archived in this community. Restore it instead of adding a branch.',
        archivedProviderId: refusal.provider.id,
        archivedProviderName: refusal.provider.name,
      }, { status: 409 });
    case 'no-domain':
      return NextResponse.json({ error: 'Use the provider’s own website for each branch' }, { status: 400 });
    default:
      return NextResponse.json({ error: 'The provider to branch from is no longer active. Refresh and try again.' }, { status: 409 });
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) ?? {};
  const communitySlug = typeof body.communitySlug === 'string' && body.communitySlug.trim()
    ? body.communitySlug.trim()
    : 'denver';
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!validSlug(communitySlug)) return NextResponse.json({ error: 'Choose a community' }, { status: 400 });
  if (typeof body.name !== 'string' || !body.name.trim()) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  if (!isValidHttpUrl(body.websiteUrl)) {
    return NextResponse.json({ error: 'Website URL must be a valid http(s) URL' }, { status: 400 });
  }
  if (!isValidHttpUrl(body.crawlRootUrl)) {
    return NextResponse.json({ error: 'Crawl Root URL must be a valid http(s) URL' }, { status: 400 });
  }

  // Explicit "add a branch in this community" for a provider that already
  // runs elsewhere on the same domain. Only an administrator, who can see
  // every community, may do it; a moderator never learns which provider the
  // domain belongs to.
  const branchOf = typeof body.branchOf === 'string' && body.branchOf.trim() ? body.branchOf.trim() : null;
  if (branchOf) {
    if (!auth.access.isAdmin) {
      return NextResponse.json({ error: 'Only an administrator can add a provider branch in another community' }, { status: 403 });
    }
    if (typeof body.communitySlug !== 'string' || !body.communitySlug.trim() || !staffAreas().includes(communitySlug)) {
      return NextResponse.json({ error: 'Choose an available community' }, { status: 400 });
    }
    const result = await createProviderBranch({ ...body, communitySlug, branchOf: undefined }, branchOf);
    if (!result.ok) return branchRefusal(result);
    return NextResponse.json({ ...result.provider, branchOf: result.source.id }, { status: 201 });
  }

  const domain = parseDomain(body.websiteUrl);
  if (domain) {
    // This community's own branch first, so a same-community duplicate
    // always names the local provider.
    const existing = await findProviderByDomain(domain, undefined, { communitySlug });
    if (existing) {
      // The duplicate-domain block applies regardless of which community the
      // existing provider lives in (duplicates are global), but the *identity*
      // of the matched provider (id/name/slug) is only safe to return to a
      // requester who already has visibility into that provider's community —
      // otherwise a moderator scoped to their own community could use this
      // 409 to enumerate another community's providers. Admins can see any
      // community; moderators only the ones they're assigned to.
      const canSeeMatch = auth.access.isAdmin || auth.access.communities.includes(existing.communitySlug);
      if (canSeeMatch) {
        const elsewhere = existing.communitySlug !== communitySlug;
        return NextResponse.json({
          error: elsewhere
            ? `A provider with this domain already exists in ${areaName(existing.communitySlug)}`
            : 'A provider with this domain already exists',
          existingProviderId: existing.id,
          existingProviderName: existing.name,
          existingProviderSlug: existing.slug,
          existingCommunitySlug: existing.communitySlug,
          canAddBranch: elsewhere && auth.access.isAdmin && isProviderDomain(domain),
        }, { status: 409 });
      }
      return NextResponse.json({
        error: 'A provider with this domain already exists',
      }, { status: 409 });
    }
  }

  const provider = await createProvider({ ...body, communitySlug });
  return NextResponse.json(provider, { status: 201 });
}
