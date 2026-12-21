import { notFound } from 'next/navigation';
import { isProviderDomain } from '@/lib/admin/onboarding-validation';
import { BackLink } from '@/components/admin/workspace';
import { staffAreas } from '@/lib/communities';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProvider, listProviderBranches } from '@/lib/admin/provider-repository';
import { NewProviderForm, type BranchSource } from './provider-new-form';

export const dynamic = 'force-dynamic';

export default async function NewProviderPage({ searchParams }: { searchParams: Promise<{ community?: string; branchOf?: string }> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  let communities = auth.access.isAdmin ? staffAreas() : [...auth.access.communities];
  const { community, branchOf } = await searchParams;

  // Admin-only: a branch of an existing provider in another community. The
  // source must be active and on a website; communities that already have a
  // branch on that domain are not offered.
  let branch: BranchSource | undefined;
  if (branchOf) {
    if (!auth.access.isAdmin) notFound();
    const source = await getProvider(branchOf);
    if (!source || source.archivedAt || !isProviderDomain(source.domain)) notFound();
    const taken = new Set((await listProviderBranches(source.domain, undefined, { includeArchived: true })).map(row => row.communitySlug));
    communities = communities.filter(slug => !taken.has(slug));
    branch = { id: source.id, name: source.name, communitySlug: source.communitySlug, domain: source.domain };
  }
  if (community && communities.includes(community)) communities.unshift(...communities.splice(communities.indexOf(community), 1));

  return (
    <div className="space-y-6">
      <BackLink href={branch ? `/admin/providers/${branch.id}` : '/admin/providers'}>
        {branch ? `Back to ${branch.name}` : 'Back to providers'}
      </BackLink>
      <div>
        <h1 className="font-display text-2xl font-extrabold text-bark-700 [overflow-wrap:anywhere]">
          {branch ? 'New Provider Branch' : 'New Provider'}
        </h1>
        <p className="mt-1 text-sm text-bark-400">
          {branch
            ? 'Choose a community and enter its local program page. Camps and reviews stay with each branch.'
            : 'Add the organization first. Then check its website for camps.'}
        </p>
      </div>

      {branch && !communities.length
        ? <p className="glass-panel p-6 text-sm text-bark-500">All available communities already have an active or archived branch.</p>
        : <NewProviderForm key={branch?.id ?? 'new'} communities={communities} branch={branch} />}
    </div>
  );
}
