'use client';

import type { UncrawlableCampRow } from '@/lib/admin/crawl-failure-repository';
import { classifyError } from '@/lib/admin/crawl-error-kind';
import Link from 'next/link';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { useHydrated } from '@/lib/use-hydrated';
import { useMemo, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Save, Lightbulb } from 'lucide-react';

function recommendation(kind: string, pending: boolean) {
  switch (kind) {
    case 'REVIEW_PRESERVED':
      return pending
        ? 'The last crawl kept the pending proposal.'
        : 'The earlier review is closed. Check the current listing before starting another crawl.';
    case 'EXTRACTION_FAILED':
      return 'The page loaded. Check the program link and try a focused retry. If it fails again, enter confirmed details in the camp editor.';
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
      return 'Traverse found no extractable camp/program content on this page. Verify the URL points at a program page.';
    case 'PROGRAM_MISMATCH':
      return 'Find the registration page for this program before retrying. Check the season, program and location on the booking form.';
    case 'AMBIGUOUS_MATCH':
      return "Several programs share this page. Look for a link to this camp’s dates and location before retrying.";
    case 'PARSE_FAILURE':
      return 'The crawler could not read the response. Check the crawl log before retrying.';
    case 'FETCH_FAILURE':
      return 'Network error reaching the source page. Retry later or verify the URL manually.';
    default:
      return 'Check the program page and crawl log before editing the listing.';
  }
}

export function CrawlFailuresTable({ rows, canManageHints, year }: {
  rows: UncrawlableCampRow[];
  canManageHints: boolean;
  year: number;
}) {
  const ready = useHydrated();
  const [listing, setListing] = useState('ALL');
  const [review, setReview] = useState('ALL');
  const [search, setSearch] = useState('');
  const [community, setCommunity] = useState('ALL');
  const [reason, setReason] = useState('ALL');
  const [website, setWebsite] = useState('');
  const [visible, setVisible] = useState(20);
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
      const kind = classifyError(row.latestError);
      if (listing === 'MISSING' && (!row.isPublic || row.hasSeasonDates)) return false;
      if (listing === 'PUBLIC' && !row.isPublic) return false;
      if (listing === 'HIDDEN' && row.isPublic) return false;
      if (review !== 'ALL' && row.pendingReview !== (review === 'PENDING')) return false;
      const matchesSearch = !query
        || row.campName.toLowerCase().includes(query)
        || row.campSlug.toLowerCase().includes(query)
        || row.latestError.toLowerCase().includes(query)
        || row.latestUrl?.toLowerCase().includes(query)
        || (savedUrls[row.campId] ?? row.websiteUrl)?.toLowerCase().includes(query);
      const matchesWebsite = !website || domainOf(row.latestUrl ?? row.websiteUrl ?? '') === website;
      const matchesCommunity = community === 'ALL' || row.communitySlug === community;
      const matchesReason = reason === 'ALL' || kind === reason;
      return matchesSearch && matchesWebsite && matchesCommunity && matchesReason;
    });
  }, [community, listing, reason, review, rows, savedUrls, search, website]);

  return (
    <div className="space-y-4">
      <fieldset disabled={!ready} aria-label="Filter crawl failures" className="glass-panel min-w-0 p-4 space-y-3">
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
            <label htmlFor="failed-website" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Failed website</label>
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
            <label htmlFor="crawl-failures-failure-type" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Failure Type</label>
            <select id="crawl-failures-failure-type" value={reason} onChange={(event) => { setReason(event.target.value); setVisible(20); }} className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="ALL">All failure types</option>
              <option value="MISSING_PAGE">Missing page</option>
              <option value="BLOCKED">Blocked</option>
              <option value="ROBOTS_BLOCKED">Robots-denied</option>
              <option value="JS_OR_THIN_PAGE">JS / thin page</option>
              <option value="SERVER_ERROR">Server error</option>
              <option value="HTTP_ERROR">Other HTTP error</option>
              <option value="TOO_MANY_REDIRECTS">Too many redirects</option>
              <option value="TIMEOUT">Timeout</option>
              <option value="INVALID_URL">Invalid URL</option>
              <option value="REVIEW_PRESERVED">Review preserved</option>
              <option value="EXTRACTION_FAILED">Unusable model response</option>
              <option value="BROWSER_REQUIRED">Browser required</option>
              <option value="CONFIG_ERROR">Config error</option>
              <option value="NO_SNAPSHOT">No snapshot</option>
              <option value="NO_ITEMS">No items found</option>
              <option value="PROGRAM_MISMATCH">Wrong program or season</option>
              <option value="AMBIGUOUS_MATCH">Ambiguous match</option>
              <option value="PARSE_FAILURE">Parse failure</option>
              <option value="FETCH_FAILURE">Fetch failure</option>
              <option value="OTHER">Other</option>
            </select>
          </div>
        </div>
        <p className="text-xs text-bark-400">Showing {Math.min(visible, filtered.length)} of {filtered.length} matching camps · {rows.length} unresolved failures</p>
      </fieldset>

      <div className="space-y-3">
        {filtered.slice(0, visible).map((row) => {
          const kind = classifyError(row.latestError);
          const effectiveUrl = draftUrls[row.campId] ?? row.websiteUrl ?? row.latestUrl ?? '';
          const source = row.latestUrl && safeExternalHref(row.latestUrl);
          const savedUrl = savedUrls[row.campId] ?? row.websiteUrl ?? '';
          const domain = domainOf(savedUrl);
          const changedSource = !!savedUrl && !!row.latestUrl && savedUrl !== row.latestUrl;
          const currentSource = changedSource && safeExternalHref(savedUrl);
          const dirty = effectiveUrl.trim() !== savedUrl;
          const busy = !ready || savingUrlFor === row.campId || savingHintFor === row.campId || retryingFor === row.campId;
          const focused = !row.requiresRender && kind === 'EXTRACTION_FAILED' && !row.pendingReview && !!savedUrl && savedUrl === row.latestUrl && !dirty;
          return (
            <div key={row.campId} className="glass-panel break-words p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/admin/camps/${row.campId}`} className="font-semibold text-bark-700 hover:text-pine-600">
                      {row.campName}
                    </Link>
                    <span className="text-xs font-semibold text-bark-500">
                      {row.isPublic ? (row.hasSeasonDates ? `Has ${year} dates` : `No ${year} dates`) : 'Draft or hidden'}
                    </span>
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">{kind === 'PROGRAM_MISMATCH' ? 'Wrong program or season' : kind}</span>
                    <span className="rounded-full bg-cream-200 px-2 py-0.5 text-[11px] font-semibold text-bark-500">{row.failureCount} {row.failureCount === 1 ? 'failure' : 'failures'}</span>
                  </div>
                  <p className="mt-1 text-xs text-bark-400">
                    {row.communitySlug} · latest failure {new Date(row.latestStartedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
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
                          body: JSON.stringify({ failedRunId: row.latestRunId, websiteUrl: savedUrl }),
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
                    {focused ? 'Retry camp details' : 'Retry'}
                  </button>
                  {currentSource && (
                    <a href={currentSource} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">
                      Saved website <ExternalLink className="ml-1 inline h-3 w-3" />
                    </a>
                  )}
                  {source && (
                    <a href={source} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">
                      Failed URL <ExternalLink className="ml-1 inline h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              <div className="break-words rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {row.latestError}
              </div>

              <p className="text-sm text-bark-500">{row.requiresRender
                ? recommendation('BROWSER_REQUIRED', row.pendingReview)
                : changedSource
                  ? 'The saved website differs from the failed URL. A retry will use the saved website.'
                  : kind === 'BROWSER_REQUIRED' ? 'The provider settings changed. Retry using the current website.' : recommendation(kind, row.pendingReview)}</p>
              {focused && <p className="text-sm text-bark-500">This retry keeps the listing name and checks ages, grades, dates, prices and registration. Any changes go to review.</p>}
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
          <div className="glass-panel p-12 text-center text-bark-300">No uncrawlable camps match the current filters.</div>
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
