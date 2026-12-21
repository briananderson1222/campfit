'use client';

import Link from 'next/link';
import { RecordFilters } from '@/components/admin/record-filters';
import { isProviderDomain } from '@/lib/admin/onboarding-validation';
import { areaName } from '@/lib/communities';
import { useListHistory } from '@/lib/use-list-history';
import { useMemo, useState } from 'react';
import { ExternalLink, Eye, GitBranch } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ProviderWithStats } from '@/lib/types';

function relativeDate(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const diff = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(diff / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}yr ago`;
}

export function ProvidersTable({
  providers,
  archived,
  canPreview = false,
}: {
  providers: ProviderWithStats[];
  archived: 'active' | 'archived';
  /** Site admins only: the read-only provider preview. The preview page checks this again. */
  canPreview?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [communityFilter, setCommunityFilter] = useState('ALL');
  const [pendingFilter, setPendingFilter] = useState<'ALL' | 'PENDING' | 'NO_PENDING'>('ALL');
  const [crawlFilter, setCrawlFilter] = useState<'ALL' | 'NEVER' | 'STALE'>('ALL');

  useListHistory(`admin:providers:${archived}`, { query: search, communityFilter, pendingFilter, crawlFilter }, saved => {
    setSearch(saved.query);
    setCommunityFilter(saved.communityFilter);
    setPendingFilter(saved.pendingFilter);
    setCrawlFilter(saved.crawlFilter);
  });
  const communityOptions = useMemo(
    () => ['ALL', ...Array.from(new Set(providers.map((provider) => provider.communitySlug).filter(Boolean)))],
    [providers],
  );

  // Multi-city providers: the other community branches on the same domain.
  // Built only from the rows this viewer was given, so a branch in an area
  // they do not cover is never counted or named.
  const branchesByDomain = useMemo(() => {
    const map = new Map<string, ProviderWithStats[]>();
    for (const provider of providers) {
      if (!isProviderDomain(provider.domain)) continue;
      map.set(provider.domain, [...(map.get(provider.domain) ?? []), provider]);
    }
    return map;
  }, [providers]);

  const filteredProviders = useMemo(() => {
    const query = search.trim().toLowerCase();
    return providers.filter((provider) => {
      const matchesSearch = !query
        || provider.name.toLowerCase().includes(query)
        || (provider.domain ?? '').toLowerCase().includes(query)
        || (provider.city ?? '').toLowerCase().includes(query)
        || provider.communitySlug.toLowerCase().includes(query)
        || areaName(provider.communitySlug).toLowerCase().includes(query);
      const matchesCommunity = communityFilter === 'ALL' || provider.communitySlug === communityFilter;
      const matchesPending = pendingFilter === 'ALL'
        || (pendingFilter === 'PENDING' && (provider.pendingProposals ?? 0) > 0)
        || (pendingFilter === 'NO_PENDING' && (provider.pendingProposals ?? 0) === 0);
      const lastCrawledDays = provider.lastCrawledAt
        ? Math.floor((Date.now() - new Date(provider.lastCrawledAt).getTime()) / 86_400_000)
        : null;
      const matchesCrawl = crawlFilter === 'ALL'
        || (crawlFilter === 'NEVER' && !provider.lastCrawledAt)
        || (crawlFilter === 'STALE' && (lastCrawledDays == null || lastCrawledDays >= 30));
      return matchesSearch && matchesCommunity && matchesPending && matchesCrawl;
    });
  }, [communityFilter, crawlFilter, pendingFilter, providers, search]);

  const activeFilters = [communityFilter, pendingFilter, crawlFilter].filter(value => value !== 'ALL').length;
  const totalPending = filteredProviders.reduce((sum, provider) => sum + (provider.pendingProposals ?? 0), 0);

  return (
    <div className="space-y-1.5 lg:space-y-4">
      <RecordFilters
        kind="Provider"
        active={activeFilters}
        reset={() => { setCommunityFilter('ALL'); setPendingFilter('ALL'); setCrawlFilter('ALL'); }}
        summary={search || activeFilters
          ? <>Showing {filteredProviders.length} of {providers.length} {archived} providers</>
          : totalPending ? <>{totalPending} pending camp {totalPending === 1 ? 'review' : 'reviews'}</> : null}
        search={search}
        onSearch={setSearch}
        placeholder="Name or city"
      >
        <div className="min-w-0">
          <label htmlFor="providers-communityFilter" className="mb-1 block text-sm font-semibold text-bark-500">Community</label>
          <select
            id="providers-communityFilter"
            value={communityFilter}
            onChange={(event) => setCommunityFilter(event.target.value)}
            className="input-field min-h-11 min-w-0 px-3 py-2 text-base sm:text-sm"
          >
            {communityOptions.map((community) => (
              <option key={community} value={community}>
                {community === 'ALL' ? 'All communities' : areaName(community)}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="providers-pendingFilter" className="mb-1 block text-sm font-semibold text-bark-500">Pending</label>
          <select
            id="providers-pendingFilter"
            value={pendingFilter}
            onChange={(event) => setPendingFilter(event.target.value as typeof pendingFilter)}
            className="input-field min-h-11 min-w-0 px-3 py-2 text-base sm:text-sm"
          >
            <option value="ALL">All providers</option>
            <option value="PENDING">With pending proposals</option>
            <option value="NO_PENDING">No pending proposals</option>
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="providers-crawlFilter" className="mb-1 block text-sm font-semibold text-bark-500">Crawl Status</label>
          <select
            id="providers-crawlFilter"
            value={crawlFilter}
            onChange={(event) => setCrawlFilter(event.target.value as typeof crawlFilter)}
            className="input-field min-h-11 min-w-0 px-3 py-2 text-base sm:text-sm"
          >
            <option value="ALL">All crawl states</option>
            <option value="NEVER">Never crawled</option>
            <option value="STALE">30+ days stale</option>
          </select>
        </div>
      </RecordFilters>

      {filteredProviders.length === 0 ? (
        <div className="glass-panel p-16 text-center">
          <p className="text-lg text-bark-300">{providers.length ? 'No providers match the current filters' : 'No ' + archived + ' providers'}</p>
        </div>
      ) : (
        <div className="glass-panel overflow-x-auto">
          <table className="w-full text-sm max-sm:[&_td]:px-2 max-sm:[&_th]:px-2">
            <thead>
              <tr className="border-b border-cream-300/60 text-xs uppercase tracking-wide text-bark-300">
                <th className="px-4 py-3 text-left font-semibold">Name</th>
                <th className="hidden px-4 py-3 text-left font-semibold md:table-cell">Domain</th>
                <th className="px-4 py-3 text-center font-semibold">Camps</th>
                <th className="px-4 py-3 text-center font-semibold">Pending</th>
                <th className="hidden px-4 py-3 text-left font-semibold sm:table-cell">Last Crawled</th>
                <th className="hidden px-4 py-3 text-right font-semibold lg:table-cell">Avg Confidence</th>
              </tr>
            </thead>
            <tbody>
              {filteredProviders.map((provider, index) => (
                <tr
                  key={provider.id}
                  className={cn(
                    'border-b border-cream-200/50 transition-colors hover:bg-cream-100/60',
                    index % 2 === 0 ? 'bg-white/20' : 'bg-cream-50/30',
                  )}
                >
                  <td className="px-4 py-3 [overflow-wrap:anywhere]">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/admin/providers/${provider.id}`} className="min-w-0 font-medium text-bark-700 transition-colors hover:text-pine-600">
                        {provider.name}
                      </Link>
                      {canPreview && (
                        <Link
                          href={`/provider/preview/${encodeURIComponent(provider.id)}`}
                          prefetch={false}
                          aria-label={`View ${provider.name} (${areaName(provider.communitySlug)}) as provider`}
                          title="View as provider (read only)"
                          className="-my-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-bark-400 transition-colors hover:bg-pine-50 hover:text-pine-700"
                        >
                          <Eye className="h-4 w-4" aria-hidden />
                        </Link>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-bark-300">
                      {Array.from(new Set([provider.city, areaName(provider.communitySlug)].filter(Boolean))).join(' · ')}
                    </p>
                    {(() => {
                      const others = (provider.domain ? branchesByDomain.get(provider.domain) ?? [] : [])
                        .filter(other => other.id !== provider.id && other.communitySlug !== provider.communitySlug);
                      if (!others.length) return null;
                      return (
                        <p className="mt-1 flex flex-wrap gap-1">
                          {others.map(other => (
                            <Link
                              key={other.id}
                              href={`/admin/providers/${other.id}`}
                              title={`Branch in ${areaName(other.communitySlug)}`}
                              className="inline-flex items-center gap-1 rounded-full border border-pine-300 px-1.5 py-0.5 text-[11px] font-semibold text-pine-700 hover:bg-pine-50"
                            >
                              <GitBranch className="h-3 w-3" aria-hidden /> {areaName(other.communitySlug)}
                            </Link>
                          ))}
                        </p>
                      );
                    })()}
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    {provider.domain ? (
                      <a
                        href={provider.websiteUrl ?? `https://${provider.domain}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-bark-400 transition-colors hover:text-pine-500"
                      >
                        {provider.domain}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-xs text-bark-200">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="inline-flex min-w-[2rem] items-center justify-center rounded-full bg-pine-100 px-2 py-0.5 text-xs font-semibold text-pine-700">
                      {provider.campCount ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    {(provider.pendingProposals ?? 0) > 0 ? (
                      <Link
                        href={`/admin/changes?providerId=${encodeURIComponent(provider.id)}`}
                        aria-label={`Review ${provider.pendingProposals} pending camp proposal${provider.pendingProposals === 1 ? '' : 's'} for ${provider.name}`}
                        className="inline-flex min-w-[2rem] items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700 transition-colors hover:bg-amber-200"
                      >
                        {provider.pendingProposals}
                      </Link>
                    ) : (
                      <span className="text-xs text-bark-200">—</span>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 text-xs text-bark-400 sm:table-cell">{relativeDate(provider.lastCrawledAt)}</td>
                  <td className="hidden px-4 py-3 text-right lg:table-cell">
                    {provider.avgConfidence != null ? (
                      <span
                        className={cn(
                          'text-xs font-semibold',
                          provider.avgConfidence >= 0.8 ? 'text-pine-600'
                            : provider.avgConfidence >= 0.5 ? 'text-amber-600'
                            : 'text-red-500',
                        )}
                      >
                        {Math.round(provider.avgConfidence * 100)}%
                        <span className="ml-1 font-normal text-bark-300">of {provider.avgConfidenceCount}</span>
                      </span>
                    ) : (
                      <span className="text-xs text-bark-300">Not reported</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
