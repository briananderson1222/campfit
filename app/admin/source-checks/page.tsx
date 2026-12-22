import { CatalogPanel } from './catalog-panel';
import { QuestionsPanel } from './questions-panel';
import { loadOutreach } from '@/lib/admin/provider-outreach';
import { groupQuestions } from '@/lib/admin/provider-questions';
import { catalogFindings } from '@/lib/admin/catalog-checks';
import { CheckList } from './check-list';
import { Foothills } from '@/components/foothills';
import styles from '@/components/foothills.module.css';
import Link from 'next/link';
import { Activity, ChevronLeft, ChevronRight, List, History } from 'lucide-react';
import { formatCampDate } from '@/lib/date-format';
import { sourceIssues, reviewForIssue, sourceHistory, listingSummary } from '@/lib/admin/source-decisions';
import { ReviewCard } from './source-review';
import { requireAdminAccess } from '@/lib/admin/access';

export const dynamic = 'force-dynamic';
// A contact search reads up to three pages for each of five providers.
export const maxDuration = 60;

export default async function SourceChecksPage({
  searchParams,
}: { searchParams?: Promise<{ campId?: string }> } = {}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;

  const { campId } = (await searchParams) ?? {};
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const issues = await sourceIssues(scope);
  const ids = issues.map((row) => row.id);
  const base = '/admin/source-checks';
  const at = (index: number) => base + '?campId=' + encodeURIComponent(ids[index]);
  const index = campId ? ids.indexOf(campId) : -1;
  const paging =
    'inline-flex min-h-11 gap-1 items-center justify-center rounded-xl border border-current/25 px-2 sm:px-4 font-semibold hover:bg-pine-100/50 dark:hover:bg-pine-400/10';
  const navLink =
    'inline-flex items-center gap-1.5 min-h-11 text-sm font-semibold text-pine-700 hover:underline';
  const [camp, history, catalog] = await Promise.all([
    issues[index] ? reviewForIssue(issues[index]) : null,
    sourceHistory(scope),
    campId ? null : catalogFindings(scope),
  ]);
  const { questions = [], ...report } = catalog ?? {};
  const outreach = await loadOutreach(groupQuestions(questions).map((g) => g.target));
  return (
    <div className={styles.workspace + ' ' + styles.landscape}>
      <header className={styles.banner}>
        {(camp || !campId) && <Foothills />}
        <div className={styles.controls}>
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-bark-700">
              Source checks
            </h1>
            {campId && (
              <Link className={navLink} href={base}>
                <List size={18} aria-hidden />
                All checks
              </Link>
            )}
          </div>
          {camp && (
            <nav
              aria-label="Listing navigation"
              className="mt-1 sm:mt-3 flex justify-between items-center gap-1 text-xs min-[375px]:text-sm"
            >
              {index > 0 ? (
                <Link className={paging} href={at(index - 1)}>
                  <ChevronLeft size={16} aria-hidden />
                  Previous
                </Link>
              ) : (
                <button type="button" disabled className={paging + ' opacity-50'}>
                  <ChevronLeft size={16} aria-hidden />
                  Previous
                </button>
              )}
              <strong className="tabular-nums" aria-live="polite">
                Camp {index + 1} of {ids.length}
              </strong>
              {index < ids.length - 1 ? (
                <Link className={paging} href={at(index + 1)}>
                  Next
                  <ChevronRight size={16} aria-hidden />
                </Link>
              ) : (
                <button type="button" disabled className={paging + ' opacity-50'}>
                  Next
                  <ChevronRight size={16} aria-hidden />
                </button>
              )}
            </nav>
          )}
          {!campId && (
            <p className={styles.identity + ' text-sm'}>The crawler couldn’t confirm a listing. Check the provider’s page.</p>
          )}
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
        {catalog && <CatalogPanel report={report as Omit<typeof catalog, 'questions'>} />}
        <QuestionsPanel questions={questions} outreach={outreach} />
        {!camp && campId ? (
          <div className="glass-panel p-5">
            <h2 className="font-bold">This listing has no open source check</h2>
            <div className="flex gap-x-6 flex-wrap text-sm text-pine-700">
              <Link className="py-3 underline" href={base}>
                Back to source checks
              </Link>
              {campId && (
                <Link
                  className="py-3 underline"
                  href={'/admin/crawls/diagnostics?campId=' + encodeURIComponent(campId)}
                >
                  View diagnostics
                </Link>
              )}
            </div>
          </div>
        ) : (
          <ReviewCard camp={camp} next={index >= 0 && index < ids.length - 1 ? at(index + 1) : base}>
            {!campId && issues.length > 0 && <CheckList checks={issues.map(listingSummary)} />}
          </ReviewCard>
        )}
        {!campId && (
          <nav aria-label="Related queues" className="flex flex-wrap items-center gap-x-5 mt-3">
            <Link className={navLink} href="/admin/changes">
              Camp changes <ChevronRight size={16} aria-hidden />
            </Link>
            <Link className={navLink} href="/admin/crawls/diagnostics">
              <Activity size={16} aria-hidden />
              Crawler diagnostics
            </Link>
          </nav>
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
