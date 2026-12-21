import { RecordsHeading } from '@/components/admin/workspace';
import { getProviders } from '@/lib/admin/provider-repository';
import { requireAdminAccess } from '@/lib/admin/access';
import { ProvidersTable } from './providers-table';

export const dynamic = 'force-dynamic';

export default async function AdminProvidersPage(
  props: {
    searchParams: Promise<{ archived?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const archived = searchParams.archived === '1' ? 'archived' : 'active';
  const providers = await getProviders(
    auth.access.isAdmin ? null : auth.access.communities,
    archived,
  );

  return (
    <div>
      <RecordsHeading kind="Provider" count={providers.length} archived={archived === 'archived'} />
      <ProvidersTable
        key={archived}
        providers={providers}
        archived={archived}
        canPreview={auth.access.isAdmin && archived === 'active'}
      />
    </div>
  );
}
