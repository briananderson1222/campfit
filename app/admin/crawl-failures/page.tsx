import { summerYear } from '@/lib/types';
import { requireAdminAccess } from '@/lib/admin/access';
import { getUncrawlableCamps, getUnassignedSourceFailures } from '@/lib/admin/crawl-failure-repository';
import { CrawlFailuresTable } from './crawl-failures-table';
import { UnassignedSourceFailuresTable } from './unassigned-source-failures-table';

export const dynamic = 'force-dynamic';

export default async function CrawlFailuresPage() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const year = summerYear(new Date());
  const rows = await getUncrawlableCamps({
    year,
    communitySlugs: auth.access.isAdmin ? undefined : auth.access.communities,
    limit: 1000,
  });
  const unassignedSourceFailures = auth.access.isAdmin
    ? await getUnassignedSourceFailures({ limit: 100 }).catch(() => null)
    : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-bark-700">Uncrawlable Camps</h1>
        <p className="mt-1 text-sm text-bark-400">
          These attempts failed in the past 45 days. Start with public camps missing {year} dates. Check pending changes before retrying.
          {rows.length === 1000 && ' Only the first 1,000 results are shown.'}
        </p>
      </div>

      <CrawlFailuresTable year={year} rows={rows} canManageHints={auth.access.isAdmin} />

      {unassignedSourceFailures === null
        ? <p role="alert">Unassigned source failures are unavailable. Reload to try again.</p>
        : unassignedSourceFailures && <UnassignedSourceFailuresTable rows={unassignedSourceFailures} />}
    </div>
  );
}
