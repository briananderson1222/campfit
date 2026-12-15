import { groupReviewSources } from '@kontourai/survey';
import { summerYear } from '@/lib/types';
import { requireAdminAccess } from '@/lib/admin/access';
import { getUncrawlableCamps, getUnassignedSourceFailures } from '@/lib/admin/crawl-failure-repository';
import { CrawlFailuresTable } from './crawl-failures-table';
import { UnassignedSourceFailuresTable } from './unassigned-source-failures-table';

export const dynamic = 'force-dynamic';

export default async function CrawlFailuresPage({ searchParams }: { searchParams?: Promise<{show?:string}> } = {}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const show = (await searchParams)?.show;
  const year = summerYear(new Date());
  const rows = await getUncrawlableCamps({
    year,
    communitySlugs: auth.access.isAdmin ? undefined : auth.access.communities,
    limit: 1000,
  });
  const groups = groupReviewSources(rows, row => row.latestUrl
    ? { scope: row.communitySlug, source: row.latestUrl } : undefined);
  const unassignedSourceFailures = auth.access.isAdmin
    ? await getUnassignedSourceFailures({ limit: 100 }).catch(() => null)
    : undefined;

  return (
    <div className="space-y-3">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-bark-700">Crawl follow-up</h1>
        <p className="mt-1 text-sm text-bark-400">
          Check what the crawler missed. Public camps missing dates come first.
          {rows.length === 1000 && ' Only the first 1,000 results are shown.'}
        </p>
        <details className="text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-pine-700">When am I done?</summary>
          <div className="max-w-2xl space-y-2 text-bark-600">
            <p>Check the program, location and year. Review pending changes first.</p>
            <p>If the listing matches or {year} dates aren’t posted, move on. Use Recrawl for a fresh read. Suggested changes go to review.</p>
            <p>A manual edit updates the listing. A successful check clears the row. Issues expire after 45 days.</p>
          </div>
        </details>
      </div>

      <CrawlFailuresTable key={show} initialView={show} year={year} rows={groups.flatMap(group =>
        group.map(row => ({ ...row, sourceGroup: group[0].campId })))} canManageHints={auth.access.isAdmin} />

      {unassignedSourceFailures === null
        ? <p role="alert">Unassigned source failures are unavailable. Reload to try again.</p>
        : unassignedSourceFailures && <UnassignedSourceFailuresTable rows={unassignedSourceFailures} />}
    </div>
  );
}
