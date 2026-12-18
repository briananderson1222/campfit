import Link from 'next/link';
import type { chatEvalOverview, chatRunDetail, ChatRunSummary } from '@/lib/admin/chat-evals';
import { modelName, n, Panel, share, STATUS, Table, when } from './eval-report';
import { RetireCase, StopRun } from './retire-case';

type Overview = Awaited<ReturnType<typeof chatEvalOverview>>;
type Detail = Awaited<ReturnType<typeof chatRunDetail>>;

/** What went wrong with one turn, first failure first. */
function verdict(row: Detail[number], label: (id: string) => string) {
  if (row.reason) return row.reason;
  if (!row.picked) return 'Gave no usable choice of report';
  if (!row.routed) return `Chose ${label(row.picked)}`;
  if (row.named === false) return 'Did not name the camp';
  if (!row.answered) return 'Wrote no usable answer';
  if (row.grounded === false) return 'Answer has a figure that is not in the report or worked out from it';
  return 'Right';
}

export function ChatReport({ overview, selected, detail, labels }: { overview: Overview; selected?: ChatRunSummary; detail: Detail; labels: Record<string, string> }) {
  const label = (id: string) => labels[id] ?? id;
  const compared = overview.runs.filter((run) => run.cases > 0).slice(0, 4);
  const reports = [...new Set(overview.reports.filter((row) => compared.some((run) => run.id === row.run)).map((row) => row.report))]
    .sort((a, b) => label(a).localeCompare(label(b)));
  return (
    <>
      <Panel
        title="Runs"
        note="A question is right when the model chose a report that answers it, named the camp when there was one, and wrote an answer the chat would show whose figures are all in the report or worked out from it (a sum, a difference, a percentage). When a model fails any of these the chat falls back to keyword matching, so staff still get a report."
      >
        {overview.runs.length === 0 ? <p className="text-sm">No evaluation has been run yet.</p> : (
          <Table label="Chat evaluation runs" head={['Run', 'Questions right', 'Right report', 'Named the camp', 'Usable answer', 'Figures from the report', 'Tokens per question', 'Seconds per question', 'Status']}>
            {overview.runs.map((run) => (
              <tr key={run.id} className={selected?.id === run.id ? 'bg-pine-50 dark:bg-pine-900/30' : undefined}>
                <td>
                  <Link className="font-semibold text-pine-700 hover:underline" href={`/admin/crawls/evals?kind=chat&run=${run.id}#run`} prefetch={false}>{modelName(run.model)}</Link>
                  <span className="block text-xs text-bark-500">{when(run.created)}</span>
                </td>
                <td className="font-semibold">{share(run.right, run.cases)}<span className="block text-xs font-normal text-bark-500">{run.right} of {run.cases}</span></td>
                <td>{run.routed} of {run.cases}</td>
                <td>{run.asked ? `${run.named} of ${run.asked}` : '—'}</td>
                <td>{run.answered} of {run.cases}</td>
                <td>{run.answered ? `${run.grounded} of ${run.answered}` : '—'}</td>
                <td>{run.cases ? n(Math.round(run.tokens / run.cases)) : '—'}</td>
                <td>{run.cases ? (run.ms / run.cases / 1000).toFixed(1) : '—'}</td>
                <td>
                  {STATUS[run.status] ?? run.status}
                  {run.reason && <span className="block max-w-56 text-xs text-bark-500 sm:ml-auto">{run.reason}</span>}
                  {(run.status === 'QUEUED' || run.status === 'RUNNING') && <span className="block"><StopRun id={run.id} /></span>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      {compared.length > 0 && reports.length > 0 && (
        <Panel title="By report" note="How often each model chose a right report, by the report the question was about, for the four most recent runs.">
          <Table label="Right report by topic" head={['Question about', ...compared.map((run) => `${modelName(run.model)} · ${when(run.created)}`)]}>
            {reports.map((report) => (
              <tr key={report}>
                <td>{label(report)}</td>
                {compared.map((run) => {
                  const row = overview.reports.find((item) => item.run === run.id && item.report === report);
                  return <td key={run.id}>{row ? `${row.routed} of ${row.asked}` : '—'}</td>;
                })}
              </tr>
            ))}
          </Table>
        </Panel>
      )}

      {selected && (
        <div id="run" className="scroll-mt-24">
          <Panel title={`${modelName(selected.model)}, ${when(selected.created)}`} note="Each question in this run with the answer the model wrote from the sample report, the ones it got wrong first.">
            {detail.length === 0 ? <p className="text-sm">No question has been asked yet.</p> : (
              <Table label="Questions in this run" head={['Question', 'Result', 'Right report', 'Tokens', 'Seconds']}>
                {detail.map((row) => (
                  <tr key={row.case}>
                    <td className="max-w-xl [overflow-wrap:anywhere]">
                      {row.message}
                      {row.reply && <span className="mt-1 block whitespace-pre-line border-l-2 border-current/20 pl-2 text-xs text-bark-500">{row.reply}</span>}
                    </td>
                    <td>{verdict(row, label)}</td>
                    <td>{row.reports.map(label).join(' or ')}</td>
                    <td>{row.tokens === null ? '—' : n(row.tokens)}</td>
                    <td>{row.ms === null ? '—' : (row.ms / 1000).toFixed(1)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
        </div>
      )}

      <Panel title="Question library" note="Retire a question when it has no single right answer any more. A retired question is skipped by later runs and can be brought back.">
        {overview.caseList.length === 0 ? <p className="text-sm">No questions yet. Add the starter questions above.</p> : (
          <Table label="Questions" head={['Question', 'Right report', 'Camp', 'Added by', '']}>
            {overview.caseList.map((item) => (
              <tr key={item.id} className={item.retired ? 'opacity-60' : undefined}>
                <td className="[overflow-wrap:anywhere]">
                  {item.message}
                  {(item.page || item.history.length > 0) && (
                    <span className="block text-xs text-bark-500">
                      {[item.page && `Asked on ${labels['page:' + item.page] ?? item.page}`, item.history.length > 0 && 'A follow-up question'].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </td>
                <td>{item.reports.map(label).join(' or ')}</td>
                <td>{item.query ?? '—'}</td>
                <td>{item.source === 'starter' ? 'Starter set' : 'Staff'}</td>
                <td><RetireCase chat id={item.id} name={item.message} retired={item.retired} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  );
}
