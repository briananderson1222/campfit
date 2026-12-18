'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, ExternalLink, Loader2, Pencil, Quote, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { FieldDiff, ProviderChangeProposal } from '@/lib/admin/types';
import { displayExternalUrl, safeExternalHref } from '@/lib/admin/safe-url';

const FIELD_LABELS: Record<string, string> = {
  name: 'Provider Name',
  websiteUrl: 'Website URL',
  logoUrl: 'Logo URL',
  address: 'Address',
  city: 'City',
  neighborhood: 'Neighborhood',
  contactEmail: 'Contact Email',
  contactPhone: 'Contact Phone',
  notes: 'Notes',
  crawlRootUrl: 'Crawl Root URL',
  applicationUrl: 'Application URL',
  socialLinks: 'Social Links',
};

const INLINE_EDITABLE = new Set([
  'name', 'websiteUrl', 'logoUrl', 'address', 'city', 'neighborhood',
  'contactEmail', 'contactPhone', 'notes', 'crawlRootUrl', 'applicationUrl',
]);

export function ProviderReviewPanel({
  proposal,
  queueContext,
}: {
  proposal: ProviderChangeProposal;
  queueContext: {
    backHref: string;
    nextHref: string | null;
  };
}) {
  const router = useRouter();
  const [proposedChanges, setProposedChanges] = useState<Record<string, FieldDiff>>(proposal.proposedChanges ?? {});
  const fields = Object.entries(proposedChanges) as [string, FieldDiff][];
  const [selected, setSelected] = useState<Set<string>>(new Set(fields.map(([field]) => field)));
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState<'approve' | 'reject' | null>(null);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const editingFields = Object.keys(editing).length > 0;
  if (proposal.status !== 'PENDING') return <p role="status">This proposal is closed. {proposal.status.toLowerCase()}</p>;
  const providerData = (proposal.providerData ?? {}) as Record<string, unknown>;

  function toggleField(field: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  }

  function startEdit(field: string, currentValue: unknown) {
    setEditing((prev) => ({ ...prev, [field]: String(currentValue ?? '') }));
  }

  function commitEdit(field: string) {
    const nextValue = editing[field];
    if (nextValue === undefined) return;
    setSelected(prev => new Set(prev).add(field));
    setProposedChanges((prev) => ({
      ...prev,
      [field]: { ...prev[field], new: nextValue },
    }));
    setEditing((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function submit(action: 'approve' | 'reject', moveToNext = false) {
    if (loading || Object.keys(editing).length) return;
    if (action === 'reject' && !window.confirm('Reject all proposed changes for this provider?')) return;
    setLoading(action);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/admin/provider-proposals/${proposal.id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approvedFields: Array.from(selected),
          reviewerNotes: notes,
          overrides: proposedChanges,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok !== true) throw new Error(data?.error ?? `Failed to ${action} proposal`);

      if (action === 'approve' && moveToNext && queueContext.nextHref) {
        router.push(queueContext.nextHref);
      } else {
        router.push(queueContext.backHref);
      }
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Request failed');
      setLoading(null);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-3 min-w-0 [overflow-wrap:anywhere]">
        <h2 className="font-display text-lg font-bold text-bark-700">Select changes to apply</h2>
        {fields.map(([field, diff]) => {
          // A field's own reported confidence only: the proposal's overall value
          // is not this field's, and an unreported one is not 0.
          const conf = typeof diff.confidence === 'number' ? Math.round(diff.confidence * 100) : null;
          const isEditing = editing[field] !== undefined;
          return (
            <div
              key={field}
              className={cn(
                'admin-bleed rounded-2xl border p-4 transition-colors',
                selected.has(field) ? 'border-pine-300/60 bg-pine-50/30' : 'border-cream-400/40 bg-cream-100/40'
              )}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  aria-label={`Apply ${FIELD_LABELS[field] ?? field}`} disabled={loading !== null || isEditing}
                  checked={selected.has(field)}
                  onChange={() => toggleField(field)}
                  className="w-6 h-6 accent-pine-600 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <span className="font-semibold text-bark-600 text-sm">{FIELD_LABELS[field] ?? field}</span>
                    {conf !== null && <span className={cn(
                      'text-xs px-1.5 py-0.5 rounded-full font-medium',
                      conf >= 80 ? 'bg-pine-100 text-pine-600' :
                      conf >= 50 ? 'bg-amber-100 text-amber-600' :
                      'bg-red-100 text-red-500'
                    )}>
                      {conf}% confidence
                    </span>}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="min-h-8 flex items-center text-xs text-bark-300 mb-1 uppercase tracking-wide">Current</p>
                      <p className="text-bark-500 break-words">{formatValue(diff.old)}</p>
                    </div>
                    <div>
                      <p className="min-h-8 text-xs text-pine-400 mb-1 uppercase tracking-wide flex items-center gap-1">
                        Proposed
                        {INLINE_EDITABLE.has(field) && !isEditing && (
                          <button aria-label={`Edit ${FIELD_LABELS[field] ?? field}`} disabled={loading !== null} onClick={() => startEdit(field, diff.new)} className="inline-flex items-center gap-1 px-2 min-h-8 text-sm font-semibold text-pine-700">
                            <Pencil className="w-3.5 h-3.5" aria-hidden /> Edit
                          </button>
                        )}
                      </p>
                      {isEditing ? (
                        <div className="flex flex-wrap items-start gap-1">
                          <input
                            aria-label={`Proposed ${FIELD_LABELS[field] ?? field}`}
                            autoFocus
                            value={editing[field] ?? ''}
                            onChange={(event) => setEditing((prev) => ({ ...prev, [field]: event.target.value }))}
                            className="min-w-0 w-full min-h-11 rounded-lg border border-cream-300 bg-cream-50 px-2.5 py-1.5 text-base"
                          />
                          <button aria-label="Save edit" onClick={() => commitEdit(field)} className="btn-secondary min-h-11 px-2 text-sm">
                            <Check className="w-4 h-4" aria-hidden /> Save
                          </button>
                          <button
                            aria-label="Cancel edit"
                            onClick={() => setEditing((prev) => {
                              const next = { ...prev };
                              delete next[field];
                              return next;
                            })}
                            className="min-h-11 px-2 text-bark-500 underline"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <p className="text-pine-700 font-medium break-words">{formatValue(diff.new)}</p>
                      )}
                    </div>
                  </div>

                  {(diff.excerpt || diff.sourceUrl) && (
                    <div className="mt-3 flex items-start gap-2 bg-cream-50 border border-cream-300 rounded-lg px-3 py-2">
                      <Quote className="w-3.5 h-3.5 text-bark-500 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        {diff.excerpt && (
                          <p className="text-sm text-bark-600 leading-relaxed">&quot;{diff.excerpt}&quot;</p>
                        )}
                        {diff.sourceUrl && <ExternalSourceLink url={diff.sourceUrl} />}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="space-y-4">
        <div className="glass-panel p-5">
          <h2 className="font-display text-lg font-bold text-bark-700 mb-3">Review decision</h2>
          <label htmlFor="provider-notes" className="text-sm text-bark-500">Reviewer notes (optional)</label>
          <textarea
            id="provider-notes" aria-label="Reviewer notes" disabled={loading !== null}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            className="w-full mt-1 text-base border border-cream-400/60 rounded-xl p-3 focus:outline-none focus:border-pine-400 resize-none bg-cream-50"
          />

          <p className="text-sm mt-2" role="status">
            {editingFields ? 'Save or cancel your edits before continuing.' : `${selected.size} of ${fields.length} selected. Unchecked fields stay unchanged.`}
          </p>
          <div className="space-y-2 mt-4">
            <button
              onClick={() => submit('approve')}
              disabled={editingFields || loading !== null || selected.size === 0}
              className="btn-primary w-full gap-2 disabled:opacity-50"
            >
              {loading === 'approve' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Apply & Resolve
            </button>
            {queueContext.nextHref && <button
              onClick={() => submit('approve', true)}
              disabled={editingFields || loading !== null || selected.size === 0}
              className="btn-secondary w-full gap-2 disabled:opacity-50"
            >
              {loading === 'approve' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
              Apply & Next
            </button>}
            <button
              onClick={() => submit('reject')}
              disabled={editingFields || loading !== null}
              className="btn-secondary w-full gap-2 text-red-500 hover:bg-red-50 disabled:opacity-50"
            >
              {loading === 'reject' ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
              Reject All
            </button>
          </div>
          {errorMessage && (
            <p role="alert" className="mt-3 text-sm text-red-600">{errorMessage}</p>
          )}
        </div>

        <details className="glass-panel px-5 py-2 space-y-2 text-sm text-bark-500 [overflow-wrap:anywhere]">
          <summary className="cursor-pointer py-3 font-semibold">Current provider details</summary>
          {Object.entries(providerData)
            .filter(([field]) => !['id', 'slug', 'createdAt', 'updatedAt'].includes(field))
            .filter(([, value]) => value !== null && value !== '')
            .slice(0, 12)
            .map(([field, value]) => (
              <div key={field} className="border-t border-cream-200/60 pt-2">
                <div className="text-xs text-bark-300 uppercase tracking-wide">{FIELD_LABELS[field] ?? field}</div>
                <div className="break-words">{formatValue(value)}</div>
              </div>
            ))}
        </details>
      </div>
    </div>
  );
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function ExternalSourceLink({ url }: { url: string }) {
  const safeHref = safeExternalHref(url);
  const content = (
    <>
      <ExternalLink className="w-3 h-3 shrink-0" />
      {displayExternalUrl(url, 70)}
    </>
  );

  if (!safeHref) {
    return (
      <span className="mt-1 inline-flex items-center gap-1 break-all text-xs text-bark-400">
        {content}
      </span>
    );
  }

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1 inline-flex items-center gap-1 break-all text-xs text-pine-500 hover:text-pine-700"
    >
      {content}
    </a>
  );
}
