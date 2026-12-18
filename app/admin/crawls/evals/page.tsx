import Link from 'next/link';
import { requireAdminAccess } from '@/lib/admin/access';
import { AdminHeading, BackLink } from '@/components/admin/workspace';
import { chatEvalOverview, chatRunDetail } from '@/lib/admin/chat-evals';
import { CHAT_PAGES } from '@/lib/admin/chat-page';
import { TOOL_NAMES } from '@/lib/admin/chat-types';
import { ANSWER_LIMITS, evalModels, evalOverview, evalRunDetail, MAX_CASES_PER_RUN, unfinishedRun } from '@/lib/admin/evals';
import { ChatControls } from './chat-controls';
import { ChatReport } from './chat-report';
import { EvalControls } from './eval-controls';
import { EvalReport } from './eval-report';

export const dynamic = 'force-dynamic';

/** Report names as the chat's own buttons show them. */
const REPORTS: Record<(typeof TOOL_NAMES)[number], string> = {
  health: 'Site health', work: 'Top priorities', failures: 'Recent failures', reviews: 'Review queue',
  coverage: 'Coverage', links: 'Added links', usage: 'Model usage', listing: 'A named listing',
};
const TABS = [['crawler', 'Crawler', '/admin/crawls/evals'], ['chat', 'Admin chat', '/admin/crawls/evals?kind=chat']] as const;

export default async function ModelEvaluationsPage(props: { searchParams: Promise<{ run?: string; kind?: string }> }) {
  // Site admins only: runs spend model tokens and cover every community.
  const auth = await requireAdminAccess();
  if ('error' in auth) return null;
  const { run, kind } = await props.searchParams;
  const chat = kind === 'chat';
  const runId = run && /^[0-9a-f-]{36}$/.test(run) ? run : undefined;
  const open = await unfinishedRun();
  const progress = { running: !!open, waiting: open?.waiting ? open.id : undefined };
  return (
    <div className="space-y-4">
      <BackLink href="/admin/crawls">Crawl monitor</BackLink>
      <AdminHeading
        title="Model evaluations"
        description={chat
          ? 'Ask any model the questions staff ask Ask CampFit and see how often it picks the right report and answers from it. Nothing here reads live data or changes anything.'
          : 'Read the same stored provider pages with any model and see how its answers compare with what reviewers approved. Nothing here fetches a provider or changes a listing.'}
      />
      <nav aria-label="What to evaluate" className="flex flex-wrap gap-2">
        {TABS.map(([key, label, href]) => (
          <Link key={key} prefetch={false} href={href} aria-current={chat === (key === 'chat') ? 'page' : undefined}
            className={chat === (key === 'chat') ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>{label}</Link>
        ))}
      </nav>
      {chat ? <Chat runId={runId} progress={progress} /> : <Crawler runId={runId} progress={progress} />}
    </div>
  );
}

type Shared = { runId?: string; progress: { running: boolean; waiting?: string } };

async function Crawler({ runId, progress }: Shared) {
  const overview = await evalOverview();
  const selected = overview.runs.find((item) => item.id === runId);
  const detail = selected ? await evalRunDetail(selected.id) : [];
  return (
    <>
      <EvalControls models={evalModels()} limits={[...ANSWER_LIMITS]} maxCases={MAX_CASES_PER_RUN} cases={overview.cases} {...progress} />
      <EvalReport overview={overview} selected={selected} detail={detail} />
    </>
  );
}

async function Chat({ runId, progress }: Shared) {
  const overview = await chatEvalOverview();
  const selected = overview.runs.find((item) => item.id === runId);
  const detail = selected ? await chatRunDetail(selected.id) : [];
  const pages = Object.entries(CHAT_PAGES).map(([id, info]) => ({ id, label: info.label }));
  const labels = { ...REPORTS, ...Object.fromEntries(pages.map((page) => ['page:' + page.id, page.label])) };
  return (
    <>
      <ChatControls
        models={evalModels()} maxCases={MAX_CASES_PER_RUN} cases={overview.cases} missingStarters={overview.missingStarters}
        reports={TOOL_NAMES.map((id) => ({ id, label: REPORTS[id] }))} pages={pages} {...progress}
      />
      <ChatReport overview={overview} selected={selected} detail={detail} labels={labels} />
    </>
  );
}
