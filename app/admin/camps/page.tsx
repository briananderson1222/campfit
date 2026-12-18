import { RecordsHeading } from '@/components/admin/workspace';
import { requireAdminAccess } from '@/lib/admin/access';
import { CampsTable } from './camps-table';
import { getAdminCampsWithQuality } from '@/lib/admin/camp-repository';
import { SeasonView, type SeasonParams } from './season-view';
import { ViewPicker } from './view-picker';
import { campView, campViewHref } from './views';

export const dynamic = 'force-dynamic';

export default async function AdminCampsPage(
  props: {
    searchParams: Promise<{ archived?: string; focus?: string; view?: string } & SeasonParams>;
  }
) {
  const searchParams = await props.searchParams;
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const archived = searchParams.archived === '1' ? 'archived' : 'active';
  // A view lists public camps that share one gap. Archived camps have no views.
  const view = archived === 'active' ? campView(searchParams.view) : undefined;
  if (view) return <SeasonView access={auth.access} view={view} params={searchParams} />;
  const camps = await getAdminCampsWithQuality(
    archived,
    auth.access.isAdmin ? undefined : auth.access.communities,
  );

  return (
    <div>
      <RecordsHeading kind="Camp" count={camps.length} archived={archived === 'archived'} />
      {archived === 'active' && (
        <div className="mb-3">
          <ViewPicker href={(next) => campViewHref(next)} />
        </div>
      )}
      <CampsTable key={archived + ':' + (searchParams.focus ?? 'all')} focus={searchParams.focus} camps={camps} archived={archived} />
    </div>
  );
}
