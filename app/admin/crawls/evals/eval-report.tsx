import Link from 'next/link';
import type { ReactNode } from 'react';
import type { EvalRunSummary, evalOverview, evalRunDetail } from '@/lib/admin/evals';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { RetireCase, StopRun } from './retire-case';

type Overview = Awaited<ReturnType<typeof evalOverview>>;
type Detail = Awaited<ReturnType<typeof evalRunDetail>>;

export const n = (value: number) => value.toLocaleString('en-US');
export const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) + '%' : '—');
export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' });
export const modelName = (ref: string) => ref.split('@')[0];
export const STATUS: Record<string, string> = { QUEUED: 'Running', RUNNING: 'Running', DONE: 'Finished', FAILED: 'Stopped' };
const OUTCOME: Record<string, string> = {
  read: 'Read', 'no-match': 'Could not pick the program', 'cut-off': 'Answer cut off', error: 'Read failed',
};
const FIELD: Record<string, string> = {
  match: 'right', present: 'written', partial: 'part', different: 'different', missing: 'missed',
  repeated: 'suggested again', quiet: 'not suggested', changed: 'suggested differently',
};
const WRONG = new Set(['partial', 'different', 'missing', 'repeated']);

export function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={label}>
        <thead>
          <tr className="border-b border-current/15 text-left text-xs font-semibold uppercase tracking-wide text-bark-400">
            {head.map((title, i) => <th key={title} scope="col" className={'px-2 py-2' + (i ? ' text-right' : '')}>{title}</th>)}
          </tr>
        </thead>
        <tbody className="tabular-nums [&_td]:px-2 [&_td]:py-2 [&_td:not(:first-child)]:text-right [&_tr]:border-b [&_tr]:border-current/10">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function Panel({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <section className="glass-panel min-w-0 p-4 sm:p-5">
      <h2 className="font-display text-lg font-bold text-bark-700">{title}</h2>
      <p className="mb-3 mt-0.5 max-w-3xl text-sm text-bark-700">{note}</p>
      {children}
    </section>
  );
}

export function EvalReport({ overview, selected, detail }: { overview: Overview; selected?: EvalRunSummary; detail: Detail }) {
  const finished = overview.runs.filter((run) => run.cases > 0);
  const compared = finished.slice(0, 4);
  const fields = [...new Set(overview.fields.filter((row) => compared.some((run) => run.id === row.run)).map((row) => row.field))]
    .sort((a, b) => humanizeFieldName(a).localeCompare(humanizeFieldName(b)));
  const cell = (run: string, field: string) => overview.fields.find((row) => row.run === run && row.field === field);
  return (
    <>
      <Panel
        title="Runs"
        note="“Values right” is the share of reviewer-applied values the model read the same way. A page the model could not read counts every value on it as missed; “Right on pages read” leaves those pages out, so it shows how well the model reads apart from whether the reader could match the page to the listing. “Suggested again” is the share of values a reviewer turned down that the model proposed unchanged."
      >
        {overview.runs.length === 0 ? (
          <p className="text-sm">No evaluation has been run yet.</p>
        ) : (
          <Table label="Evaluation runs" head={['Run', 'Answer limit', 'Pages read', 'Values right', 'Right on pages read', 'Could not pick program', 'Cut off', 'Suggested again', 'Tokens per page', 'Seconds per page', 'Status']}>
            {overview.runs.map((run) => (
              <tr key={run.id} className={selected?.id === run.id ? 'bg-pine-50 dark:bg-pine-900/30' : undefined}>
                <td>
                  <Link className="font-semibold text-pine-700 hover:underline" href={`/admin/crawls/evals?run=${run.id}#run`} prefetch={false}>
                    {modelName(run.model)}
                  </Link>
                  <span className="block text-xs text-bark-500">{when(run.created)}{run.ruleReviews && ' · with rule-based cases'}</span>
                </td>
                <td>{n(run.answerLimit)}</td>
                <td>{run.read} of {run.cases}{run.cases < run.caseLimit && (run.status === 'QUEUED' || run.status === 'RUNNING') && <span className="block text-xs text-bark-500">{run.caseLimit - run.cases} to go at most</span>}</td>
                <td className="font-semibold">{run.accuracy === null ? '—' : Math.round(run.accuracy * 100) + '%'}<span className="block text-xs font-normal text-bark-500">{run.matched} of {run.scored}</span></td>
                <td>{share(run.matched, run.readScored)}<span className="block text-xs text-bark-500">{run.matched} of {run.readScored}</span></td>
                <td>{run.noMatch}</td>
                <td>{run.cutOff}</td>
                <td>{share(run.repeated, run.declined)}</td>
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

      {compared.length > 0 && fields.length > 0 && (
        <Panel title="By field" note="Values right out of values scored, for the four most recent runs. Descriptions and details count as right when the model wrote one: free text is not compared word for word.">
          <Table label="Values right by field" head={['Field', ...compared.map((run) => `${modelName(run.model)} · ${n(run.answerLimit)} · ${when(run.created)}`)]}>
            {fields.map((field) => (
              <tr key={field}>
                <td>{humanizeFieldName(field)}</td>
                {compared.map((run) => {
                  const row = cell(run.id, field);
                  return <td key={run.id}>{row ? `${row.matched} of ${row.scored}` : '—'}</td>;
                })}
              </tr>
            ))}
          </Table>
        </Panel>
      )}

      {selected && (
        <div id="run" className="scroll-mt-24">
          <Panel title={`${modelName(selected.model)} at ${n(selected.answerLimit)} tokens, ${when(selected.created)}`} note="Each page in this run, worst first. Fields a reviewer applied are listed with what the model did; turned-down suggestions are listed only when the model made them again.">
            {detail.length === 0 ? <p className="text-sm">No page has been read yet.</p> : (
              <Table label="Pages in this run" head={['Listing', 'Result', 'Values right', 'Fields', 'Tokens', 'Seconds']}>
                {detail.map((row) => {
                  const notable = Object.entries(row.fields).filter(([, outcome]) => WRONG.has(outcome)).sort(([a], [b]) => humanizeFieldName(a).localeCompare(humanizeFieldName(b)));
                  return (
                    <tr key={row.case}>
                      <td className="[overflow-wrap:anywhere]">{row.name}</td>
                      <td>{OUTCOME[row.outcome] ?? row.outcome}{row.reason && <span className="block text-xs text-bark-500">{row.reason}</span>}</td>
                      <td>{row.matched} of {row.scored}</td>
                      <td className="max-w-80 text-xs">
                        {notable.length ? notable.map(([field, outcome]) => `${humanizeFieldName(field)}: ${FIELD[outcome]}`).join(' · ') : row.outcome === 'read' ? 'All right' : '—'}
                      </td>
                      <td>{row.tokens === null ? '—' : n(row.tokens)}</td>
                      <td>{row.ms === null ? '—' : (row.ms / 1000).toFixed(1)}</td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>
      )}

      <Panel title="Case library" note="Retire a case when its review was wrong or the page is no longer a fair test. A retired case is skipped by later runs and can be brought back.">
        {overview.caseList.length === 0 ? <p className="text-sm">No cases yet. Add some from recent reviews above.</p> : (
          <Table label="Cases" head={['Listing', 'Reviewed', 'Applied', 'Kept', 'Source', '']}>
            {overview.caseList.map((item) => (
              <tr key={item.id} className={item.retired ? 'opacity-60' : undefined}>
                <td className="[overflow-wrap:anywhere]">{item.name}<span className="block text-xs text-bark-500">{item.site}</span></td>
                <td>{when(item.reviewed)}</td>
                <td>{item.applied}</td>
                <td>{item.kept}</td>
                <td>{item.origin === 'review' ? 'Person' : 'Rule-based pass'}</td>
                <td><RetireCase id={item.id} name={item.name} retired={item.retired} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  );
}
