import { NextResponse } from 'next/server';
import { getProvider, getProviderCamps, getProviderPendingProposals, listProviderBranches, updateProvider } from '@/lib/admin/provider-repository';
import { parseDomain } from '@/lib/admin/onboarding-validation';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProviderCommunitySlug } from '@/lib/admin/community-access';
import { writeProviderChangeLogs } from '@/lib/admin/changelog-repository';

export async function GET(_req: Request, props: { params: Promise<{ providerId: string }> }) {
  const params = await props.params;
  const communitySlug = await getProviderCommunitySlug(params.providerId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const [provider, camps, proposals] = await Promise.all([
    getProvider(params.providerId),
    getProviderCamps(params.providerId),
    getProviderPendingProposals(params.providerId),
  ]);

  if (!provider) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ provider, camps, proposals });
}

export async function PATCH(request: Request, props: { params: Promise<{ providerId: string }> }) {
  const params = await props.params;
  const communitySlug = await getProviderCommunitySlug(params.providerId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await request.json().catch(() => ({}));
  const current = await getProvider(params.providerId);
  // A new website must not quietly put this provider on another provider's
  // domain: in this community that is a duplicate, elsewhere it is a branch,
  // which only the explicit create action adds.
  if (current && body && typeof body === 'object' && 'websiteUrl' in body) {
    const url = typeof body.websiteUrl === 'string' && body.websiteUrl.trim() ? body.websiteUrl.trim() : null;
    const domain = parseDomain(url);
    if (domain && domain !== current.domain) {
      const others = (await listProviderBranches(domain)).filter(branch => branch.id !== current.id);
      if (others.length) {
        const local = others.find(branch => branch.communitySlug === current.communitySlug);
        const visible = local ?? (auth.access.isAdmin ? others[0] : others.find(branch => auth.access.communities.includes(branch.communitySlug)));
        return NextResponse.json({
          error: local ? 'Another provider in this community already uses this website' : 'Another community\'s provider already uses this website',
          ...(visible ? { existingProviderId: visible.id, existingProviderName: visible.name } : {}),
        }, { status: 409 });
      }
    }
  }
  const provider = await updateProvider(params.providerId, body);
  if (!provider) return NextResponse.json({ error: 'Not found or no valid fields' }, { status: 404 });

  if (current) {
    const entries = Object.entries(body as Record<string, unknown>)
      .filter(([field]) => field in provider)
      .map(([field, newValue]) => {
        const currentRecord = current as unknown as Record<string, unknown>;
        return {
          providerId: params.providerId,
          changedBy: auth.access.email,
          fieldName: field,
          oldValue: currentRecord[field] ?? null,
          newValue: newValue ?? null,
          changeType: currentRecord[field] == null ? 'FIELD_POPULATED' as const : 'UPDATE' as const,
        };
      });
    await writeProviderChangeLogs(entries).catch((error) => {
      console.error('[provider PATCH] writeProviderChangeLogs failed:', error);
    });
  }

  return NextResponse.json(provider);
}
