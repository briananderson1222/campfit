import { RecordsHeading } from '@/components/admin/workspace';
import { requireAdminAccess } from '@/lib/admin/access';
import { CampsTable } from './camps-table';
import { getAdminCampsWithQuality } from '@/lib/admin/camp-repository';

export const dynamic = 'force-dynamic';

export default async function AdminCampsPage(
  props: {
    searchParams: Promise<{ archived?: string; focus?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const archived = searchParams.archived === '1' ? 'archived' : 'active';
  const camps = await getAdminCampsWithQuality(
    archived,
    auth.access.isAdmin ? undefined : auth.access.communities,
  );

  return (
    <div>
      <RecordsHeading kind="Camp" count={camps.length} archived={archived === 'archived'} />
      <CampsTable key={archived + ':' + (searchParams.focus ?? 'all')} focus={searchParams.focus} camps={camps} archived={archived} />
    </div>
  );
}
