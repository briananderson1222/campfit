'use client';

import { useAdminSave } from '@/components/admin/use-admin-save';

import { useCrawl } from '../../use-crawl';
import { useState } from 'react';
import {
  Check, X, Pencil, Loader2, ExternalLink,
  ToggleLeft, ToggleRight,
  RefreshCw, Telescope, CheckCircle, XCircle,
} from 'lucide-react';
import { SiteHints, type SiteHint } from '@/components/admin/site-hints';
import { cn } from '@/lib/utils';
import {
  CampFieldInput,
  CampFieldValue,
  normalizeEditableValue,
  parseEditableValue,
} from '@/components/admin/camp-field-controls';
import { FieldTimelineNote } from '@/components/admin/field-timeline';
import type { FieldTimeline } from '@/lib/admin/field-metadata';

interface Provider {
  id: string; name: string; slug: string;
  websiteUrl: string | null; domain: string | null; logoUrl: string | null;
  address: string | null; city: string | null; neighborhood: string | null;
  contactEmail: string | null; contactPhone: string | null;
  notes: string | null; crawlRootUrl: string | null; communitySlug: string;
  applicationUrl?: string | null;
  socialLinks?: Record<string, string> | null;
  fieldTimeline?: Record<string, FieldTimeline>;
  /** campfit#53 — gates the GH Actions sweep's headless-Chromium render for this provider's camp-strategy recrawl; a no-op for on-demand Vercel recrawls (see the toggle's own helper copy). */
  requiresRender?: boolean;
}

// ── Inline editable field ─────────────────────────────────────────────────────

function EditableField({
  providerId, field, label, value, type = 'text', helper, timeline,
}: {
  providerId: string; field: string; label: string;
  value: unknown; type?: 'text' | 'textarea' | 'url'; helper?: string;
  timeline?: FieldTimeline | null;
}) {
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState(value);
  const [draft, setDraft] = useState<unknown>(normalizeEditableValue(field, value));
  const { saving, error, setError, saveJson } = useAdminSave();

  async function save() {
    const next = parseEditableValue(field, draft);
    if (!await saveJson(`/api/admin/providers/${providerId}`, { [field]: next })) return;
    setCurrent(next);
    setEditing(false);
  }

  function cancel() { setDraft(normalizeEditableValue(field, current)); setEditing(false); }

  return (
    <div className="group flex gap-3 py-2.5 border-b border-cream-200/50 dark:border-bark-600/30 last:border-0">
      <dt className="text-xs text-bark-300 uppercase tracking-wide w-36 shrink-0 pt-1">{label}</dt>
      <dd className="flex-1 min-w-0">
        <FieldTimelineNote timeline={timeline} className="mb-1 text-[11px] text-bark-300" />
        {editing && error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        {editing ? (
          <div className="flex items-start gap-1.5">
            <CampFieldInput
              field={field}
              value={draft}
              onChange={setDraft}
              onCommit={save}
              onCancel={cancel}
              className="border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200 focus:border-pine-400"
            />
            <button aria-label={`Save ${label}`} onClick={save} disabled={saving}
              className="p-1.5 rounded-lg text-pine-600 hover:bg-pine-50 disabled:opacity-40 mt-0.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            </button>
            <button aria-label="Cancel edit" disabled={saving} onClick={cancel}
              className="p-1.5 rounded-lg text-bark-300 hover:bg-cream-100 dark:hover:bg-bark-600 mt-0.5">
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div className={cn('min-w-0 flex-1 text-sm break-all', !current ? 'text-bark-200 italic' : 'text-bark-600 dark:text-cream-300')}>
              <CampFieldValue value={current} field={field} />
            </div>
            <button aria-label={`Edit ${label}`} onClick={() => { setDraft(normalizeEditableValue(field, current)); setError(''); setEditing(true); }}
              className="p-1 rounded text-bark-300 hover:text-bark-500 hover:bg-cream-100 dark:hover:bg-bark-600 transition-all shrink-0">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {helper && !editing && <p className="text-xs text-bark-200 mt-0.5">{helper}</p>}
      </dd>
    </div>
  );
}

// ── Requires-render toggle (campfit#53) ───────────────────────────────────────
//
// A plain boolean toggle (not `EditableField`'s inline-text idiom) — mirrors
// `schedule-panel.tsx`'s enabled/disabled ToggleLeft/ToggleRight button.
// PATCHes `requiresRender` directly via the same whitelisted-field route
// every other provider field already uses (`provider-repository.ts`'s
// `updateProvider`), so no new API route is needed.
function RequiresRenderToggle({ providerId, initial }: { providerId: string; initial: boolean }) {
  const [value, setValue] = useState(initial);
  const { saving, error, saveJson } = useAdminSave();

  async function toggle() {
    const next = !value;
    if (await saveJson(`/api/admin/providers/${providerId}`, { requiresRender: next })) setValue(next);
  }

  return (
    <div className="group flex gap-3 py-2.5 border-b border-cream-200/50 dark:border-bark-600/30 last:border-0">
      <dt className="text-xs text-bark-300 uppercase tracking-wide w-36 shrink-0 pt-1">Page loading</dt>
      <dd className="flex-1 min-w-0">
        <button
          aria-pressed={value}
          onClick={toggle}
          disabled={saving}
          aria-label="Always use a browser for this provider"
          title={value ? 'Use automatic detection' : 'Always use a browser'}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-bark-600 dark:text-cream-300 disabled:opacity-50"
        >
          {value ? <ToggleRight className="w-4 h-4 text-pine-500" /> : <ToggleLeft className="w-4 h-4 text-bark-300" />}
          {value ? 'Always use a browser' : 'Automatic'}
        </button>
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        <p className="text-xs text-bark-200 mt-0.5">
          {value
            ? 'Only scheduled crawls and the GitHub workflow can open this provider in a browser.'
            : 'Scheduled crawls try a browser if the page shows a loading screen. Turn this on if details still go missing.'}
        </p>
      </dd>
    </div>
  );
}

// ── Provider crawl controls ───────────────────────────────────────────────────

function ProviderCrawlSection({ providerId, campCount }: { providerId: string; campCount: number }) {
  const { state, start, progress, error: errorMsg, reset, logHref, note } = useCrawl();
  const startCrawl = (discover: boolean) => start(`/api/admin/providers/${providerId}/crawl`, { discover });

  return (
    <div className="glass-panel p-6">
      <h3 className="font-display font-bold text-bark-700 dark:text-cream-200 mb-1">Crawl</h3>
      <p className="text-xs text-bark-300 mb-4">Update existing camps or discover new programs from this provider&apos;s website.</p>

      {state === 'idle' && (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => startCrawl(false)}
            className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-xl border border-cream-300 dark:border-bark-500 text-bark-500 hover:border-pine-300 hover:text-pine-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Update {campCount} camp{campCount !== 1 ? 's' : ''}
          </button>
          <button
            onClick={() => startCrawl(true)}
            className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-xl border border-cream-300 dark:border-bark-500 text-bark-500 hover:border-pine-300 hover:text-pine-600 transition-colors"
          >
            <Telescope className="w-3.5 h-3.5" />
            Discover + Update
          </button>
        </div>
      )}

      {logHref && <a href={logHref} className="text-sm underline">View crawl log</a>}
      {state === 'running' && (
        <div className="flex items-center gap-3 py-1">
          <Loader2 className="w-4 h-4 text-pine-500 animate-spin shrink-0" />
          <div>
            <p className="text-sm font-medium text-bark-600">
              {progress?.processed ?? 0} / {progress?.total ?? '?'} camps
              {(progress?.proposals ?? 0) > 0 ? ` · ${progress!.proposals} changes found` : ''}
              {(progress?.errors ?? 0) > 0 ? ` · ${progress!.errors} errors` : ''}
            </p>
            <p className="text-xs text-bark-300">Running in background…</p>
          </div>
        </div>
      )}

      {state === 'done' && (
        <div className="flex items-center gap-3">
          <CheckCircle className="w-4 h-4 text-pine-500 shrink-0" />
          <p className="text-sm text-bark-600">
            Done · {progress?.processed} camps · {progress?.proposals} proposals · {progress?.errors} errors
          </p>
          <button onClick={reset} className="text-xs text-bark-300 hover:text-bark-500 ml-auto">Reset</button>
        </div>
      )}

      {note && state === 'running' && <p role="status" className="text-sm text-bark-500">{note}</p>}
      {state === 'error' && (
        <div className="flex items-center gap-3">
          <XCircle className="w-4 h-4 text-red-400 shrink-0" />
          <p className="text-sm text-red-400">{errorMsg}</p>
          <button onClick={reset} className="text-xs text-bark-300 hover:text-bark-500 ml-auto">Reset</button>
        </div>
      )}
    </div>
  );
}

// ── Main exports ──────────────────────────────────────────────────────────────

// The provider page shows these under separate headings: the record's fields
// under Details, and everything about reading the provider's site under Crawling.

export function ProviderEditor({ provider }: { provider: Provider }) {
  const timeline = provider.fieldTimeline ?? {};
  return (
    <div className="glass-panel p-6">
      <h3 className="font-display font-bold text-bark-700 dark:text-cream-200 mb-1">Provider info</h3>
      <p className="text-xs text-bark-300 mb-4">Choose the pencil beside a field to edit it.</p>
      <dl>
        <EditableField providerId={provider.id} field="name" label="Name" value={provider.name} timeline={timeline.name} />
        <EditableField providerId={provider.id} field="websiteUrl" label="Website" value={provider.websiteUrl} type="url" timeline={timeline.websiteUrl} />
        <EditableField providerId={provider.id} field="crawlRootUrl" label="Crawl Root URL" value={provider.crawlRootUrl} type="url"
          helper="Entry point for discovery — leave blank to use Website URL" timeline={timeline.crawlRootUrl} />
        <RequiresRenderToggle providerId={provider.id} initial={provider.requiresRender ?? false} />
        <EditableField providerId={provider.id} field="logoUrl" label="Logo URL" value={provider.logoUrl} type="url" timeline={timeline.logoUrl} />
        <EditableField providerId={provider.id} field="address" label="Address" value={provider.address} timeline={timeline.address} />
        <EditableField providerId={provider.id} field="city" label="City" value={provider.city} timeline={timeline.city} />
        <EditableField providerId={provider.id} field="neighborhood" label="Neighborhood" value={provider.neighborhood} timeline={timeline.neighborhood} />
        <EditableField providerId={provider.id} field="contactEmail" label="Contact Email" value={provider.contactEmail} timeline={timeline.contactEmail} />
        <EditableField providerId={provider.id} field="contactPhone" label="Contact Phone" value={provider.contactPhone} timeline={timeline.contactPhone} />
        <EditableField providerId={provider.id} field="applicationUrl" label="Application URL" value={provider.applicationUrl ?? null} type="url" timeline={timeline.applicationUrl} />
        <EditableField providerId={provider.id} field="socialLinks" label="Social Links" value={provider.socialLinks ?? null} timeline={timeline.socialLinks} />
        <EditableField providerId={provider.id} field="notes" label="Internal Notes" value={provider.notes} type="textarea" timeline={timeline.notes} />
      </dl>
    </div>
  );
}

export function ProviderCrawling({
  provider, siteHints, campCount = 0, idle,
}: {
  provider: Pick<Provider, 'id' | 'domain'>; siteHints?: SiteHint[]; campCount?: number;
  /** Said in place of the crawl controls when there is nothing to crawl by hand. */
  idle: string;
}) {
  return (
    <div className="space-y-6">
      {campCount > 0
        ? <ProviderCrawlSection providerId={provider.id} campCount={campCount} />
        : <p className="rounded-lg border border-current/15 p-4 text-sm">{idle}</p>}

      {siteHints && provider.domain && <SiteHints key={provider.domain} domain={provider.domain} initialHints={siteHints} />}
    </div>
  );
}
