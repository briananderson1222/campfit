'use client';

import { useState } from 'react';
import { AlertTriangle, Loader2, Telescope } from 'lucide-react';
import type { AggregatorDiscoverySummary } from '@/lib/ingestion/aggregator/aggregator-extraction';

type RunState = 'idle' | 'running' | 'done' | 'error';

export function RunDiscoveryButton({ aggregatorId, tosApproved, onDiscovered }: {
  aggregatorId: string;
  tosApproved: boolean;
  onDiscovered: () => void;
}) {
  const [state, setState] = useState<RunState>('idle');
  const [summary, setSummary] = useState<AggregatorDiscoverySummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runDiscovery() {
    if (!tosApproved) return;
    setState('running');
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/aggregators/${aggregatorId}/discover`, { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.pageErrors)) {
        setState('error');
        setErrorMsg(data?.error ?? 'Failed to run discovery');
        return;
      }
      setSummary(data as AggregatorDiscoverySummary);
      setState('done');
      onDiscovered();
    } catch (err) {
      setState('error');
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run discovery');
    }
  }

  return (
    <div className="glass-panel p-5">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <Telescope className="w-5 h-5 text-pine-500 mt-0.5 shrink-0" />
          <div>
            <p className="font-display font-bold text-bark-700">Run discovery</p>
            <p className="text-sm text-bark-400 mt-0.5">
              {tosApproved
                ? 'Crawl this aggregator and extract candidate providers for review.'
                : 'An admin must approve the site’s terms before discovery can run.'}
            </p>
          </div>
        </div>
        <button
          onClick={runDiscovery}
          disabled={!tosApproved || state === 'running'}
          title={tosApproved ? undefined : 'Waiting for terms approval'}
          className="inline-flex items-center gap-2 rounded-xl bg-pine-600 px-4 py-2 text-sm font-semibold text-cream-50 transition-colors hover:bg-pine-700 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
        >
          {state === 'running' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Telescope className="w-4 h-4" />}
          {state === 'running' ? 'Running…' : 'Run discovery'}
        </button>
      </div>

      {state === 'done' && summary && (
        <div className="mt-4 text-sm text-bark-600 border-t border-cream-200/60 pt-3">
          Discovered {summary.discoveredCandidates} candidate{summary.discoveredCandidates !== 1 ? 's' : ''} across{' '}
          {summary.discoveredPages} page{summary.discoveredPages !== 1 ? 's' : ''} —{' '}
          {summary.enqueuedNew} new, {summary.enqueuedNearDuplicate} possible duplicate
          {summary.enqueuedNearDuplicate !== 1 ? 's' : ''}, {summary.skippedDuplicate} skipped as exact duplicates.
          {summary.pageErrors.length > 0 && (
            <span className="text-amber-600"> ({summary.pageErrors.length} page error{summary.pageErrors.length !== 1 ? 's' : ''})</span>
          )}
        </div>
      )}

      {state === 'error' && (
        <div className="mt-4 flex items-center gap-2 text-sm text-red-500">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {errorMsg ?? 'Discovery failed'}
        </div>
      )}
    </div>
  );
}
