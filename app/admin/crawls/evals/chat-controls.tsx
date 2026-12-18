'use client';

import { useState, type FormEvent } from 'react';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { useRunProgress } from './run-progress';

type Props = {
  models: { id: string; label: string; provider: string }[];
  maxCases: number;
  cases: { active: number; retired: number; starter: number; keyword: number };
  missingStarters: number;
  reports: { id: string; label: string }[];
  pages: { id: string; label: string }[];
  running: boolean;
  waiting?: string;
};

const field = 'mt-1 block w-full rounded-lg border border-cream-300 bg-white px-2 py-2 text-sm font-normal dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200';

export function ChatControls({ models, maxCases, cases, missingStarters, reports, pages, running, waiting }: Props) {
  const run = useAdminSave();
  const add = useAdminSave();
  const starter = useAdminSave();
  const [report, setReport] = useState(reports[0]?.id ?? '');
  const [note, setNote] = useState('');
  const { busy, begin } = useRunProgress(running, waiting);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = await run.saveJson<{ runId: string }>('/api/admin/evals/runs', { kind: 'chat', model: data.get('model'), caseLimit: Number(data.get('caseLimit')) }, 'POST');
    if (result?.runId) begin();
  }
  async function addQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNote('');
    const form = event.currentTarget;
    const data = new FormData(form);
    const result = await add.saveJson<{ ok: true }>('/api/admin/evals/chat-cases', {
      message: data.get('message'), reports: [data.get('report')], query: data.get('query') ?? '', page: data.get('page') || undefined,
    }, 'POST');
    if (!result) return;
    form.reset();
    setReport(reports[0]?.id ?? '');
    setNote('Added.');
  }
  async function addStarters() {
    setNote('');
    const result = await starter.saveJson<{ added: number }>('/api/admin/evals/chat-cases', { starter: true }, 'POST');
    if (result) setNote(`Added ${result.added} starter question${result.added === 1 ? '' : 's'}.`);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="glass-panel p-4 sm:p-5">
        <h2 className="font-display text-lg font-bold text-bark-700">Questions</h2>
        <p className="mt-0.5 text-sm text-bark-700">
          A case is a question staff ask Ask CampFit and the report that answers it. The model is asked through the chat’s own code, with sample reports in place of live figures.
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs font-semibold text-bark-400">In use</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{cases.active}</dd></div>
          <div><dt className="text-xs font-semibold text-bark-400">Right with no model</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{cases.keyword} of {cases.active}</dd></div>
        </dl>
        <p className="mt-2 text-xs text-bark-500">
          “Right with no model” is how many the chat’s keyword matching sends to a right report. A model is only worth its tokens above that.{cases.retired > 0 && ` ${cases.retired} retired.`}
        </p>
        {missingStarters > 0 && (
          <button type="button" className="btn-secondary mt-3 text-sm" disabled={starter.saving} onClick={addStarters}>
            {starter.saving ? 'Adding…' : `Add ${missingStarters} starter question${missingStarters === 1 ? '' : 's'}`}
          </button>
        )}
        {starter.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{starter.error}</p>}
        <form onSubmit={addQuestion} className="mt-4 grid gap-3 border-t border-current/15 pt-3 sm:grid-cols-2">
          <label className="text-sm font-semibold sm:col-span-2">
            Add a question
            <input name="message" className={field} required minLength={3} maxLength={1000} placeholder="Which camps lost their dates this week?" />
          </label>
          <label className="text-sm font-semibold">
            Report that answers it
            <select name="report" className={field} value={report} onChange={(event) => setReport(event.target.value)}>
              {reports.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          {report === 'listing' ? (
            <label className="text-sm font-semibold">
              Camp it names
              <input name="query" className={field} required minLength={2} maxLength={80} />
            </label>
          ) : (
            <label className="text-sm font-semibold">
              Asked on page (optional)
              <select name="page" className={field} defaultValue="">
                <option value="">Any page</option>
                {pages.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
          )}
          <div className="sm:col-span-2">
            <button className="btn-secondary text-sm" disabled={add.saving}>{add.saving ? 'Adding…' : 'Add question'}</button>
          </div>
          {add.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300 sm:col-span-2">{add.error}</p>}
        </form>
        <p role="status" className="mt-2 text-sm text-pine-700">{note}</p>
      </section>

      <section className="glass-panel p-4 sm:p-5">
        <h2 className="font-display text-lg font-bold text-bark-700">Run an evaluation</h2>
        <p className="mt-0.5 text-sm text-bark-700">
          Each question takes two model calls, as in the chat: one to choose a report, one to answer from it. Questions are asked in the order they were added.
        </p>
        {models.length === 0 ? (
          <p className="mt-3 text-sm font-semibold">No model is available. Check the model key in the crawl settings.</p>
        ) : (
          <form onSubmit={start} className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-semibold sm:col-span-2">
              Model
              <select name="model" className={field} required>
                {models.map((model) => <option key={model.id} value={model.id}>{model.label} ({model.provider})</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">
              Questions
              <input name="caseLimit" type="number" min={1} max={maxCases} defaultValue={Math.min(maxCases, Math.max(1, cases.active))} className={field} required />
            </label>
            <div className="sm:col-span-3">
              <button className="btn-primary text-sm" disabled={run.saving || busy || cases.active === 0}>
                {busy ? 'Running…' : run.saving ? 'Starting…' : 'Run evaluation'}
              </button>
              {cases.active === 0 && <span className="ml-3 text-sm">Add questions first.</span>}
            </div>
            {run.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300 sm:col-span-3">{run.error}</p>}
          </form>
        )}
      </section>
    </div>
  );
}
