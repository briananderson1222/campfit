'use client';

import { areaName, staffAreas } from '@/lib/communities';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronUp, Loader2, Plus } from 'lucide-react';
import { isValidHttpUrl } from '@/lib/admin/onboarding-validation';
import {
  buildRegisterPayload,
  canSubmitRegisterForm,
  emptyRegisterFormState,
  type RegisterAggregatorFormState,
} from './aggregators-view';

export function RegisterAggregatorForm({ defaultCommunitySlug, communities }: { defaultCommunitySlug: string; communities?: string[] }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [form, setForm] = useState<RegisterAggregatorFormState>(emptyRegisterFormState(defaultCommunitySlug));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const urlValid = isValidHttpUrl(form.url.trim() || null);
  const canSubmit = canSubmitRegisterForm(form, (value) => isValidHttpUrl(value));

  async function submit() {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/aggregators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRegisterPayload(form, defaultCommunitySlug)),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error ?? 'Failed to register aggregator');
      }
      setForm(emptyRegisterFormState(defaultCommunitySlug));
      setExpanded(false);
      if (data?.id) {
        router.push(`/admin/aggregators/${data.id}`);
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register aggregator');
    } finally {
      setSaving(false);
    }
  }

  if (!expanded) {
    return (
      <button
        onClick={() => setExpanded(true)}
        className="btn-primary min-h-11 gap-1.5 text-sm"
      >
        <Plus size={17} aria-hidden />
        Add source
      </button>
    );
  }

  return (
    <div className="glass-panel p-4 sm:p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-display font-bold text-bark-700">Add a discovery source</h2>
        <button aria-label="Close registration" onClick={() => setExpanded(false)} className="grid size-11 shrink-0 place-items-center text-bark-500">
          <ChevronUp className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Name" required>
          <input
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            className="input-field min-h-11 text-base sm:text-sm"
            placeholder="Aggregator site name"
          />
        </Field>
        <Field label="Community">
          <select aria-label="Community" className="input-field min-h-11 text-base sm:text-sm"
            value={form.communitySlug} onChange={e => setForm({ ...form, communitySlug: e.target.value })}>
            {(communities ?? staffAreas()).map(slug => <option key={slug} value={slug}>{areaName(slug)}</option>)}
          </select>
        </Field>
        <Field label="URL" required className="sm:col-span-2">
          <input
            value={form.url}
            onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))}
            className="input-field min-h-11 text-base sm:text-sm"
            placeholder="https://..."
          />
          {!urlValid && <span role="alert" className="mt-1 block text-xs text-red-600">Enter an HTTP or HTTPS address.</span>}
        </Field>
        <Field label="Max pages">
          <input
            type="number"
            min={1}
            value={form.maxPages}
            onChange={(event) => setForm((current) => ({ ...current, maxPages: event.target.value }))}
            className="input-field min-h-11 text-base sm:text-sm"
          />
        </Field>
        <Field label="Max depth">
          <input
            type="number"
            min={1}
            value={form.maxDepth}
            onChange={(event) => setForm((current) => ({ ...current, maxDepth: event.target.value }))}
            className="input-field min-h-11 text-base sm:text-sm"
          />
        </Field>
      </div>

      <p className="mt-4 text-xs text-bark-400">
        Review the site’s terms on the next screen. Discovery stays off until approved.
      </p>

      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}

      <div className="mt-5 flex items-center gap-3">
        <button
          onClick={submit}
          disabled={saving || !canSubmit}
          className="inline-flex items-center gap-2 rounded-xl bg-pine-600 px-4 py-2 text-sm font-semibold text-cream-50 transition-colors hover:bg-pine-700 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          Add source
        </button>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
  required = false,
  className = '',
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={className}>
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">
        {label}{required ? ' *' : ''}
      </span>
      {children}
    </label>
  );
}
