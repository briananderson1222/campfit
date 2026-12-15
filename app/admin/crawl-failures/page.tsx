import { Foothills } from './foothills';
import styles from './foothills.module.css';
import Link from 'next/link';
import { Activity, ChevronLeft, ChevronRight, Inbox, History } from 'lucide-react';
import { formatCampDate } from '@/lib/date-format';
import { sourceIssues, reviewForIssue, sourceHistory } from '@/lib/admin/source-decisions';
import { ReviewCard } from './source-review';
import { groupReviewSources } from '@kontourai/survey';
import { summerYear } from '@/lib/types';
import { requireAdminAccess } from '@/lib/admin/access';
import { getUncrawlableCamps, getUnassignedSourceFailures } from '@/lib/admin/crawl-failure-repository';
import { CrawlFailuresTable } from './crawl-failures-table';
import { UnassignedSourceFailuresTable } from './unassigned-source-failures-table';

export const dynamic = 'force-dynamic';

export default async function CrawlFailuresPage({
  searchParams,
}: { searchParams?: Promise<{ show?: string; campId?: string }> } = {}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const { show, campId } = (await searchParams) ?? {};
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const issues = await sourceIssues(scope);
  const ids = issues.map((row) => row.id);
  const needsReview = new Set(ids);
  const diagnostics = show === 'diagnostics' || show === 'failed' || show === 'preserved';
  const base = '/admin/crawl-failures';
  const at = (index: number) =>
    base + '?campId=' + encodeURIComponent(ids[(index + ids.length) % ids.length]);
  const index = campId ? ids.indexOf(campId) : 0;
  const tab =
    'inline-flex min-h-11 items-center justify-center gap-1.5 border-b-2 border-transparent py-2 font-semibold text-bark-500 aria-[current=page]:text-pine-700 aria-[current=page]:border-pine-600 dark:aria-[current=page]:border-pine-200';
  const tabs = (
    <nav
      aria-label="Crawl follow-up views"
      className="flex flex-wrap items-center justify-between border-b border-current/15 gap-x-3 text-xs sm:text-sm"
    >
      <div className="flex items-center justify-between w-full sm:w-auto gap-2 sm:gap-5">
        <Link className={tab} href={base} aria-current={!diagnostics ? 'page' : undefined}>
          <Inbox size={16} className="hidden min-[380px]:block" />
          Needs attention{' '}
          <span className="rounded-full px-1.5 bg-pine-100 dark:bg-pine-400/15">{ids.length}</span>
        </Link>
        <Link
          className={tab}
          href={base + '?show=diagnostics'}
          aria-current={diagnostics ? 'page' : undefined}
        >
          <Activity size={16} className="hidden min-[380px]:block" />
          Crawler diagnostics
        </Link>
      </div>
    </nav>
  );
  const title = (
    <h1 className="font-display text-lg min-[390px]:text-2xl font-extrabold text-bark-700">
      Crawl follow-up
    </h1>
  );
  if (!diagnostics) {
    const [camp, history] = await Promise.all([
      issues[index] ? reviewForIssue(issues[index]) : null,
      sourceHistory(scope),
    ]);
    return (
      <div className={styles.workspace}>
        <header className={styles.banner}>
          {camp && <Foothills />}
          <div className={styles.controls}>
            <div className="flex flex-wrap gap-x-1 items-center justify-between">
              {title}
              {index >= 0 && ids.length > 1 && (
                <div className="flex items-center ml-auto text-xs sm:text-sm tabular-nums">
                  <Link
                    aria-label="Previous camp"
                    href={at(index - 1)}
                    className="p-2 py-3 sm:p-3 hover:text-pine-600"
                  >
                    <ChevronLeft size={17} />
                  </Link>
                  {index + 1} of {ids.length}
                  <Link
                    aria-label="Next camp"
                    href={at(index + 1)}
                    className="p-2 py-3 sm:p-3 hover:text-pine-600"
                  >
                    <ChevronRight size={17} />
                  </Link>
                </div>
              )}
            </div>
            {tabs}
            {camp && (
              <div className={styles.identity}>
                <p className="flex items-center gap-2 text-xs font-semibold text-pine-700">
                  <span className="w-2 h-2 rounded-full bg-current" />
                  Public listing
                </p>
                <h2 className="mt-1 font-display text-xl sm:text-3xl font-extrabold tracking-tight leading-tight">
                  {camp.name}
                </h2>
                {camp.location && <p className="mt-1 text-sm text-bark-700">{camp.location}</p>}
              </div>
            )}
          </div>
        </header>
        <div className={styles.body}>
          {!camp && (campId || ids.length > 0) ? (
            <div className="glass-panel p-5">
              <h2 className="font-bold">This listing has no open source check</h2>
              <div className="flex gap-x-6 flex-wrap text-sm text-pine-700">
                <Link className="py-3 underline" href={base}>
                  Back to the queue
                </Link>
                {campId && (
                  <Link
                    className="py-3 underline"
                    href={base + '?show=diagnostics&campId=' + encodeURIComponent(campId)}
                  >
                    View diagnostics
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <ReviewCard camp={camp} next={campId ? (ids.length > 1 ? at(index + 1) : base) : null} />
          )}
          {history.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer py-3 text-pine-700 font-semibold">
                <History className="inline mr-1" size={16} /> Recent decisions
              </summary>
              <ul className="divide-y divide-current/15 [overflow-wrap:anywhere]">
                {history.map((h) => (
                  <li className="py-3" key={h.id}>
                    <p className="font-semibold">
                      {h.name} ·{' '}
                      {h.revisit
                        ? 'Review on ' + formatCampDate(h.revisit)
                        : h.outcome === 'hidden'
                          ? 'Returned to drafts'
                          : h.outcome === 'checked'
                            ? 'Source checked'
                            : 'Listing updated'}
                    </p>
                    <p>{h.note}</p>
                    <p className="text-xs text-bark-500">
                      {h.actor} · {formatCampDate(h.decided)}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    );
  }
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
      {title}
      {tabs}
      <div>
        {campId && (
          <div className="flex gap-5 flex-wrap font-semibold text-pine-700 text-sm">
            {index >= 0 && (
              <Link className="underline py-3" href={at(index)}>
                Return to listing check
              </Link>
            )}
            <Link className="underline py-3" href={base + '?show=diagnostics'}>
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
              Record a decision in Needs attention or use Recrawl for a fresh read. Suggested changes go to
              review.
            </p>
            <p>
              A manual edit updates the listing. A successful check clears the row. Issues expire after 45
              days.
            </p>
          </div>
        </details>
      </div>

      <CrawlFailuresTable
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
        unassignedSourceFailures && <UnassignedSourceFailuresTable rows={unassignedSourceFailures} />
      )}
    </div>
  );
}
