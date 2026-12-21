'use client';

import { areaName, staffAreas } from '@/lib/communities';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, GitBranch, Loader2 } from 'lucide-react';
import { isValidHttpUrl, parseDomain, isProviderDomain } from '@/lib/admin/onboarding-validation';

type ExistingProvider = { id: string; name: string; slug: string; communitySlug?: string; canAddBranch?: boolean };

/** The provider a new community branch starts from (admin only). */
export interface BranchSource {
  id: string;
  name: string;
  communitySlug: string;
  domain: string;
}

export function NewProviderForm({ communities, branch }: { communities?: string[]; branch?: BranchSource }) {
  const defaultCommunitySlug = communities?.[0] ?? 'denver';
  const router = useRouter();
  const [form, setForm] = useState({
    name: branch?.name ?? '',
    websiteUrl: '',
    crawlRootUrl: '',
    city: '',
    address: '',
    neighborhood: '',
    contactEmail: '',
    contactPhone: '',
    notes: '',
    communitySlug: branch ? '' : defaultCommunitySlug,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingProvider, setExistingProvider] = useState<ExistingProvider | null>(null);
  const [duplicateDomain, setDuplicateDomain] = useState(false);

  const websiteUrlValid = isValidHttpUrl(form.websiteUrl.trim() || null);
  const crawlRootUrlValid = isValidHttpUrl(form.crawlRootUrl.trim() || null);
  const domainMatches = !branch || parseDomain(form.websiteUrl.trim()) === branch.domain;
  const canSubmit = Boolean(form.name.trim() && form.communitySlug) && websiteUrlValid && domainMatches && crawlRootUrlValid;

  async function submit(branchOf: string | null = branch?.id ?? null) {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    setExistingProvider(null);
    setDuplicateDomain(false);
    try {
      const res = await fetch('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          websiteUrl: form.websiteUrl.trim() || null,
          crawlRootUrl: form.crawlRootUrl.trim() || null,
          city: form.city.trim() || null,
          address: form.address.trim() || null,
          neighborhood: form.neighborhood.trim() || null,
          contactEmail: form.contactEmail.trim() || null,
          contactPhone: form.contactPhone.trim() || null,
          notes: form.notes.trim() || null,
          communitySlug: form.communitySlug.trim() || defaultCommunitySlug,
          ...(branchOf ? { branchOf } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 409) {
          // The route only includes existingProviderId/Name/Slug when the
          // requester has visibility into the matched provider's community
          // (see app/api/admin/providers/route.ts) — otherwise it's a
          // generic "already exists" 409 with no identity fields, and we
          // fall back to a plain message instead of a link.
          if (data?.existingProviderId) {
            setExistingProvider({
              id: data.existingProviderId,
              name: data.existingProviderName,
              slug: data.existingProviderSlug,
              communitySlug: data.existingCommunitySlug,
              canAddBranch: data.canAddBranch === true,
            });
          } else if (branchOf && data?.error) {
            // This community archived its branch. Point at it to restore.
            setError(data.error);
            if (data.archivedProviderId) {
              setExistingProvider({ id: data.archivedProviderId, name: data.archivedProviderName, slug: '' });
            }
          } else {
            setDuplicateDomain(true);
          }
          setSaving(false);
          return;
        }
        throw new Error(data?.error ?? 'Failed to create provider');
      }
      router.push(`/admin/providers/${data.id}?created=1`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create provider');
      setSaving(false);
    }
  }

  return (
    <div className="glass-panel p-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Name" required>
          <input
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
            placeholder="Provider name"
          />
        </Field>
        <Field label="Community">
          <select aria-label="Community" className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            value={form.communitySlug} onChange={e => setForm({ ...form, communitySlug: e.target.value })}>
            {branch && <option value="" disabled>Choose a community</option>}
            {(communities ?? staffAreas()).map(slug => <option key={slug} value={slug}>{areaName(slug)}</option>)}
          </select>
        </Field>
        <Field label="Website URL" required={!!branch}>
          <input
            value={form.websiteUrl}
            onChange={(event) => setForm((current) => ({ ...current, websiteUrl: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
            placeholder={branch ? `https://${branch.domain}/…` : "https://..."}
          />
          {branch && websiteUrlValid && !domainMatches && (
            <p className="mt-1 text-xs text-bark-500">Use a page on {branch.domain}</p>
          )}
          {!websiteUrlValid && (
            <p className="mt-1 text-xs text-red-600">Must be a valid http(s) URL</p>
          )}
        </Field>
        <Field label="Crawl Root URL">
          <input
            value={form.crawlRootUrl}
            onChange={(event) => setForm((current) => ({ ...current, crawlRootUrl: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
            placeholder="Optional listing/root page"
          />
          {!crawlRootUrlValid && (
            <p className="mt-1 text-xs text-red-600">Must be a valid http(s) URL</p>
          )}
        </Field>
        <Field label="City">
          <input
            value={form.city}
            onChange={(event) => setForm((current) => ({ ...current, city: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Neighborhood">
          <input
            value={form.neighborhood}
            onChange={(event) => setForm((current) => ({ ...current, neighborhood: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Address">
          <input
            value={form.address}
            onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Contact Email">
          <input
            value={form.contactEmail}
            onChange={(event) => setForm((current) => ({ ...current, contactEmail: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Contact Phone">
          <input
            value={form.contactPhone}
            onChange={(event) => setForm((current) => ({ ...current, contactPhone: event.target.value }))}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <textarea
            value={form.notes}
            onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
            rows={4}
            className="w-full rounded-lg border border-cream-300 bg-cream-50 px-3 py-2 text-sm resize-none"
          />
        </Field>
      </div>

      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      {existingProvider && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-amber-700">
          <span>
            Provider &quot;{existingProvider.name}&quot; already exists
            {existingProvider.communitySlug && existingProvider.communitySlug !== form.communitySlug
              ? ` in ${areaName(existingProvider.communitySlug)}` : ''} →{' '}
            <Link href={`/admin/providers/${existingProvider.id}`} className="font-semibold underline">
              open it
            </Link>
          </span>
          {existingProvider.canAddBranch && (
            <button
              type="button"
              onClick={() => submit(existingProvider.id)}
              disabled={saving}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-pine-400 px-3 py-1 text-sm font-semibold text-pine-700 hover:bg-pine-50 disabled:opacity-50"
            >
              <GitBranch className="h-4 w-4" aria-hidden /> Add a {areaName(form.communitySlug)} branch
            </button>
          )}
          {isProviderDomain(parseDomain(form.websiteUrl)) && !existingProvider.canAddBranch && existingProvider.communitySlug && existingProvider.communitySlug !== form.communitySlug && (
            <span className="text-bark-400">An administrator can add a branch for this community.</span>
          )}
        </div>
      )}
      {duplicateDomain && (
        <p className="mt-4 text-sm text-amber-700">
          A provider with this domain already exists.
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          onClick={() => submit()}
          disabled={saving || !canSubmit}
          className="inline-flex items-center gap-2 rounded-xl bg-pine-600 px-4 py-2 text-sm font-semibold text-cream-50 transition-colors hover:bg-pine-700 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {branch ? (form.communitySlug ? `Create ${areaName(form.communitySlug)} branch` : 'Create branch') : 'Create provider'}
        </button>
        {branch && (
          <span className="inline-flex items-center gap-1 text-xs text-bark-400">
            <GitBranch className="h-3 w-3" aria-hidden /> Branch of {branch.name} · {areaName(branch.communitySlug)}
          </span>
        )}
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
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">
        {label}{required ? ' *' : ''}
      </span>
      {children}
    </label>
  );
}
