import { BackLink } from '@/components/admin/workspace';
import { staffAreas } from '@/lib/communities';
import { requireAdminAccess } from '@/lib/admin/access';
import { NewProviderForm } from './provider-new-form';

export const dynamic = 'force-dynamic';

export default async function NewProviderPage({ searchParams }: { searchParams: Promise<{ community?: string }> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const communities = auth.access.isAdmin ? staffAreas() : [...auth.access.communities];
  const { community } = await searchParams;
  if (community && communities.includes(community)) communities.unshift(...communities.splice(communities.indexOf(community), 1));

  return (
    <div className="space-y-6">
      <BackLink href="/admin/providers">Back to providers</BackLink>
      <div>
        <h1 className="font-display text-2xl font-extrabold text-bark-700 [overflow-wrap:anywhere]">New Provider</h1>
        <p className="mt-1 text-sm text-bark-400">Add the organization first. Then check its website for camps.</p>
      </div>

      <NewProviderForm communities={communities} />
    </div>
  );
}
