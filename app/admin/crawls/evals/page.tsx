import { requireAdminAccess } from '@/lib/admin/access';
import { AdminHeading, BackLink } from '@/components/admin/workspace';
import { ANSWER_LIMITS, evalModels, evalOverview, evalRunDetail, MAX_CASES_PER_RUN } from '@/lib/admin/evals';
import { EvalControls } from './eval-controls';
import { EvalReport } from './eval-report';

export const dynamic = 'force-dynamic';

export default async function ModelEvaluationsPage(props: { searchParams: Promise<{ run?: string }> }) {
  // Site admins only: runs spend model tokens and cover every community.
  const auth = await requireAdminAccess();
  if ('error' in auth) return null;
  const { run } = await props.searchParams;
  const overview = await evalOverview();
  const selected = run && /^[0-9a-f-]{36}$/.test(run) ? overview.runs.find((item) => item.id === run) : undefined;
  const detail = selected ? await evalRunDetail(selected.id) : [];
  return (
    <div className="space-y-4">
      <BackLink href="/admin/crawls">Crawl monitor</BackLink>
      <AdminHeading
        title="Model evaluations"
        description="Read the same stored provider pages with any model and see how its answers compare with what reviewers approved. Nothing here fetches a provider or changes a listing."
      />
      <EvalControls
        models={evalModels()}
        limits={[...ANSWER_LIMITS]}
        maxCases={MAX_CASES_PER_RUN}
        cases={overview.cases}
        running={overview.runs.some((item) => item.status === 'QUEUED' || item.status === 'RUNNING')}
        waiting={overview.runs.find((item) => item.waiting)?.id}
      />
      <EvalReport overview={overview} selected={selected} detail={detail} />
    </div>
  );
}
