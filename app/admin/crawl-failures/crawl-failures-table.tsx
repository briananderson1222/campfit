'use client';

import type { UncrawlableCampRow } from '@/lib/admin/crawl-failure-repository';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { providerHeading } from '@/lib/ingestion/program-headings';
import { classifyError, crawlResultLabels } from '@/lib/admin/crawl-error-kind';
import Link from 'next/link';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { useHydrated } from '@/lib/use-hydrated';
import { useListHistory } from '@/lib/use-list-history';
import { useMemo, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Save, Lightbulb } from 'lucide-react';

function recommendation(kind: string, pending: boolean) {
  switch (kind) {
    case 'REVIEW_PRESERVED':
      return pending
        ? 'The last crawl kept the pending proposal.'
        : 'The earlier review is closed. Check the current listing before starting another crawl.';
    case 'EXTRACTION_FAILED':
      return pending
        ? 'The page loaded, but the crawler could not read the program details. Check the source before replacing the proposal.'
        : 'The page loaded. Check the program link and try a focused retry. If it fails again, enter confirmed details in the camp editor.';
    case 'MISSING_PAGE':
      return 'Check the provider’s site for a new program page before changing the link.';
    case 'BLOCKED':
      return 'The site refused the request. Check the program page manually and enter confirmed details in the camp editor.';
    case 'ROBOTS_BLOCKED':
      return "This site does not allow automated visits. Check the page manually and update the camp editor.";
    case 'JS_OR_THIN_PAGE':
      return 'Check whether the schedule appears after the page loads or on a separate booking page.';
    case 'SERVER_ERROR':
      return 'Source site unstable. Retry later or verify manually.';
    case 'HTTP_ERROR':
      return 'Unusual HTTP status from the source page. Inspect the URL manually.';
    case 'TOO_MANY_REDIRECTS':
      return 'Site has a redirect chain/loop that is too long. Verify the URL manually.';
    case 'TIMEOUT':
      return 'Source site was slow or unresponsive. Retry later.';
    case 'INVALID_URL':
      return "Website URL isn't a valid absolute http(s) URL. Fix it below.";
    case 'BROWSER_REQUIRED':
      return 'This provider needs a browser. Ask an admin to run a targeted refresh in the Weekly Camp Scraper workflow after the 24-hour cooldown.';
    case 'CONFIG_ERROR':
      return 'Check the extraction provider settings before retrying.';
    case 'NO_SNAPSHOT':
      return 'No page snapshot was captured for this fetch. Retry the crawl. If it fails again, check snapshot storage.';
    case 'NO_ITEMS':
      return 'The crawler found no programs. Check the crawl log for program links or schedules. Look for this camp’s location and season before retrying.';
    case 'PROGRAM_MISMATCH':
      return 'Find the registration page for this program before retrying. Check the season, program and location on the booking form.';
    case 'AMBIGUOUS_MATCH':
      return "The crawler couldn’t match every detail to this program. No changes were proposed. Check the program link and compare all age ranges, dates and prices before retrying.";
    case 'PARSE_FAILURE':
      return 'The crawler could not read the response. Check the crawl log before retrying.';
    case 'FETCH_FAILURE':
      return 'Network error reaching the source page. Retry later or verify the URL manually.';
    default:
      return 'Check the program page and crawl log before editing the listing.';
  }
}

export function CrawlFailuresTable({ rows, canManageHints, year, initialView }: {
  initialView?: string;
  rows: (UncrawlableCampRow & {sourceGroup?: string})[];
  canManageHints: boolean;
  year: number;
}) {
  const ready = useHydrated();
  const [listing, setListing] = useState('ALL');
  const [review, setReview] = useState('ALL');
  const [search, setSearch] = useState('');
  const [community, setCommunity] = useState('ALL');
  const [reason, setReason] = useState(initialView === 'preserved' ? 'REVIEW_PRESERVED' : initialView === 'failed' ? 'FAILED' : 'ALL');
  const [sourceGroup, setSourceGroup] = useState('');
  const [website, setWebsite] = useState('');
  const [visible, setVisible] = useState(20);
  useListHistory(`admin:failures:${initialView ?? ''}`, { query: search, listing, review, community, reason, website, sourceGroup, visible }, saved => {
    setSearch(saved.query);
    setListing(saved.listing);
    setReview(saved.review);
    setCommunity(saved.community);
    setReason(saved.reason);
    setSourceGroup(saved.sourceGroup ?? '');
    setWebsite(saved.website);
    setVisible(saved.visible);
  });
  const websites = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const host = domainOf(row.latestUrl ?? row.websiteUrl ?? '');
      if (host) counts.set(host, (counts.get(host) ?? 0) + 1);
    }
    return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  }, [rows]);
  const [draftUrls, setDraftUrls] = useState<Record<string, string>>({});
  const [draftHints, setDraftHints] = useState<Record<string, string>>({});
  const [savingUrlFor, setSavingUrlFor] = useState<string | null>(null);
  const [savingHintFor, setSavingHintFor] = useState<string | null>(null);
  const [savedUrls, setSavedUrls] = useState<Record<string, string>>({});
  const [retryRuns, setRetryRuns] = useState<Record<string, string>>({});
  const [retryingFor, setRetryingFor] = useState<string | null>(null);
  const [rowMessages, setRowMessages] = useState<Record<string, string>>({});

  const communities = useMemo(
    () => ['ALL', ...Array.from(new Set(rows.map((row) => row.communitySlug)))],
    [rows],
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (sourceGroup && row.sourceGroup !== sourceGroup) return false;
      const kind = classifyError(row.latestError);
      if (listing === 'MISSING' && (!row.isPublic || row.hasSeasonDates)) return false;
      if (listing === 'PUBLIC' && !row.isPublic) return false;
      if (listing === 'HIDDEN' && row.isPublic) return false;
      if (review !== 'ALL' && row.pendingReview !== (review === 'PENDING')) return false;
      const matchesSearch = !query
        || row.campName.toLowerCase().includes(query)
        || row.campSlug.toLowerCase().includes(query)
        || crawlResultLabels[kind].toLowerCase().includes(query)
        || row.latestError.toLowerCase().includes(query)
        || row.latestUrl?.toLowerCase().includes(query)
        || (savedUrls[row.campId] ?? row.websiteUrl)?.toLowerCase().includes(query);
      const matchesWebsite = !website || domainOf(row.latestUrl ?? row.websiteUrl ?? '') === website;
      const matchesCommunity = community === 'ALL' || row.communitySlug === community;
      const matchesReason = reason === 'ALL' || kind === reason || (reason === 'FAILED' && kind !== 'REVIEW_PRESERVED');
      return matchesSearch && matchesWebsite && matchesCommunity && matchesReason;
    });
  }, [community, sourceGroup, listing, reason, review, rows, savedUrls, search, website]);

  const groups = new Map<string, number>();
  for (const row of filtered) {
    if (row.sourceGroup) groups.set(row.sourceGroup, (groups.get(row.sourceGroup) ?? 0) + 1);
  }
  const preservedCount = filtered.filter(row => classifyError(row.latestError) === 'REVIEW_PRESERVED').length;
  const hasFilters = Boolean(search || website || sourceGroup || [listing, review, community, reason].some(v => v !== 'ALL'));
  return (
    <div className="space-y-4">
      <fieldset disabled={!ready} aria-label="Filter crawl results" className="glass-panel min-w-0 p-4 space-y-3 [&_select]:min-h-11 [&_input]:min-h-11 max-sm:[&_select]:text-base max-sm:[&_input]:text-base">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <div className="min-w-0">
            <label htmlFor="failure-listing" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Listing</label>
            <select id="failure-listing" value={listing} onChange={e => { setListing(e.target.value); setVisible(20); }}
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="ALL">All listings</option>
              <option value="MISSING">Public without {year} dates</option>
              <option value="PUBLIC">All public camps</option>
              <option value="HIDDEN">Drafts and hidden camps</option>
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="failure-review" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Review status</label>
            <select id="failure-review" value={review} onChange={e => { setReview(e.target.value); setVisible(20); }}
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="ALL">All reviews</option>
              <option value="PENDING">Pending changes</option>
              <option value="CLEAR">No pending changes</option>
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="crawl-failures-search" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Search</label>
            <input id="crawl-failures-search"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setVisible(20); }}
              placeholder="Name, URL, slug or error"
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="failed-website" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Website at crawl</label>
            <select id="failed-website" value={website} onChange={e => { setWebsite(e.target.value); setVisible(20); }}
              className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="">All websites</option>
              {websites.map(([host, count]) => <option key={host} value={host}>{host} ({count})</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="crawl-failures-community" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Community</label>
            <select id="crawl-failures-community" value={community} onChange={(event) => { setCommunity(event.target.value); setVisible(20); }} className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              {communities.map((value) => (
                <option key={value} value={value}>{value === 'ALL' ? 'All communities' : value}</option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="crawl-failures-failure-type" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Crawl result</label>
            <select id="crawl-failures-failure-type" value={reason} onChange={(event) => { setReason(event.target.value); setVisible(20); }} className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="ALL">All results</option>
              <option value="FAILED">All failures</option>
              {Object.entries(crawlResultLabels).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </div>
        </div>
        {sourceGroup && <button type="button" className="btn-secondary" onClick={() => {
          setSourceGroup(''); setVisible(20);
        }}>Clear shared page filter</button>}
        {hasFilters && <button type="button" className="min-h-11 px-2 text-sm underline underline-offset-4" onClick={() => {
          setSearch(''); setWebsite(''); setSourceGroup(''); setListing('ALL');
          setReview('ALL'); setCommunity('ALL'); setReason('ALL'); setVisible(20);
        }}>Clear all filters</button>}
        <p role="status" className="text-xs text-bark-400">Showing {Math.min(visible, filtered.length)} of {filtered.length} matching camps · {filtered.length - preservedCount} failed · {preservedCount} preserved</p>
      </fieldset>

      <div className="space-y-3">
        {filtered.slice(0, visible).map((row, i) => {
          const size = row.sourceGroup ? groups.get(row.sourceGroup) ?? 1 : 1;
          const kind = classifyError(row.latestError);
          const preserved = kind === 'REVIEW_PRESERVED';
          const effectiveUrl = draftUrls[row.campId] ?? row.websiteUrl ?? row.latestUrl ?? '';
          const source = row.latestUrl && safeExternalHref(row.latestUrl);
          const savedUrl = savedUrls[row.campId] ?? row.websiteUrl ?? '';
          const domain = domainOf(savedUrl);
          const heading = providerHeading(savedUrl, row.communitySlug, row.campSlug, row.campName);
          const changedSource = !!savedUrl && !!row.latestUrl && savedUrl !== row.latestUrl;
          const currentSource = changedSource && safeExternalHref(savedUrl);
          const dirty = effectiveUrl.trim() !== savedUrl;
          const busy = !ready || savingUrlFor === row.campId || savingHintFor === row.campId || retryingFor === row.campId;
          const datesOnly = year === 2027 && kind === 'AMBIGUOUS_MATCH' && !changedSource && savedUrl === row.latestUrl &&
            dateProgram(savedUrl,row.communitySlug,row.campSlug,row.campName);
          const focused = !row.requiresRender && kind === 'EXTRACTION_FAILED' && !row.pendingReview && !!savedUrl && savedUrl === row.latestUrl && !dirty;
          return (
            <div key={row.campId} className="glass-panel break-words p-4 space-y-3">
              {size > 1 && filtered[i-1]?.sourceGroup !== row.sourceGroup && <div className="border-b pb-3 text-sm">
                <strong>{size} listings checked on this page · {row.communitySlug}</strong>
                <p>Compare program names, dates and venues. Each listing has its own review.</p>
                {!sourceGroup && <button className="underline py-2" disabled={!ready} onClick={() => {
                  setSourceGroup(row.sourceGroup!); setVisible(20);
                }}>Show only this page</button>}
              </div>}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/admin/camps/${row.campId}`} className="font-semibold text-bark-700 hover:text-pine-600">
                      {row.campName}
                    </Link>
                    <span className="text-xs font-semibold text-bark-500">
                      {row.isPublic ? (row.hasSeasonDates ? `Has ${year} dates` : `No ${year} dates`) : 'Draft or hidden'}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${preserved ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-700'}`}>
                      {crawlResultLabels[kind]}
                    </span>
                    {!preserved && (
                      <span className="rounded-full bg-cream-200 px-2 py-0.5 text-xs font-semibold text-bark-500">
                        {row.failureCount} {row.failureCount === 1 ? 'failure' : 'failures'} in 45 days
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-bark-400">
                    {row.communitySlug} · {preserved ? 'review preserved' : 'latest failure'} {new Date(row.latestStartedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link href={`/admin/camps/${row.campId}`} className="btn-secondary text-xs">Open camp</Link>
                  <Link href={`/admin/crawls?runId=${row.latestRunId}`} className="btn-secondary text-xs">View crawl log</Link>
                  {row.pendingReview && <Link className="btn-secondary text-xs" href={`/admin/review?campId=${row.campId}`}>Review pending changes</Link>}
                  {retryRuns[row.campId] && <Link href={`/admin/crawls?runId=${retryRuns[row.campId]}`} className="btn-secondary text-xs">Follow retry</Link>}
                  <button disabled={row.requiresRender || busy || row.pendingReview || !!retryingFor || dirty || !savedUrl || !!retryRuns[row.campId]}
                    onClick={async () => {
                      setRetryingFor(row.campId);
                      setRowMessages((prev) => ({ ...prev, [row.campId]: '' }));
                      try {
                        const res = await fetch(`/api/admin/camps/${row.campId}/crawl`, {
                          method: 'POST', headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ failedRunId: row.latestRunId, websiteUrl: savedUrl, ...(datesOnly ? { datesOnly:true } : {}) }),
                        });
                        const body = await res.json().catch(() => ({}));
                        if (!res.ok || !body?.runId) throw new Error(body?.error ?? 'Failed to retry crawl');
                        setRetryRuns(prev => ({ ...prev, [row.campId]: body.runId }));
                        setRowMessages((prev) => ({ ...prev, [row.campId]: `Retry started · run ${body.runId}` }));
                      } catch (error) {
                        setRowMessages((prev) => ({ ...prev, [row.campId]: error instanceof Error ? error.message : 'Failed to retry crawl' }));
                      } finally {
                        setRetryingFor(null);
                      }
                    }}
                    className="btn-secondary text-xs"
                  >
                    {retryingFor === row.campId ? <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 inline h-3 w-3" />}
                    {datesOnly ? 'Check 2027 dates' : focused ? 'Retry camp details' : 'Retry'}
                  </button>
                  {currentSource && (
                    <a href={currentSource} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">
                      Saved website <ExternalLink className="ml-1 inline h-3 w-3" />
                    </a>
                  )}
                  {source && (
                    <a href={source} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">
                      {preserved ? 'Crawled URL' : 'Failed URL'} <ExternalLink className="ml-1 inline h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              {!preserved && row.latestError && (
                <details className="text-sm text-bark-500">
                  <summary className="cursor-pointer py-2">Technical details</summary>
                  <p className="break-words">{row.latestError}</p>
                </details>
              )}

              <p className="text-sm text-bark-500">{preserved ? recommendation(kind, row.pendingReview) : row.requiresRender
                ? recommendation('BROWSER_REQUIRED', row.pendingReview)
                : changedSource
                  ? 'The saved website differs from the failed URL. A retry will use the saved website.'
                  : kind === 'AMBIGUOUS_MATCH' && heading
                    ? `Look for “${heading}” on the shared page. Retry only if it has its own section. Check the year before using dates or fees.`
                  : kind === 'BROWSER_REQUIRED' ? 'The provider settings changed. Retry using the current website.' : recommendation(kind, row.pendingReview)}</p>
              {datesOnly && <p className="text-sm">Compare “{datesOnly.heading}” with every listed 2027 date. Fees, hours and registration stay unverified by this check.</p>}
              {focused && <p className="text-sm text-bark-500">This retry keeps the listing name and checks ages, grades, dates, prices and registration. Any changes go to review.
                {/reached its length limit/i.test(row.latestError ?? '') && ' It reads smaller sections and allows a longer answer by default. A cutoff can leave details missing.'}</p>}
              {row.pendingReview && <p className="text-sm text-amber-800">Check the pending proposal first. You can recrawl from its review page.</p>}

              <div className="grid gap-3 lg:grid-cols-2">
                <div className="rounded-xl border border-cream-300 bg-white/70 p-3">
                  <label htmlFor={`url-${row.campId}`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Fix website URL</label>
                  {dirty && <p className="mb-2 text-xs">Save the website before retrying.</p>}
                  <div className="flex gap-2">
                    <input
                      id={`url-${row.campId}`}
                      disabled={busy}
                      value={effectiveUrl}
                      onChange={(event) => setDraftUrls((prev) => ({ ...prev, [row.campId]: event.target.value }))}
                      placeholder="https://..."
                      className="min-w-0 flex-1 rounded-lg border border-cream-300 px-3 py-2 text-sm"
                    />
                    <button aria-label="Save website URL" disabled={busy || !!savingUrlFor || !dirty || !effectiveUrl.trim()}
                      onClick={async () => {
                        setSavingUrlFor(row.campId);
                        setRowMessages((prev) => ({ ...prev, [row.campId]: '' }));
                        try {
                          const res = await fetch(`/api/admin/camps/${row.campId}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ websiteUrl: effectiveUrl.trim() || null }),
                          });
                          const body = await res.json().catch(() => ({}));
                          if (!res.ok || body?.ok !== true) throw new Error(body?.error ?? 'Could not confirm the website change. Check your sign-in and try again.');
                          if (domainOf(effectiveUrl.trim()) !== domain) setDraftHints(prev => ({ ...prev, [row.campId]: '' }));
                          setSavedUrls(prev => ({ ...prev, [row.campId]: effectiveUrl.trim() }));
                          setRetryRuns(prev => ({ ...prev, [row.campId]: '' }));
                          setRowMessages((prev) => ({ ...prev, [row.campId]: 'Website URL saved' }));
                        } catch (error) {
                          setRowMessages((prev) => ({ ...prev, [row.campId]: error instanceof Error ? error.message : 'Failed to save URL' }));
                        } finally {
                          setSavingUrlFor(null);
                        }
                      }}
                      className="btn-secondary text-xs"
                    >
                      {savingUrlFor === row.campId ? <Loader2 className="inline h-3 w-3 animate-spin" /> : <Save className="inline h-3 w-3" />}
                    </button>
                  </div>
                </div>

                {canManageHints && <div className="rounded-xl border border-cream-300 bg-white/70 p-3">
                  <label htmlFor={`hint-${row.campId}`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Add crawl hint</label>
                  {domain && !dirty && <p className="mb-2 text-xs">Applies to every camp on <strong>{domain}</strong>.</p>}
                  <div className="flex gap-2">
                    <input id={`hint-${row.campId}`}
                      value={draftHints[row.campId] ?? ''}
                      onChange={(event) => setDraftHints((prev) => ({ ...prev, [row.campId]: event.target.value }))}
                      disabled={busy || dirty || !domain}
                      placeholder={dirty ? 'Save the website first' : domain ? `Hint for ${domain}` : 'Add a website first'}
                      className="min-w-0 flex-1 rounded-lg border border-cream-300 px-3 py-2 text-sm"
                    />
                    <button
                      onClick={async () => {
                        if (!domain || !(draftHints[row.campId] ?? '').trim()) return;
                        setSavingHintFor(row.campId);
                        setRowMessages((prev) => ({ ...prev, [row.campId]: '' }));
                        try {
                          const res = await fetch('/api/admin/site-hints', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              domain,
                              hint: (draftHints[row.campId] ?? '').trim(),
                              source: 'manual',
                              sourceId: row.campId,
                            }),
                          });
                          const body = await res.json().catch(() => ({}));
                          if (!res.ok || !body?.id || body.domain !== domain) throw new Error(body?.error ?? 'Could not confirm the hint. Check your sign-in and try again.');
                          setDraftHints((prev) => ({ ...prev, [row.campId]: '' }));
                          setRowMessages((prev) => ({ ...prev, [row.campId]: `Saved crawl hint for ${domain}` }));
                        } catch (error) {
                          setRowMessages((prev) => ({ ...prev, [row.campId]: error instanceof Error ? error.message : 'Failed to save hint' }));
                        } finally {
                          setSavingHintFor(null);
                        }
                      }}
                      aria-label="Save crawl hint" disabled={busy || !!savingHintFor || dirty || !domain || !(draftHints[row.campId] ?? '').trim()}
                      className="btn-secondary text-xs disabled:opacity-40"
                    >
                      {savingHintFor === row.campId ? <Loader2 className="inline h-3 w-3 animate-spin" /> : <Lightbulb className="inline h-3 w-3" />}
                    </button>
                  </div>
                </div>}
              </div>

              {rowMessages[row.campId] && (
                <p role="status" className="text-sm text-bark-700">{rowMessages[row.campId]}</p>
              )}
            </div>
          );
        })}

        {visible < filtered.length && <button disabled={!ready} className="btn-secondary" onClick={() => setVisible(n => n + 20)}>
          Show {Math.min(20, filtered.length - visible)} more
        </button>}
        {filtered.length === 0 && (
          <div className="glass-panel p-6 text-center text-bark-400">
            {rows.length ? 'No camps match the current filters.' : 'No unresolved camp crawls in the past 45 days.'}
          </div>
        )}
      </div>
    </div>
  );
}

function domainOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
