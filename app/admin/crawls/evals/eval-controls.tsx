'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAdminSave } from '@/components/admin/use-admin-save';

type Props = {
  models: { id: string; label: string; provider: string }[];
  limits: number[];
  maxCases: number;
  cases: { active: number; retired: number; reviewed: number; rules: number; applied: number };
  running: boolean;
  /** A run with pages left and no request reading them. */
  waiting?: string;
};

const field = 'mt-1 block w-full rounded-lg border border-cream-300 bg-white px-2 py-2 text-sm font-normal dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200';

export function EvalControls({ models, limits, maxCases, cases, running, waiting }: Props) {
  const router = useRouter();
  const run = useAdminSave();
  const add = useAdminSave();
  const [added, setAdded] = useState('');
  const [started, setStarted] = useState(false);
  const busy = running || started;

  // Results land one case at a time. Keep the tables current while a run is going.
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => router.refresh(), 6000);
    return () => clearInterval(timer);
  }, [busy, router]);
  // A long run reads in steps of a few minutes. Ask for the next step; the
  // server ignores the request if a step is already under way.
  const asked = useRef(0);
  useEffect(() => {
    if (!waiting || Date.now() - asked.current < 20000) return;
    asked.current = Date.now();
    void fetch('/api/admin/evals/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ continue: waiting }) }).catch(() => {});
  }, [waiting, cases, running]);
  useEffect(() => {
    if (!running && started) {
      const timer = setTimeout(() => setStarted(false), 20000);
      return () => clearTimeout(timer);
    }
  }, [running, started]);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = await run.saveJson<{ runId: string }>('/api/admin/evals/runs', {
      model: data.get('model'), answerLimit: Number(data.get('answerLimit')), caseLimit: Number(data.get('caseLimit')), ruleReviews: data.has('ruleReviews'),
    }, 'POST');
    if (result?.runId) setStarted(true);
  }
  async function addCases() {
    setAdded('');
    const result = await add.saveJson<{ considered: number; added: number; pageMissing: number; pageTooLarge: number; notHtml: number }>('/api/admin/evals/cases', {}, 'POST');
    if (!result) return;
    const skipped = result.pageMissing + result.pageTooLarge + result.notHtml;
    setAdded(result.considered === 0 ? 'Every reviewed proposal already has a case.'
      : `Added ${result.added} case${result.added === 1 ? '' : 's'}.` + (skipped ? ` ${skipped} had no stored page that can be replayed.` : ''));
  }

  const usable = cases.reviewed + cases.rules;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="glass-panel p-4 sm:p-5">
        <h2 className="font-display text-lg font-bold text-bark-700">Cases</h2>
        <p className="mt-0.5 text-sm text-bark-700">
          A case is one provider page a reviewer has been through: the page as it was read, and which suggested values they applied or kept.
        </p>
        <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
          <div><dt className="text-xs font-semibold text-bark-400">In use</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{cases.active}</dd></div>
          <div><dt className="text-xs font-semibold text-bark-400">Reviewed by a person</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{cases.reviewed}</dd></div>
          <div><dt className="text-xs font-semibold text-bark-400">From the rule-based pass</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{cases.rules}</dd></div>
        </dl>
        <p className="mt-2 text-xs text-bark-500">
          {cases.applied} applied values across the cases in use are what a model is scored on.{cases.retired > 0 && ` ${cases.retired} retired.`}
        </p>
        <button type="button" className="btn-secondary mt-3 text-sm" disabled={add.saving} onClick={addCases}>
          {add.saving ? 'Adding…' : 'Add cases from recent reviews'}
        </button>
        <p role="status" className="mt-2 text-sm text-pine-700">{added}</p>
        {add.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{add.error}</p>}
      </section>

      <section className="glass-panel p-4 sm:p-5">
        <h2 className="font-display text-lg font-bold text-bark-700">Run an evaluation</h2>
        <p className="mt-0.5 text-sm text-bark-700">
          The model reads each case’s stored page through the same code as a crawl, oldest review first, so two runs over the same number of cases read the same pages. Keep this page open during a long run: it reads in steps of a few minutes and this page starts each one.
        </p>
        {models.length === 0 ? (
          <p className="mt-3 text-sm font-semibold">No model is available. Check the model key in the crawl settings.</p>
        ) : (
          <form onSubmit={start} className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-semibold sm:col-span-3">
              Model
              <select name="model" className={field} required>
                {models.map((model) => <option key={model.id} value={model.id}>{model.label} ({model.provider})</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">
              Answer limit (tokens)
              <select name="answerLimit" className={field} defaultValue="4096">
                {limits.map((limit) => <option key={limit} value={limit}>{limit.toLocaleString('en-US')}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">
              Cases
              <input name="caseLimit" type="number" min={1} max={maxCases} defaultValue={Math.min(12, Math.max(1, usable))} className={field} required />
            </label>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" name="ruleReviews" className="size-5 accent-pine-600" defaultChecked={cases.reviewed === 0} />
              Include rule-based cases
            </label>
            <div className="sm:col-span-3">
              <button className="btn-primary text-sm" disabled={run.saving || busy || usable === 0}>
                {busy ? 'Running…' : run.saving ? 'Starting…' : 'Run evaluation'}
              </button>
              {usable === 0 && <span className="ml-3 text-sm">Add cases first.</span>}
            </div>
            {run.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300 sm:col-span-3">{run.error}</p>}
          </form>
        )}
      </section>
    </div>
  );
}
