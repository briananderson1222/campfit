'use client';

import { RunDiscoveryButton } from './run-discovery-button';
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, Quote, XCircle } from 'lucide-react';
import { displayExternalUrl, safeExternalHref } from '@/lib/admin/safe-url';
import {
  classifyCandidatesLoad,
  classifyOnboardResponse,
  dedupeBadge,
  dedupeBadgeClassName,
  onboardResultCopy,
  snapshotSourceHref,
  truncateExcerpt,
  type AggregatorCandidateRow,
  type OnboardResultRow,
} from './candidates-panel-view';

type PanelState =
  | { status: 'loading' }
  | { status: 'ready'; candidates: AggregatorCandidateRow[] }
  | { status: 'error'; message: string };

export function AggregatorDiscovery({ aggregatorId, tosApproved }: { aggregatorId: string; tosApproved: boolean }) {
  const [revision, setRevision] = useState(0);
  return <>
    <RunDiscoveryButton aggregatorId={aggregatorId} tosApproved={tosApproved} onDiscovered={() => setRevision(n => n + 1)} />
    <CandidatesPanel aggregatorId={aggregatorId} revision={revision} />
  </>;
}

export function CandidatesPanel({ aggregatorId, revision = 0 }: { aggregatorId: string; revision?: number }) {
  const [panelState, setPanelState] = useState<PanelState>({ status: 'loading' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [onboarding, setOnboarding] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, OnboardResultRow>>({});

  const load = useCallback(() => {
    let cancelled = false;
    setPanelState({ status: 'loading' });
    fetch(`/api/admin/aggregators/${aggregatorId}/candidates?status=PENDING`)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        return classifyCandidatesLoad(r.ok ? { kind: 'ok', body } : { kind: 'http-error', status: r.status, body });
      })
      .catch(() => classifyCandidatesLoad({ kind: 'network-error' }))
      .then((result) => {
        if (cancelled) return;
        if (result.status === 'ready') {
          const pending = new Set(result.candidates.map(c => c.id));
          setSelected(prev => new Set([...prev].filter(id => pending.has(id))));
        }
        setPanelState(
          result.status === 'ready'
            ? { status: 'ready', candidates: result.candidates }
            : { status: 'error', message: result.message },
        );
      });
    return () => { cancelled = true; };
  }, [aggregatorId]);

  useEffect(() => load(), [load, revision]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onboardSelected() {
    if (selected.size === 0) return;
    setOnboarding(true);
    setOnboardError(null);
    try {
      const res = await fetch(`/api/admin/aggregators/${aggregatorId}/candidates/onboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateIds: Array.from(selected) }),
      });
      const body = await res.json().catch(() => null);
      const outcome = classifyOnboardResponse(res.ok ? { kind: 'ok', body } : { kind: 'http-error', status: res.status, body });
      if (outcome.status === 'error') {
        setOnboardError(outcome.message);
        return;
      }
      const byId: Record<string, OnboardResultRow> = {};
      for (const result of outcome.results) byId[result.candidateId] = result;
      setResults((prev) => ({ ...prev, ...byId }));
      // Only successfully onboarded candidates leave the selectable set —
      // an `error` result keeps its candidate selected for retry (per the
      // plan's Task 4.2 UX: "that candidate stays selectable for retry").
      setSelected((prev) => {
        const next = new Set(prev);
        for (const result of outcome.results) {
          if (result.status !== 'error') next.delete(result.candidateId);
        }
        return next;
      });
    } catch (err) {
      setOnboardError(err instanceof Error ? err.message : 'Failed to onboard selected candidates');
    } finally {
      setOnboarding(false);
    }
  }

  if (panelState.status === 'loading') {
    return (
      <div className="glass-panel p-4 flex items-center gap-2 text-bark-300 text-sm">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading candidates…
      </div>
    );
  }

  if (panelState.status === 'error') {
    return (
      <div className="glass-panel p-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <XCircle className="w-5 h-5 text-red-400 shrink-0" />
          <p className="text-sm text-red-500">{panelState.message}</p>
        </div>
        <button onClick={load} className="btn-secondary text-sm">Try again</button>
      </div>
    );
  }

  const { candidates } = panelState;
  const pendingCount = candidates.filter(c => !results[c.id] || results[c.id].status === 'error').length;

  if (candidates.length === 0) {
    return (
      <div className="glass-panel p-10 text-center text-bark-300 text-sm">
        No pending candidates yet. Run discovery to populate this queue.
      </div>
    );
  }

  return (
    <div className="glass-panel overflow-hidden">
      <div className="px-5 py-4 border-b border-cream-300/60 flex items-center justify-between flex-wrap gap-3">
        <h2 className="font-display font-bold text-bark-700">
          Candidates
          <span className="ml-2 text-sm font-normal text-bark-400">({pendingCount} pending)</span>
        </h2>
        <button
          onClick={onboardSelected}
          disabled={onboarding || selected.size === 0}
          className="btn-primary text-sm gap-2 disabled:opacity-50"
        >
          {onboarding ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Onboard selected ({selected.size})
        </button>
      </div>

      {onboardError && (
        <p role="alert" className="px-5 py-2 text-sm text-red-600 bg-red-50 border-b border-red-100">{onboardError}</p>
      )}

      <div className="divide-y divide-cream-200/60">
        {candidates.map((candidate) => {
          const badge = dedupeBadge(candidate);
          const excerpt = truncateExcerpt(candidate.provenanceExcerpt);
          const sourceHref = snapshotSourceHref(candidate.snapshotSourceRef);
          const safeSourceHref = sourceHref ? safeExternalHref(sourceHref) : undefined;
          const result = results[candidate.id];
          const websiteHref = candidate.websiteUrl ? safeExternalHref(candidate.websiteUrl) : undefined;

          return (
            <div key={candidate.id} className="px-5 py-4 flex items-start gap-3">
              <input
                aria-label={`Select ${candidate.name}`}
                type="checkbox"
                checked={selected.has(candidate.id)}
                onChange={() => toggle(candidate.id)}
                disabled={onboarding || (result != null && result.status !== 'error')}
                className="mt-1 w-4 h-4 accent-pine-600 shrink-0"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-bark-700 text-sm">{candidate.name}</span>
                  <span
                    title={badge.tooltip ?? undefined}
                    className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${dedupeBadgeClassName(badge.tone)}`}
                  >
                    {badge.label}
                  </span>
                  {candidate.locale && (
                    <span className="text-xs text-bark-400">{candidate.locale}</span>
                  )}
                </div>

                {websiteHref && (
                  <a
                    href={websiteHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-xs text-pine-500 hover:text-pine-700"
                  >
                    {displayExternalUrl(candidate.websiteUrl ?? '', 60)}
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}

                {excerpt && (
                  <div className="mt-2 flex items-start gap-2 bg-amber-50/60 border border-amber-200/60 rounded-lg px-3 py-2">
                    <Quote className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-amber-800 italic leading-relaxed">&quot;{excerpt}&quot;</p>
                      {safeSourceHref && (
                        <a
                          href={safeSourceHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-flex items-center gap-1 break-all text-xs text-pine-500 hover:text-pine-700"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          {displayExternalUrl(sourceHref ?? '', 70)}
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {result && (() => {
                  const copy = onboardResultCopy(result);
                  return (
                    <p className={`mt-2 text-xs ${result.status === 'error' ? 'text-red-600' : 'text-pine-600'}`}>
                      {copy.href ? (
                        <a href={copy.href} className="font-semibold underline">{copy.linkLabel}</a>
                      ) : (
                        copy.message
                      )}
                    </p>
                  );
                })()}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
