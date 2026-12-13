'use client';

import { useState } from 'react';
import { AlertTriangle, Loader2, Telescope } from 'lucide-react';
import { safeExternalHref, displayExternalUrl } from '@/lib/admin/safe-url';
import type { AggregatorDiscoverySummary } from '@/lib/ingestion/aggregator/aggregator-extraction';

type RunState = 'idle' | 'running' | 'done' | 'error';

function pageGuidance(kind: AggregatorDiscoverySummary['pageErrors'][number]['kind']) {
  switch (kind) {
    case 'ambiguous': return 'Some provider details were mixed together. Check names and websites on this page before adding the missing providers.';
    case 'partial': return 'Only part of this page was read. Compare the remaining providers with the candidate list.';
    case 'fetch': return 'This page did not load. Check the link and site access before trying again.';
    default: return 'The crawler could not read provider details. Check the listings on this page.';
  }
}

export function RunDiscoveryButton({ aggregatorId, tosApproved, onDiscovered }: {
  aggregatorId: string;
  tosApproved: boolean;
  onDiscovered: () => void;
}) {
  const [state, setState] = useState<RunState>('idle');
  const [summary, setSummary] = useState<AggregatorDiscoverySummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runDiscovery() {
    if (!tosApproved || state === 'running') return;
    setState('running');
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/aggregators/${aggregatorId}/discover`, { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.pageErrors) ||
          !data.pageErrors.every((issue: { url?: unknown } | null) => typeof issue?.url === 'string') ||
          ![data.discoveredCandidates, data.discoveredPages, data.enqueuedNew, data.enqueuedNearDuplicate,
            data.skippedDuplicate].every(value => Number.isSafeInteger(value) && value >= 0)) {
        setState('error');
        setErrorMsg(typeof data?.error === 'string' ? data.error : 'Could not confirm discovery. Check your sign-in and reload the candidates.');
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
        <div role="status" className="mt-4 space-y-2 text-sm text-bark-600 border-t border-cream-200/60 pt-3">
          <p>
            Checked {summary.discoveredPages} page{summary.discoveredPages !== 1 ? 's' : ''}.
            {' '}Queued {summary.enqueuedNew} new provider{summary.enqueuedNew !== 1 ? 's' : ''} and {summary.enqueuedNearDuplicate} possible duplicate{summary.enqueuedNearDuplicate !== 1 ? 's' : ''} for review.
            {' '}Skipped {summary.skippedDuplicate} exact duplicate{summary.skippedDuplicate !== 1 ? 's' : ''}.
            {summary.skippedSelf > 0 && ` Excluded ${summary.skippedSelf} listing${summary.skippedSelf === 1 ? '' : 's'} for the directory itself.`}
          </p>
          {summary.truncated && <p>The crawl reached its page limit. More listings may be available.</p>}
          {summary.pageErrors.length > 0 && (
            <details open className="rounded-lg bg-amber-50 p-3 text-bark-700">
              <summary className="cursor-pointer font-semibold">Pages to check ({summary.pageErrors.length})</summary>
              <ul className="mt-2 space-y-2">
                {summary.pageErrors.map(({ url, kind }, index) => {
                  const href = safeExternalHref(url);
                  return (
                    <li key={index} className="break-words">
                      {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{displayExternalUrl(href)}</a>
                        : <strong>Page {index + 1}</strong>}
                      <p>{pageGuidance(kind)}</p>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      )}

      {state === 'error' && (
        <div role="alert" className="mt-4 flex items-center gap-2 text-sm text-red-500">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {errorMsg ?? 'Discovery failed'}
        </div>
      )}
    </div>
  );
}
