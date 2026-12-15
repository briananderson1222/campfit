import { areaName } from '@/lib/communities';
import { AdminHeading } from '@/components/admin/workspace';
import { RecordList } from '@/components/admin/record-list';
import { requireAdminAccess } from '@/lib/admin/access';
import { listAggregatorSources } from '@/lib/ingestion/aggregator/aggregator-repository';
import { RegisterAggregatorForm } from './register-form';
import { relativeDate, statusBadge, tosGateBadge } from './aggregators-view';

export const dynamic = 'force-dynamic';

export default async function AdminAggregatorsPage() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const defaultCommunitySlug = auth.access.isAdmin ? 'denver' : (auth.access.communities[0] ?? 'denver');
  const aggregators = auth.access.isAdmin
    ? await listAggregatorSources(undefined)
    : (await Promise.all(auth.access.communities.map((slug) => listAggregatorSources(slug)))).flat();

  return (
    <div>
      <AdminHeading
        title="Discovery sources"
        description="Find providers on other sites after reviewing their terms."
      />
      <div className="mb-4">
        <RegisterAggregatorForm
          communities={auth.access.isAdmin ? undefined : auth.access.communities}
          defaultCommunitySlug={defaultCommunitySlug}
        />
      </div>
      <RecordList
        label="Sources"
        placeholder="Name, site or community"
        empty="No sources registered yet."
        rows={aggregators.map((source) => {
          const status = statusBadge(source.status);
          const gate = tosGateBadge(source.tosDecision);
          const area = areaName(source.communitySlug);
          return {
            href: '/admin/aggregators/' + source.id,
            name: source.name,
            detail: area + ' · ' + source.url,
            keywords: [status.label, gate.label, source.communitySlug].join(' '),
            status: (
              <>
                <span className="text-bark-500">Added {relativeDate(source.createdAt).toLowerCase()}</span>
                <span className={'rounded-full px-2 py-1 ' + status.className}>{status.label}</span>
                <span className={'rounded-full px-2 py-1 ' + gate.className}>{gate.label}</span>
              </>
            ),
          };
        })}
      />
    </div>
  );
}
