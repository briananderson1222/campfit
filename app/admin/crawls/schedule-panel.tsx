'use client';

import { budgets } from '@/lib/ingestion/response-budget';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Settings, Clock, AlertTriangle, ToggleLeft, ToggleRight, Loader2, XCircle } from 'lucide-react';
import type { CrawlSchedule, CrawlSchedulePriority } from '@/lib/admin/schedule-repository';
import {
  BATCH_SIZE_OPTIONS,
  PRIORITY_COPY,
  priorityLabel,
  describeLastRun,
  describeNextRun,
  classifyScheduleLoad,
  type ScheduleResponse,
} from './schedule-panel-view';

const PRIORITY_ICONS: Record<CrawlSchedulePriority, React.ReactNode> = {
  stale: <Clock className="w-4 h-4" />,
  never_crawled: <AlertTriangle className="w-4 h-4" />,
};

type SchedulePatch = Partial<Pick<CrawlSchedule, 'enabled' | 'priority' | 'batchSize' | 'plannedCents' | 'responseBudget' | 'retryModel'>>;

/** The panel's own initial-load state — distinct from `'loading'` so a
 * failed GET renders a "failed to load" message with a retry affordance
 * instead of either crashing (a non-ok response's body treated as data) or
 * spinning forever (a network rejection with nowhere to render its error). */
type PanelState =
  | { status: 'loading' }
  | { status: 'ready'; data: ScheduleResponse }
  | { status: 'error'; message: string };

export function SchedulePanel() {
  const [panelState, setPanelState] = useState<PanelState>({ status: 'loading' });
  const [saving, setSaving] = useState(false);
  const [patchError, setPatchError] = useState<string | null>(null);

  const loadSchedule = useCallback(() => {
    let cancelled = false;
    setPanelState({ status: 'loading' });
    fetch('/api/admin/crawl-schedule')
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        return classifyScheduleLoad(r.ok ? { kind: 'ok', body } : { kind: 'http-error', status: r.status, body });
      })
      .catch(() => classifyScheduleLoad({ kind: 'network-error' }))
      .then((result) => {
        if (cancelled) return;
        setPanelState(
          result.status === 'ready'
            ? { status: 'ready', data: result.data }
            : { status: 'error', message: result.message }
        );
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => loadSchedule(), [loadSchedule]);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const openSchedule = () => { if (location.hash === '#schedule') setExpanded(true); };
    openSchedule();
    window.addEventListener('hashchange',openSchedule);
    return () => window.removeEventListener('hashchange',openSchedule);
  }, []);

  async function patch(body: SchedulePatch) {
    setSaving(true);
    setPatchError(null);
    try {
      const res = await fetch('/api/admin/crawl-schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setPatchError(data?.error ?? 'Failed to update schedule');
        return;
      }
      const result = classifyScheduleLoad({ kind: 'ok', body: data });
      if (result.status === 'error') setPatchError(result.message);
      else setPanelState(result);
    } catch (err) {
      setPatchError(err instanceof Error ? err.message : 'Error updating schedule');
    } finally {
      setSaving(false);
    }
  }

  if (panelState.status === 'loading') {
    return (
      <div className="glass-panel p-4 mb-4 flex items-center gap-2 text-bark-300 text-sm">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading schedule…
      </div>
    );
  }

  if (panelState.status === 'error') {
    return (
      <div className="glass-panel p-4 mb-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <XCircle className="w-5 h-5 text-red-400 shrink-0" />
          <p className="text-sm text-red-500">{panelState.message}</p>
        </div>
        <button onClick={loadSchedule} className="btn-secondary text-sm">
          Try again
        </button>
      </div>
    );
  }

  const { schedule, lastRun, nextRun } = panelState.data;

  return (
    <div className="glass-panel mb-4 px-4 py-2">
      <button className="flex w-full min-h-11 items-center gap-3 text-left text-sm" aria-expanded={expanded}
        aria-controls="crawl-settings" onClick={()=>setExpanded(!expanded)}>
        <Settings aria-hidden size={18} className="shrink-0"/>
        <span className="flex flex-1 flex-wrap items-center justify-between gap-x-4">
          <span className="font-semibold">Schedule and AI settings</span>
          <span className="text-bark-400">{schedule.enabled ? describeNextRun(nextRun,true) : 'Daily crawl off'}</span>
        </span>
        <ChevronDown aria-hidden size={16} className={expanded ? 'rotate-180' : ''}/>
      </button>
      <div hidden={!expanded} id="crawl-settings" className="space-y-3 py-3 border-t border-cream-300">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-sm font-semibold text-bark-700">Scheduled Crawl</h2>
          <p className="text-xs text-bark-300 mt-0.5">Checks up to {schedule.batchSize} camps each day</p>
        </div>
        <button
          aria-pressed={schedule.enabled}
          aria-label="Scheduled crawl"
          onClick={() => patch({ enabled: !schedule.enabled })}
          disabled={saving}
          title={schedule.enabled ? 'Disable scheduled crawl' : 'Enable scheduled crawl'}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-bark-600 disabled:opacity-50"
        >
          {schedule.enabled
            ? <ToggleRight className="w-5 h-5 text-pine-500" />
            : <ToggleLeft className="w-5 h-5 text-bark-300" />}
          {schedule.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      <p className="text-xs text-bark-500">Daily batches skip open reviews and wait 24 hours between attempts. A first check after registration opens can run after two hours. Unknown opening times use noon Mountain for scheduling. The weekly source sweep runs separately.</p>
      <div className="flex flex-wrap gap-4">
        <label className="text-xs font-medium text-bark-400 flex flex-col gap-1">
          Priority
          <select
            aria-label="Priority"
            value={schedule.priority}
            disabled={saving}
            onChange={(e) => patch({ priority: e.target.value as CrawlSchedulePriority })}
            className="rounded-lg border border-cream-300/60 bg-cream-50/60 px-2 py-1.5 text-sm text-bark-700 disabled:opacity-50"
          >
            {(Object.keys(PRIORITY_COPY) as CrawlSchedulePriority[]).map((p) => (
              <option key={p} value={p}>{priorityLabel(p)}</option>
            ))}
          </select>
        </label>

        <label className="text-xs font-medium text-bark-400 flex flex-col gap-1">
          Batch size
          <select
            aria-label="Batch size"
            value={schedule.batchSize}
            disabled={saving}
            onChange={(e) => patch({ batchSize: Number(e.target.value) })}
            className="rounded-lg border border-cream-300/60 bg-cream-50/60 px-2 py-1.5 text-sm text-bark-700 disabled:opacity-50"
          >
            {BATCH_SIZE_OPTIONS.map((n) => (
              <option key={n} value={n}>{n} camps</option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-1.5 text-xs text-bark-300 self-end pb-1.5">
          {PRIORITY_ICONS[schedule.priority]}
          <span>{PRIORITY_COPY[schedule.priority]?.description}</span>
        </div>
      </div>

      <div className="text-xs text-bark-300 space-y-1 pt-1 border-t border-cream-200/40">
        <p className="pt-1.5">
          Last daily run:{' '}
          {lastRun
            ? <Link href={`/admin/crawls?runId=${lastRun.id}`} className="text-pine-500 hover:text-pine-600 font-medium">
                {describeLastRun(lastRun)}
              </Link>
            : describeLastRun(null)}
        </p>
        <p>{describeNextRun(nextRun, schedule.enabled)}</p>
      </div>

      <div className="border-t pt-3 space-y-2 text-sm">
        <h3 className="font-bold">Planned spend per scheduled batch</h3>
        <p>Use past model prices to select daily listing reads. A limit skips unpriced reads. Actual charges may vary with retries and page size. Manual reads and separate sweeps are outside this estimate.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('plannedCents');
          patch({ plannedCents: value === '' ? null : Number(value) });
        }}>
          <label>Limit in US cents · leave blank for no limit
            <input key={schedule.plannedCents ?? 'none'} type="number" min="0" max="100000" step="1"
              name="plannedCents" defaultValue={schedule.plannedCents ?? ''} disabled={saving}
              className="input-field block my-1 min-h-11 max-w-full" />
          </label>
          <button className="min-h-11 font-bold underline" disabled={saving}>Save limit</button>
        </form>
        <p role="status">{schedule.plannedCents == null ? 'No planning limit' : `Current limit $${(schedule.plannedCents / 100).toFixed(2)}`}</p>
        <h3 className="font-bold">AI response limits</h3>
        <p>Applies to manual and scheduled refreshes of existing camps. Each section gets its own limit. The weekly source sweep runs separately.</p>
        <div className="flex flex-wrap gap-3">
          <label className="min-w-0">Response budget
            <select className="input-field block my-1 min-h-11 max-w-full" disabled={saving}
              value={schedule.responseBudget ?? -1} onChange={e=>patch({responseBudget:Number(e.target.value)})}>
              {budgets.map(n=><option key={n} value={n}>{n===-1?'Learn only':n===0?'Automatic':'Fixed · '+n.toLocaleString('en-US')+' tokens'}</option>)}
            </select>
          </label>
          <label className="min-w-0">Focused retry model
            <select className="input-field block my-1 min-h-11 max-w-full" disabled={saving}
              value={schedule.retryModel ?? 'default'} onChange={e=>patch({retryModel:e.target.value==='glm-5.4'?'glm-5.4':'default'})}>
              <option value="default">Default model</option>
              <option value="glm-5.4">GLM-5.4 · Z.AI</option>
            </select>
          </label>
        </div>
        <p role="status">{saving?'Saving…':schedule.responseBudget===0?
          'Automatic gives a page it has not read before 16,384 tokens, the most there is. Three reads that use little lower that page’s limit one step; a cut-off raises it again at once, and an answer cut off at 16,384 is read again in smaller parts. You pay for what an answer uses, not for the limit.':
          (schedule.responseBudget ?? -1)===-1?
          'Learn only records usage and suggests limits in the run log. Standard reads and focused retries get 16,384 tokens. No extra requests.':
          'Fixed applies the same limit to every section, including retries. Larger answers can take longer and cost more.'}</p>
        {(panelState.data.override || panelState.data.customModel) && <p>Server overrides take precedence on this deployment. Other runners may have different settings.</p>}
        <details>
          <summary className="cursor-pointer py-2 font-semibold">Recent usage and cutoffs</summary>
          <p>Up to 2,000 page reads from the last 100 completed runs within 30 days. Counts exclude cached pages and checks that skipped AI.</p>
          {panelState.data.usage===null && <p>Usage history is temporarily unavailable.</p>}
          {panelState.data.suggestions?.map(({model,focused,from,to,pages},i)=>
            <p key={i} className="my-2 font-semibold">Automatic would change {pages} {pages===1?'page':'pages'} for {model} · {focused?'Focused retry':'Standard'} from {from.toLocaleString('en-US')} to {to.toLocaleString('en-US')} tokens.</p>
          )}
          {panelState.data.usage?.length===0 && <p>No measured responses yet. Older runs have no token breakdown.</p>}
          {panelState.data.usage?.map((sample,i)=><p className="py-2 border-t wrap-anywhere" key={i}>
            <strong>{sample.model} · {sample.focused?'Focused retry':'Standard'} · {sample.mode} · {sample.limit.toLocaleString('en-US')} tokens</strong><br/>
            {sample.calls} calls · {sample.cutoffs} cut off · {sample.errors} failed · {sample.reported} with usage
            {sample.reported>0 && <> · {sample.tokens.toLocaleString('en-US')} output tokens · {sample.peak.toLocaleString('en-US')} peak</>}
          </p>)}
        </details>
      </div>
      </div>
      {patchError && (
        <p role="alert" className="text-xs text-red-500 bg-red-50 border border-red-100 rounded px-2 py-1">{patchError}</p>
      )}
    </div>
  );
}
