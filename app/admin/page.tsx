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
import { CatalogPanel } from './source-checks/catalog-panel';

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
  const [input, resolved, scheduled, providerInbox, runs, catalog] = await Promise.all([
    workInput(scope),
    recentResolutions(scope, undefined, RESOLVED_LIMIT),
    // Only the on/off flag. Batch size and model settings stay admin-only.
    getSchedule().then((schedule) => schedule.enabled),
    auth.access.isAdmin ? privateProviderCounts() : null,
    getRecentCrawlRuns(1, scope).catch(() => []),
    // Saved observations only: no page reads and no model on this page.
    catalogFindings(scope),
  ]);
  const { needs, handled } = buildWork(input);
  const coverage = coverageSummary(input.plan);

  return (
    <div className="space-y-5">
      <AdminHeading
        title="Work"
        description={scope ? scope.map(areaName).join(', ') : 'All communities'}
      />

      <Freshness checked={coverage.recent} total={coverage.public} due={coverage.due} last={runs[0] ?? null} communities={scope} />

      <ProviderAttention corrections={input.corrections} inbox={providerInbox} />
      {catalog.findings.length > 0 && <CatalogPanel report={catalog} />}
      <WorkBoard
        lane={parseLane(work)}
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
