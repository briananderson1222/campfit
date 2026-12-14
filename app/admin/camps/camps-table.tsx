'use client';

import Link from 'next/link';
import { useListHistory } from '@/lib/use-list-history';
import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RecrawlButton } from './recrawl-button';
import { UrlEditor } from './url-editor';
import { STATUS_CONFIG, type RegistrationStatus } from '@/lib/types';
import type { AdminCampRow as CampRow } from '@/lib/admin/camp-repository';

// Match the document identity used by SHARED_PAGE_SQL in the crawler.
function pageKey(camp: CampRow) {
  return (camp.websiteUrl ?? '').split('#', 1)[0];
}

function CampAction({ camp }: { camp: CampRow }) {
  if (!camp.hasWebsite) return <UrlEditor campId={camp.id} initialUrl={camp.websiteUrl} />;
  if (camp.pendingProposals) return (
    <Link prefetch={false} className="text-sm font-medium text-pine-700 underline"
      aria-label={`Review changes for ${camp.name}`} href={`/admin/review?campId=${camp.id}`}>Review</Link>
  );
  return <RecrawlButton campId={camp.id} campName={camp.name} />;
}

export function CampsTable({
  camps,
  focus,
  archived,
}: {
  camps: CampRow[];
  focus?: string;
  archived: 'active' | 'archived';
}) {
  const [search, setSearch] = useState('');
  const [communityFilter, setCommunityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [qualityFilter, setQualityFilter] = useState<'ALL' | 'PENDING' | 'MISSING' | 'NEVER_VERIFIED' | 'WEBSITE' | 'NAME' | 'SHARED' | 'DATES'>(
    focus === 'shared' ? 'SHARED' : focus === 'website' ? 'WEBSITE' : focus === 'name' ? 'NAME' : 'ALL',
  );

  useListHistory(`admin:camps:${archived}:${focus ?? ''}`, { query: search, communityFilter, statusFilter, qualityFilter }, saved => {
    setSearch(saved.query);
    setCommunityFilter(saved.communityFilter);
    setStatusFilter(saved.statusFilter);
    setQualityFilter(saved.qualityFilter);
  });
  const communityOptions = useMemo(
    () => ['ALL', ...Array.from(new Set(camps.map((camp) => camp.communitySlug).filter(Boolean)))],
    [camps],
  );

  // Count only the rows the current moderator can see, before applying search.
  const pageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const camp of camps) {
      const key = pageKey(camp);
      if (camp.hasWebsite && key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [camps]);

  const filteredCamps = useMemo(() => {
    const query = search.trim().toLowerCase();
    const result = camps.filter((camp) => {
      const matchesSearch = !query
        || camp.name.toLowerCase().includes(query)
        || camp.websiteUrl?.toLowerCase().includes(query)
        || camp.slug.toLowerCase().includes(query)
        || camp.communitySlug.toLowerCase().includes(query);
      const matchesCommunity = communityFilter === 'ALL' || camp.communitySlug === communityFilter;
      const matchesStatus = statusFilter === 'ALL' || camp.registrationStatus === statusFilter;
      const matchesQuality = qualityFilter === 'ALL'
        || (qualityFilter === 'SHARED' && (pageCounts.get(pageKey(camp)) ?? 0) > 1)
        || (qualityFilter === 'DATES' && !camp.upcomingCount)
        || (qualityFilter === 'NAME' && !camp.hasName)
        || (qualityFilter === 'WEBSITE' && !camp.hasWebsite)
        || (qualityFilter === 'PENDING' && camp.pendingProposals > 0)
        || (qualityFilter === 'MISSING' && camp.missingFieldCount > 0)
        || (qualityFilter === 'NEVER_VERIFIED' && !camp.lastVerifiedAt);
      return matchesSearch && matchesCommunity && matchesStatus && matchesQuality;
    });
    if (qualityFilter === 'SHARED') {
      result.sort((a, b) => {
        const left = pageKey(a);
        const right = pageKey(b);
        return (pageCounts.get(right) ?? 0) - (pageCounts.get(left) ?? 0) ||
          left.localeCompare(right) || a.name.localeCompare(b.name);
      });
    }
    return result;
  }, [camps, communityFilter, pageCounts, qualityFilter, search, statusFilter]);

  return (
    <div className="space-y-4">
      <div className="glass-panel p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex-1">
            <label htmlFor="camps-search" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Search</label>
            <input id="camps-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, URL, slug or community"
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="w-full lg:w-44">
            <label htmlFor="camps-community" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Community</label>
            <select id="camps-community"
              value={communityFilter}
              onChange={(event) => setCommunityFilter(event.target.value)}
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            >
              {communityOptions.map((community) => (
                <option key={community} value={community}>
                  {community === 'ALL' ? 'All communities' : community}
                </option>
              ))}
            </select>
          </div>
          <div className="w-full lg:w-44">
            <label htmlFor="camps-status" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Status</label>
            <select id="camps-status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            >
              <option value="ALL">All statuses</option>
              {Object.entries(STATUS_CONFIG).map(([key, status]) =>
                <option key={key} value={key}>{key === 'UNKNOWN' ? 'Unknown' : status.label}</option>
              )}
            </select>
          </div>
          <div className="w-full lg:w-64">
            <label htmlFor="camps-focus" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Focus</label>
            <select id="camps-focus"
              value={qualityFilter}
              onChange={(event) => setQualityFilter(event.target.value as typeof qualityFilter)}
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            >
              <option value="ALL">All camps</option>
              <option value="PENDING">Pending proposals</option>
              <option value="NAME">Needs name (hidden)</option>
              <option value="WEBSITE">Needs website fix</option>
              <option value="SHARED">Shared program pages</option>
              <option value="DATES">No current or upcoming dates</option>
              <option value="MISSING">Missing fields</option>
              <option value="NEVER_VERIFIED">Never verified</option>
            </select>
          </div>
        </div>
        {qualityFilter === 'SHARED' && <p className="text-sm text-bark-600">
          These camps share a website address. Check each program and location before using dates or prices from that page.
        </p>}
        <p role="status" className="text-xs text-bark-400">
          Showing {filteredCamps.length} of {camps.length} {archived} camps
        </p>
      </div>

      <div className="xl:hidden space-y-2">
        {filteredCamps.length === 0 ? (
          <p className="py-8 text-center text-sm text-bark-300">No camps match the current filters</p>
        ) : filteredCamps.map((camp) => (
          <div key={camp.id} className={cn('glass-panel p-4', !camp.hasWebsite && 'border-red-200/60 bg-red-50/20')}>
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link
                  href={`/admin/camps/${camp.id}`}
                  className="break-words text-sm font-medium leading-snug text-bark-700 transition-colors hover:text-pine-600"
                >
                  {camp.name.trim() || camp.slug}{camp.directoryStatus === 'DRAFT' && <span className="text-amber-800"> · Draft</span>}{!camp.hasName && <span className="text-amber-800"> · Hidden until named</span>}
                </Link>
                <p className="mt-0.5 text-xs text-bark-400">{camp.communitySlug}</p>
                {qualityFilter === 'SHARED' && <p className="break-all text-xs text-bark-500">
                  {pageCounts.get(pageKey(camp))} camps · {camp.websiteUrl}
                </p>}
              </div>
              {camp.hasWebsite && camp.websiteUrl && (
                <a
                  aria-label={`Open website for ${camp.name}`} href={camp.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-bark-300 transition-colors hover:text-pine-500"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <StatusBadge value={camp.registrationStatus} />
              <ConfidenceBadge value={camp.dataConfidence} />
              {camp.pendingProposals > 0 && (
                <Link
                  href={`/admin/review?campId=${camp.id}`}
                  className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700 transition-colors hover:bg-amber-200"
                >
                  {camp.pendingProposals} pending
                </Link>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-xs text-bark-400">
                <span>
                  {camp.lastVerifiedAt
                    ? new Date(camp.lastVerifiedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })
                    : <span className="font-medium text-red-400">Never verified</span>}
                </span>
                <span>{camp.upcomingCount > 0 ? `${camp.upcomingCount} current or upcoming` : <span className="text-red-400">No upcoming dates</span>}</span>
                {camp.missingFieldCount > 0 && (
                  <span className={cn('font-medium', camp.missingFieldCount <= 2 ? 'text-amber-600' : 'text-red-500')}>
                    {camp.missingFieldCount} missing
                  </span>
                )}
              </div>
              {archived === 'active' && <CampAction camp={camp} />}
            </div>
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto glass-panel xl:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-cream-300/60 text-xs uppercase tracking-wide text-bark-300">
              <th className="px-4 py-3 text-left font-semibold">Camp</th>
              <th className="px-4 py-3 text-left font-semibold">Status</th>
              <th className="px-4 py-3 text-left font-semibold">Confidence</th>
              <th className="px-4 py-3 text-left font-semibold">Last Verified</th>
              <th className="px-4 py-3 text-center font-semibold">Current or upcoming sessions</th>
              <th className="px-4 py-3 text-center font-semibold">Missing</th>
              <th className="px-4 py-3 text-center font-semibold">Pending</th>
              <th className="px-4 py-3 text-left font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredCamps.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-bark-300">No camps match the current filters</td>
              </tr>
            ) : (
              filteredCamps.map((camp, index) => (
                <tr
                  key={camp.id}
                  className={cn(
                    'border-b border-cream-200/50 transition-colors hover:bg-cream-100/60',
                    !camp.hasWebsite ? 'bg-red-50/30' : index % 2 === 0 ? 'bg-white/20' : 'bg-cream-50/30',
                  )}
                >
                  <td className="px-4 py-3">
                    <Link href={`/admin/camps/${camp.id}`} className="font-medium text-bark-700 transition-colors hover:text-pine-600">
                      {camp.name.trim() || camp.slug}{camp.directoryStatus === 'DRAFT' && <span className="text-amber-800"> · Draft</span>}{!camp.hasName && <span className="text-amber-800"> · Hidden until named</span>}
                    </Link>
                    <p className="mt-0.5 text-xs text-bark-400">{camp.communitySlug}</p>
                    {qualityFilter === 'SHARED' && <p className="break-all text-xs text-bark-500">
                      {pageCounts.get(pageKey(camp))} camps · {camp.websiteUrl}
                    </p>}
                  </td>
                  <td className="px-4 py-3"><StatusBadge value={camp.registrationStatus} /></td>
                  <td className="px-4 py-3"><ConfidenceBadge value={camp.dataConfidence} /></td>
                  <td className="px-4 py-3 text-xs text-bark-400">
                    {camp.lastVerifiedAt
                      ? new Date(camp.lastVerifiedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                      : <span className="font-medium text-red-400">Never</span>}
                  </td>
                  <td className="px-4 py-3 text-center text-xs text-bark-400">
                    {camp.upcomingCount > 0 ? camp.upcomingCount : <span className="text-red-400">0</span>}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span
                      className={cn(
                        'inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold',
                        camp.missingFieldCount === 0 ? 'bg-pine-100 text-pine-600'
                          : camp.missingFieldCount <= 2 ? 'bg-amber-100 text-amber-700'
                          : 'bg-red-100 text-red-600',
                      )}
                    >
                      {camp.missingFieldCount}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    {camp.pendingProposals > 0 ? (
                      <Link
                        href={`/admin/review?campId=${camp.id}`}
                        className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700 transition-colors hover:bg-amber-200"
                      >
                        {camp.pendingProposals}
                      </Link>
                    ) : (
                      <span className="text-xs text-bark-200">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {archived === 'active' && <CampAction camp={camp} />}
                      {camp.hasWebsite && camp.websiteUrl && (
                        <a
                          aria-label={`Open website for ${camp.name}`} href={camp.websiteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-bark-300 transition-colors hover:text-pine-500"
                          title={camp.websiteUrl}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatusBadge({ value }: { value: string }) {
  const status = STATUS_CONFIG[value as RegistrationStatus];
  return (
    <span className={cn('inline-block rounded-full px-2 py-0.5 text-xs font-semibold', status?.color)}>
      {value === 'UNKNOWN' ? 'Unknown' : status?.label ?? value}
    </span>
  );
}

function ConfidenceBadge({ value }: { value: string }) {
  const badge = {
    VERIFIED: ['Verified', 'bg-pine-100 text-pine-700'],
    STALE: ['Stale', 'bg-amber-100 text-amber-800'],
    PLACEHOLDER: ['Unverified', 'bg-cream-200 text-bark-600'],
  }[value];
  return (
    <span className={cn('inline-block rounded-full px-2 py-0.5 text-xs font-semibold', badge?.[1])}>
      {badge?.[0] ?? value}
    </span>
  );
}
