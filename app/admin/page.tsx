import Link from 'next/link';
import { ProviderAttention } from './provider-attention';
import { privateProviderCounts } from '@/lib/admin/provider-attention';
import { WorkBoard } from './work-board';
import { buildWork, parseLane, type WorkKind } from '@/lib/admin/work-queue';
import { recentResolutions, workInput } from '@/lib/admin/work-repository';
import { AdminHeading } from '@/components/admin/workspace';
import { areaName } from '@/lib/communities';
import { requireAdminAccess } from '@/lib/admin/access';
import { getSchedule } from '@/lib/admin/schedule-repository';
import { Freshness } from './freshness';
import { coverageSummary } from '@/lib/admin/refresh-plan';
import { getRecentCrawlRuns } from '@/lib/admin/crawl-repository';
import { catalogFindings } from '@/lib/admin/catalog-checks';
import { NextAction } from './next-action';
import { followUpsDue } from '@/lib/admin/provider-outreach';

export const dynamic = 'force-dynamic';
const RESOLVED_LIMIT = 60;

// The admin home is the one list of open work. Charts, audience figures and
// mail status are on Insights.
export default async function AdminWork({
  searchParams,
}: {
  searchParams: Promise<{ work?: string; all?: string }>;
}) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const { work, all } = await searchParams;
  // Moderators see only their assigned communities in every list.
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const lane = parseLane(work);
  const [input, resolved, scheduled, providerInbox, runs, catalog, followUps] = await Promise.all([
    workInput(scope),
    recentResolutions(scope, undefined, RESOLVED_LIMIT),
    // Only the on/off flag. Batch size and model settings stay admin-only.
    getSchedule().then((schedule) => schedule.enabled),
    auth.access.isAdmin ? privateProviderCounts() : null,
    getRecentCrawlRuns(1, scope).catch(() => []),
    // Saved observations only: no page reads and no model on this page.
    lane === 'needs' ? catalogFindings(scope) : null,
    lane === 'needs' ? followUpsDue(scope) : 0,
  ]);
  const { needs, handled, digest, targets } = buildWork(input);
  const coverage = coverageSummary(input.plan);

  return (
    <div className="space-y-5">
      <AdminHeading
        title="Work"
        description={scope ? scope.map(areaName).join(', ') : 'All communities'}
      />

      {catalog && <NextAction
        first={needs[0]} scheduled={scheduled} admin={auth.access.isAdmin}
        followUps={followUps} catalogCount={catalog.findings.length} ready={catalog.findings.filter(f => f.fix && !f.fix.held).length}
      />}
      {lane === 'needs' && digest.failure + digest.overdue + digest.change > 0 && (
        <section className="glass-panel space-y-2 p-4 sm:px-5" aria-label="Work alerts">
          <h2 className="font-display font-bold">Work alerts</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            {(['failure', 'overdue', 'change'] as const).map(key => {
              const step = targets[key]?.next;
              if (step?.kind !== 'action') return null;
              const label = { failure: 'Failures needing staff', overdue: 'Waiting over 7 days', change: 'Proposed changes' }[key];
              return <Link key={key} prefetch={false} href={step.href}
                className="rounded-lg border border-current/15 p-3 text-sm hover:underline">
                <strong>{digest[key]} · {label}</strong>
                <span className="mt-1 block break-words">{step.label} →</span>
              </Link>;
            })}
          </div>
          <p className="text-xs admin-text-subtle">Each link opens the first matching task. One task may appear in several alerts.</p>
        </section>
      )}
      <Freshness checked={coverage.full} total={coverage.public} due={coverage.due} limited={coverage.limited} last={runs[0] ?? null} communities={scope} />

      <ProviderAttention corrections={input.corrections} inbox={providerInbox} />
      <WorkBoard
        lane={lane}
        expanded={all as WorkKind | undefined}
        needs={needs}
        handled={handled}
        resolved={resolved}
        resolvedLimit={RESOLVED_LIMIT}
        scheduled={scheduled}
      />
    </div>
  );
}
