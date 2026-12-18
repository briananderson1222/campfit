import Link from 'next/link';
import { List } from 'lucide-react';
import { groupReviewSources } from '@kontourai/survey';
import { AdminHeading } from '@/components/admin/workspace';
import { requireAdminAccess } from '@/lib/admin/access';
import { getUncrawlableCamps, getUnassignedSourceFailures } from '@/lib/admin/crawl-failure-repository';
import { sourceIssues } from '@/lib/admin/source-decisions';
import { summerYear } from '@/lib/types';
import { FailuresTable } from './failures-table';
import { UnassignedFailuresTable } from './unassigned-failures-table';

export const dynamic = 'force-dynamic';

const navLink = 'inline-flex items-center gap-1.5 min-h-11 text-sm font-semibold text-pine-700 hover:underline';
const base = '/admin/crawls/diagnostics';
const checks = '/admin/source-checks';

/** Every failed read, for retrying a source. Staff decisions happen in Source checks. */
export default async function DiagnosticsPage({
  searchParams,
}: { searchParams?: Promise<{ show?: string; campId?: string }> } = {}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const { show, campId } = (await searchParams) ?? {};
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const ids = (await sourceIssues(scope)).map((row) => row.id);
  const needsReview = new Set(ids);
  const year = summerYear(new Date());
  const rows = await getUncrawlableCamps({
    year,
    communitySlugs: scope,
    ...(campId ? { campId } : {}),
    limit: 1000,
  });
  const groups = groupReviewSources(rows, (row) =>
    row.latestUrl ? { scope: row.communitySlug, source: row.latestUrl } : undefined,
  );
  const unassignedSourceFailures =
    auth.access.isAdmin && !campId
      ? await getUnassignedSourceFailures({ limit: 100 }).catch(() => null)
      : undefined;

  return (
    <div className="space-y-3">
      <AdminHeading title="Crawler diagnostics" description="Inspect failed reads and retry sources.">
        <Link className={navLink} href={checks}>
          <List size={17} />
          Source checks ({ids.length})
        </Link>
      </AdminHeading>
      <div>
        {campId && (
          <div className="flex gap-5 flex-wrap font-semibold text-pine-700 text-sm">
            {needsReview.has(campId) && (
              <Link className="underline py-3" href={checks + '?campId=' + encodeURIComponent(campId)}>
                Return to source check
              </Link>
            )}
            <Link className="underline py-3" href={base}>
              Show all diagnostics
            </Link>
          </div>
        )}
        <p className="mt-1 text-sm text-bark-400">
          Failures stay here after a staff decision until a successful crawl or 45 days.
          {rows.length === 1000 && ' Only the first 1,000 results are shown.'}
        </p>
        <details className="text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-pine-700">When am I done?</summary>
          <div className="max-w-2xl space-y-2 text-bark-600">
            <p>Check the program, location and year. Review pending changes first.</p>
            <p>
              Record a decision in Source checks or use Recrawl for a fresh read. Suggested changes go to
              review.
            </p>
            <p>
              A manual edit updates the listing. A successful check clears the row. Issues expire after 45
              days.
            </p>
          </div>
        </details>
      </div>

      <FailuresTable
        key={show + ':' + campId}
        initialView={show}
        year={year}
        rows={groups.flatMap((group) =>
          group.map((row) => ({
            ...row,
            sourceGroup: group[0].campId,
            needsReview: needsReview.has(row.campId),
          })),
        )}
        canManageHints={auth.access.isAdmin}
      />

      {unassignedSourceFailures === null ? (
        <p role="alert">Unassigned source failures are unavailable. Reload to try again.</p>
      ) : (
        unassignedSourceFailures && <UnassignedFailuresTable rows={unassignedSourceFailures} />
      )}
    </div>
  );
}
