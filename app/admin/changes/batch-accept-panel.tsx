'use client';

import Link from 'next/link';
import { areaName } from '@/lib/communities';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { reviewCaution } from '@/lib/admin/proposal-classification';
import { formatCampDate } from '@/lib/date-format';
import { CampFieldValue } from '@/components/admin/camp-field-controls';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, ExternalLink, Loader2, Quote, XCircle } from 'lucide-react';
import { reportedOverallConfidence } from '@/lib/admin/proposal-extraction-status';
import { cn } from '@/lib/utils';
import type { RankedProposal } from '@/lib/admin/review-repository';
import {
  batchAcceptResultCopy,
  classifyBatchAcceptResponse,
  corroboratedFieldChips,
  type BatchAcceptResultRow,
} from './batch-accept-panel-view';
import { TrustBadge } from '@/components/trust-badge';
import { ShadowAutoAcceptBadge } from '@/components/admin/shadow-auto-accept-badge';

type SubmitState = 'idle' | 'running' | 'done' | 'error';

function selectionKey(proposalId: string, field: string): string {
  return `${proposalId}::${field}`;
}

export function BatchAcceptPanel({ proposals, queueSearch }: { proposals: RankedProposal[]; queueSearch?: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [state, setState] = useState<SubmitState>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, BatchAcceptResultRow>>({});

  function toggle(proposalId: string, field: string) {
    const key = selectionKey(proposalId, field);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function submitBatch() {
    if (selected.size === 0) return;
    setState('running');
    setErrorMsg(null);
    try {
      const selections = Array.from(selected).map((key) => {
        const [proposalId, field] = key.split('::');
        return { proposalId, field };
      });
      const res = await fetch('/api/admin/review/batch-accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selections }),
      });
      const body = await res.json().catch(() => null);
      const outcome = classifyBatchAcceptResponse(res.ok ? { kind: 'ok', body } : { kind: 'http-error', status: res.status, body });
      if (outcome.status === 'error') {
        setState('error');
        setErrorMsg(outcome.message);
        return;
      }

      const byKey: Record<string, BatchAcceptResultRow> = {};
      for (const result of outcome.results) byKey[selectionKey(result.proposalId, result.field)] = result;
      setResults(byKey);
      setSelected(new Set());
      setState('done');
      router.refresh();
    } catch (err) {
      setState('error');
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit batch accept');
    }
  }

  const outcomes = Object.values(results);
  const applied = outcomes.filter(row => row.status === 'applied').length;
  const summary = state === 'done' && (
    <p role="status" className="glass-panel px-5 py-3 text-sm">
      Applied {applied} of {outcomes.length} selected changes.
      {applied < outcomes.length && ' Review the remaining fields individually.'}
    </p>
  );

  if (proposals.length === 0) {
    return (
      <div className="glass-panel p-10 text-center text-bark-300 text-sm">
        {summary}
        No batch-ready proposals. Review individual changes below.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="glass-panel p-3 flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-bark-500">
          Two or more crawls suggested the same value. Check each source before applying selected changes to the listings.
        </p>
        <button
          onClick={submitBatch}
          disabled={state === 'running' || selected.size === 0}
          className="btn-primary text-sm gap-2 disabled:opacity-50 shrink-0"
        >
          {state === 'running' ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Batch accept ({selected.size} selected)
        </button>
      </div>

      {summary}
      {state === 'error' && errorMsg && (
        <div role="alert" className="glass-panel px-5 py-3 flex items-center gap-2 text-sm text-red-500">
          <XCircle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {proposals.map((proposal) => {
        const changeCount = Object.keys(proposal.proposedChanges).length;
        const allChips = corroboratedFieldChips(proposal);
        const chips = allChips.filter(chip => chip.selectable);
        const cautions = allChips.filter(chip => !chip.selectable && reviewCaution(chip.field, proposal.proposedChanges[chip.field]));
        const remaining = changeCount - chips.length;
        const href = `/admin/changes/${proposal.id}${queueSearch ? `?${queueSearch}` : ''}`;
        return (
          <div key={proposal.id} className="glass-panel p-3 sm:p-5 wrap-anywhere">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h3 className="font-semibold text-bark-700">
                <Link prefetch={false} className="underline" href={`/admin/changes/${proposal.id}${queueSearch ? `?${queueSearch}` : ''}`}>{proposal.campName}</Link>
              </h3>
              <span className="text-xs text-bark-300 shrink-0">Area · {areaName(proposal.communitySlug??'')}</span>
              <ShadowAutoAcceptBadge show={proposal.shadowAutoAccept} />
              <span className="ml-auto text-xs font-semibold text-pine-600 shrink-0">
                {(() => {
                  const confidence = reportedOverallConfidence(proposal);
                  return confidence === null ? 'confidence not reported' : `${Math.round(confidence * 100)}%`;
                })()}
              </span>
            </div>
            <p className="text-xs text-bark-400 mb-2">
              {formatCampDate(proposal.createdAt)} · {chips.length} selectable · {remaining} for individual review
            </p>
            <Link className="inline-block text-sm underline font-semibold pb-3" prefetch={false} href={href}>Review all {changeCount} suggestions</Link>
            {cautions.length > 0 && (
              <p className="mb-2 flex flex-wrap gap-x-2 gap-y-1 text-sm font-semibold">
                Check with provider
                {cautions.map(({ field }) => (
                  <Link key={field} className="underline" prefetch={false} href={`${href}#check-${field}`}>
                    {humanizeFieldName(field)}
                  </Link>
                ))}
              </p>
            )}
            {!!proposal.contextFields?.length && <p className="mb-2">Other fields changed after this crawl. Check related edits before applying.</p>}
            <div className="space-y-1.5">
              {chips.map((chip) => {
                const key = selectionKey(proposal.id, chip.field);
                const result = results[key];
                const diff = proposal.proposedChanges[chip.field];
                return (
                  <div key={chip.field} className="rounded-lg border border-cream-300/60 bg-cream-50/50 px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs',
                          chip.selectable ? 'bg-pine-50 text-pine-700 border border-pine-200/60' : 'bg-cream-100 text-bark-400',
                        )}
                      >
                        {chip.selectable && (
                          <input
                            aria-label={`Accept ${chip.field} for ${proposal.campName}`}
                            type="checkbox"
                            checked={selected.has(key)}
                            onChange={() => toggle(proposal.id, chip.field)}
                            disabled={state === 'running' || (result != null && result.status === 'applied')}
                            className="w-5 h-5 accent-pine-600"
                          />
                        )}
                        {humanizeFieldName(chip.field)}
                        {result && (
                          result.status === 'applied'
                            ? <CheckCircle2 className="w-3 h-3 text-pine-600" />
                            : <XCircle className="w-3 h-3 text-red-400" />
                        )}
                      </label>
                      {chip.contradictedApprovalAt !== null && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          Changes a value approved {chip.contradictedApprovalAt ? chip.contradictedApprovalAt.slice(0, 10) : 'recently'} — review individually
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-bark-400">
                        {chip.confidence === null
                          ? 'confidence not reported'
                          : `${Math.round(chip.confidence * 100)}% confidence`}
                      </span>
                      {chip.sourceHost && (
                        chip.sourceHref ? (
                          <a
                            href={chip.sourceHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-pine-600 hover:text-pine-700"
                          >
                            {chip.sourceHost}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-[11px] text-bark-300">{chip.sourceHost}</span>
                        )
                      )}
                    </div>
                    {chip.selectable && (
                      <dl className="mt-2 grid gap-3 break-words text-sm sm:grid-cols-2">
                        <div className="min-w-0"><dt className="text-xs admin-text-muted">Current</dt>
                          <dd><CampFieldValue field={chip.field} value={diff.old} expanded /></dd></div>
                        <div className="min-w-0"><dt className="text-xs admin-text-muted">Proposed</dt>
                          <dd><CampFieldValue field={chip.field} value={diff.new} expanded highlight /></dd></div>
                      </dl>
                    )}
                    <details className="mt-1.5 text-xs text-bark-400">
                      <summary className="cursor-pointer select-none text-[11px] font-semibold text-bark-400 hover:text-pine-600">
                        Source excerpt · {chip.corroboratingCount+1} matching crawls
                        {proposal.fieldCorroboration[chip.field]?.sameSourceUrl && ' · Same page seen again'}
                      </summary>
                      <div className="mt-2 flex items-start gap-1.5 rounded-md bg-white/70 px-2.5 py-2">
                        <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <p className="italic leading-relaxed">
                          {chip.excerpt ? `“${chip.excerpt}”` : 'No source excerpt was provided for this field.'}
                        </p>
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
            {Object.entries(results)
              .filter(([resultKey]) => resultKey.startsWith(`${proposal.id}::`))
              .map(([resultKey, result]) => (
                <div key={resultKey} className={cn('mt-1.5 text-xs flex flex-wrap items-center gap-2', result.status === 'applied' ? 'text-pine-600' : 'text-red-500')}>
                  <span>{result.field}: {batchAcceptResultCopy(result)}</span>
                  {result.receipt && <TrustBadge camp={{ dataConfidence: 'UNVERIFIED', lastVerifiedAt: null } as never} display={result.receipt} />}
                  {result.receipt?.actor && <span>{[result.receipt.actor, result.receipt.at, result.receipt.reason].filter(Boolean).join(' · ')}</span>}
                </div>
              ))}
          </div>
        );
      })}
    </div>
  );
}
