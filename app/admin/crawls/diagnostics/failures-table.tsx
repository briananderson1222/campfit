'use client';

import { retryCrawl } from '@/components/admin/retry-crawl';
import type { UncrawlableCampRow } from '@/lib/admin/crawl-failure-repository';
import { manualDateRetryProgram } from '@/lib/admin/date-retry';
import { priorHeadingIssue, programMatchIssue, scheduleIssue } from '@/lib/admin/program-match-issue';
import { DecisionForm } from '@/components/admin/decision-form';
import { providerHeading } from '@/lib/ingestion/program-headings';
import { classifyError, crawlResultLabels } from '@/lib/admin/crawl-error-kind';
import Link from 'next/link';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { useHydrated } from '@/lib/use-hydrated';
import { useListHistory } from '@/lib/use-list-history';
import { useMemo, useState } from 'react';
import { QueueStatus } from '@/components/admin/queue-status';
import { areaName } from '@/lib/communities';
import {
  ExternalLink,
  Link2,
  Pencil,
  EyeOff,
  Loader2,
  RefreshCw,
  Save,
  Lightbulb,
  Layers,
  SlidersHorizontal,
  ChevronDown,
  CalendarDays,
} from 'lucide-react';

function needsDates(row: UncrawlableCampRow) {
  return row.isPublic && !row.hasSeasonDates;
}

function focusWebsite(campId: string) {
  const input = document.getElementById('url-' + campId);
  const details = input?.closest('details');
  if (!input || !details) return;
  details.open = true;
  input.focus({ preventScroll: true });
  input.scrollIntoView({ block: 'center' });
}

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
    case 'NOT_ATTEMPTED':
      return 'The crawl ran out of time before reading this listing. Nothing is wrong with the page. Crawl it again.';
    case 'MISSING_PAGE':
      return 'Save the current program link, then retry.';
    case 'BLOCKED':
      return 'The site refused the request. Check the program page manually and enter confirmed details in the camp editor.';
    case 'NOT_TEXT':
      return 'This link is a file with no text to read, such as an image or a scanned PDF. Open it, then add its text or a screenshot as a source on the camp, or enter confirmed details in the camp editor.';
    case 'ROBOTS_BLOCKED':
      return 'This site does not allow automated visits. Check the page manually and update the camp editor.';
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
      return 'Save a full program link starting with https:// or http://.';
    case 'BROWSER_REQUIRED':
      return 'Check the provider page. Scheduled crawls can load it in a browser.';
    case 'CONFIG_ERROR':
      return 'Check the extraction provider settings before retrying.';
    case 'NO_SNAPSHOT':
      return 'No page snapshot was captured for this fetch. Retry the crawl. If it fails again, check snapshot storage.';
    case 'NO_ITEMS':
      return 'Look for a separate schedule or booking page.';
    case 'PROGRAM_MISMATCH':
      return 'Find the registration page for this program and check the year.';
    case 'AMBIGUOUS_MATCH':
      return 'The crawler couldn’t match every detail to this program. No changes were proposed. Check the program link and compare all age ranges, dates and prices before retrying.';
    case 'PARSE_FAILURE':
      return 'The crawler could not read the response. Check the crawl log before retrying.';
    case 'FETCH_FAILURE':
      return 'Network error reaching the source page. Retry later or verify the URL manually.';
    default:
      return 'Check the program page and crawl log before editing the listing.';
  }
}

export function FailuresTable({
  rows,
  canManageHints,
  year,
  initialView,
}: {
  initialView?: string;
  rows: (UncrawlableCampRow & { sourceGroup?: string; needsReview?:boolean })[];
  canManageHints: boolean;
  year: number;
}) {
  const ready = useHydrated();
  const [more, setMore] = useState(false);
  const [listing, setListing] = useState('ALL');
  const [review, setReview] = useState('ALL');
  const [search, setSearch] = useState('');
  const [community, setCommunity] = useState('ALL');
  const [reason, setReason] = useState(
    initialView === 'preserved' ? 'REVIEW_PRESERVED' : initialView === 'failed' ? 'FAILED' : 'ALL',
  );
  const [sourceGroup, setSourceGroup] = useState('');
  const [website, setWebsite] = useState('');
  const [visible, setVisible] = useState(20);
  useListHistory(
    `admin:failures:${initialView ?? ''}`,
    { query: search, listing, review, community, reason, website, sourceGroup, visible, more },
    (saved) => {
      setMore(saved.more ?? false);
      setSearch(saved.query);
      setListing(saved.listing);
      setReview(saved.review);
      setCommunity(saved.community);
      setReason(saved.reason === 'DATES' && year !== 2027 ? 'ALL' : saved.reason);
      setSourceGroup(saved.sourceGroup ?? '');
      setWebsite(saved.website);
      setVisible(saved.visible);
    },
  );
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
  const [lastRepair, setLastRepair] = useState<UncrawlableCampRow | null>(null);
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
    return rows
      .filter((row) => {
        if (sourceGroup && row.sourceGroup !== sourceGroup) return false;
        const kind = classifyError(row.latestError);
        if (listing === 'MISSING' && !needsDates(row)) return false;
        if (listing === 'PUBLIC' && !row.isPublic) return false;
        if (listing === 'HIDDEN' && row.isPublic) return false;
        if (review !== 'ALL' && row.pendingReview !== (review === 'PENDING')) return false;
        const matchesSearch =
          !query ||
          row.campName.toLowerCase().includes(query) ||
          row.campSlug.toLowerCase().includes(query) ||
          crawlResultLabels[kind].toLowerCase().includes(query) ||
          row.latestError.toLowerCase().includes(query) ||
          row.latestUrl?.toLowerCase().includes(query) ||
          (savedUrls[row.campId] ?? row.websiteUrl)?.toLowerCase().includes(query);
        const matchesWebsite = !website || domainOf(row.latestUrl ?? row.websiteUrl ?? '') === website;
        const matchesCommunity = community === 'ALL' || row.communitySlug === community;
        if (reason === 'DATES') {
          const websiteUrl = savedUrls[row.campId] ?? row.websiteUrl;
          return (
            matchesSearch &&
            matchesWebsite &&
            matchesCommunity &&
            !!manualDateRetryProgram({ ...row, websiteUrl }, year)
          );
        }
        const matchesReason =
          reason === 'ALL' || kind === reason || (reason === 'FAILED' && kind !== 'REVIEW_PRESERVED');
        return matchesSearch && matchesWebsite && matchesCommunity && matchesReason;
      })
      .sort((a, b) => Number(needsDates(b)) - Number(needsDates(a)));
  }, [community, sourceGroup, listing, reason, review, rows, savedUrls, search, website, year]);

  const missing = filtered.filter(needsDates).length;
  const groups = new Map<string, typeof filtered>();
  for (const row of filtered) {
    const key = row.sourceGroup ?? row.campId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  let remaining = visible;
  const pages = [];
  for (const group of groups.values()) {
    if (remaining <= 0) break;
    pages.push({ first: group[0], rows: group.slice(0, remaining), size: group.length });
    remaining -= group.length;
  }
  const secondary = [
    review === 'PENDING' ? 'Pending changes' : review === 'CLEAR' ? 'No pending changes' : '',
    website,
    community !== 'ALL' ? areaName(community) : '',
  ].filter(Boolean);
  const preservedCount = filtered.filter(
    (row) => classifyError(row.latestError) === 'REVIEW_PRESERVED',
  ).length;
  const hasFilters = Boolean(
    search || website || sourceGroup || [listing, review, community, reason].some((v) => v !== 'ALL'),
  );
  return (
    <div className="space-y-4">
      <fieldset
        disabled={!ready}
        aria-label="Filter crawl results"
        className="glass-panel min-w-0 px-3 sm:px-4 pt-3 pb-2 space-y-2 [&_select]:min-h-11 [&_input]:min-h-11 max-sm:[&_select]:text-base max-sm:[&_input]:text-base"
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:gap-3 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,2fr)_auto] items-end">
          <div className="min-w-0">
            <label htmlFor="crawl-failures-search" className="mb-1 block text-sm font-semibold text-bark-500">
              Search
            </label>
            <input
              id="crawl-failures-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setVisible(20);
              }}
              placeholder="Camp or website"
              className="min-w-0 w-full rounded-xl border border-cream-300 px-3 py-2 text-sm"
            />
          </div>
          <div
            className={`grid min-w-0 col-span-2 xl:col-span-1 gap-2 sm:gap-3 sm:grid-cols-2 ${listing === 'ALL' && reason === 'ALL' ? 'grid-cols-2' : 'grid-cols-1'}`}
          >
            <div className="min-w-0">
              <label htmlFor="failure-listing" className="mb-1 block text-sm font-semibold text-bark-500">
                Listing
              </label>
              <select
                id="failure-listing"
                value={listing}
                onChange={(e) => {
                  setListing(e.target.value);
                  setVisible(20);
                }}
                className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm"
              >
                <option value="ALL">All listings</option>
                <option value="MISSING">Public without {year} dates</option>
                <option value="PUBLIC">All public camps</option>
                <option value="HIDDEN">Drafts and hidden camps</option>
              </select>
            </div>
            <div className="min-w-0">
              <label
                htmlFor="crawl-failures-failure-type"
                className="mb-1 block text-sm font-semibold text-bark-500"
              >
                Crawl result
              </label>
              <select
                id="crawl-failures-failure-type"
                value={reason}
                onChange={(event) => {
                  setLastRepair(null);
                  setReason(event.target.value);
                  setVisible(20);
                }}
                className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm"
              >
                <option value="ALL">All results</option>
                <option value="FAILED">All failures</option>
                {year === 2027 && <option value="DATES">Check dates without AI</option>}
                {Object.entries(crawlResultLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="button"
            className="btn-secondary min-h-11 px-3 min-w-11 col-start-2 row-start-1 xl:col-start-3"
            aria-expanded={more}
            aria-controls="extra-filters"
            onClick={() => setMore(!more)}
          >
            <SlidersHorizontal size={16} aria-hidden />
            <span className="max-sm:sr-only">{more ? 'Hide filters' : 'More filters'}</span>
            {secondary.length ? ' (' + secondary.length + ')' : ''}
          </button>
        </div>
        <div id="extra-filters" hidden={!more}>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="min-w-0">
              <label htmlFor="failure-review" className="mb-1 block text-sm font-semibold text-bark-500">
                Review status
              </label>
              <select
                id="failure-review"
                value={review}
                onChange={(e) => {
                  setReview(e.target.value);
                  setVisible(20);
                }}
                className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm"
              >
                <option value="ALL">All reviews</option>
                <option value="PENDING">Pending changes</option>
                <option value="CLEAR">No pending changes</option>
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="failed-website" className="mb-1 block text-sm font-semibold text-bark-500">
                Website at crawl
              </label>
              <select
                id="failed-website"
                value={website}
                onChange={(e) => {
                  setWebsite(e.target.value);
                  setVisible(20);
                }}
                className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm"
              >
                <option value="">All websites</option>
                {websites.map(([host, count]) => (
                  <option key={host} value={host}>
                    {host} ({count})
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label
                htmlFor="crawl-failures-community"
                className="mb-1 block text-sm font-semibold text-bark-500"
              >
                Community
              </label>
              <select
                id="crawl-failures-community"
                value={community}
                onChange={(event) => {
                  setCommunity(event.target.value);
                  setVisible(20);
                }}
                className="w-full rounded-xl border border-cream-300 px-3 py-2 text-sm"
              >
                {communities.map((value) => (
                  <option key={value} value={value}>
                    {value === 'ALL' ? 'All communities' : areaName(value)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
        {!more && secondary.length > 0 && (
          <p className="text-sm font-semibold break-words">{secondary.join(' · ')}</p>
        )}
        {sourceGroup && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setSourceGroup('');
              setVisible(20);
            }}
          >
            Clear shared page filter
          </button>
        )}
        {hasFilters && (
          <button
            type="button"
            className="min-h-11 px-2 text-sm underline underline-offset-4"
            onClick={() => {
              setSearch('');
              setWebsite('');
              setSourceGroup('');
              setListing('ALL');
              setReview('ALL');
              setCommunity('ALL');
              setReason('ALL');
              setVisible(20);
            }}
          >
            Clear all filters
          </button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p role="status" className="text-xs text-bark-400">
            Showing {Math.min(visible, filtered.length)} of {filtered.length} matching camps ·{' '}
            {filtered.length - preservedCount} failed · {preservedCount} preserved
          </p>
          {missing > 0 && missing < filtered.length && (
            <button
              type="button"
              className="inline-flex items-center gap-2 min-h-11 text-sm font-semibold text-pine-700 underline"
              aria-label={`Show ${missing} public ${missing === 1 ? 'camp' : 'camps'} missing ${year} dates`}
              onClick={() => {
                setListing('MISSING');
                setVisible(20);
              }}
            >
              <CalendarDays aria-hidden size={16} />
              <span className="sm:hidden">
                {missing} missing {year} dates
              </span>
              <span className="hidden sm:inline">
                Show {missing} public {missing === 1 ? 'camp' : 'camps'} missing {year} dates
              </span>
            </button>
          )}
        </div>
      </fieldset>

      {lastRepair && reason === 'DATES' && (
        <p role="status" className="glass-panel p-4 text-sm [overflow-wrap:anywhere]">
          Website saved for{' '}
          <Link href={`/admin/camps/${lastRepair.campId}`} className="font-semibold underline">
            {lastRepair.campName}
          </Link>
          . The new page needs review before dates can be checked without AI.{' '}
          <button type="button" className="min-h-11 underline" onClick={() => setLastRepair(null)}>
            Dismiss
          </button>
        </p>
      )}

      <div className="space-y-3">
        {pages.map(({ first, rows: pageRows, size }) => (
          <section
            key={first.sourceGroup ?? first.campId}
            className="glass-panel min-w-0 [overflow-wrap:anywhere]"
            aria-label={
              size > 1 ? 'Shared provider page for ' + first.campName + ' and others' : first.campName
            }
          >
            {size > 1 && (
              <header className="flex flex-wrap items-center gap-x-4 rounded-t-2xl bg-sky-50 px-4 py-2 text-sm text-sky-700">
                <h2 className="flex items-center gap-2 font-semibold">
                  <Layers aria-hidden size={18} className="shrink-0" />{' '}
                  {domainOf(first.latestUrl ?? '') || 'Provider website'} · {size} camps share this page
                </h2>
                {!sourceGroup && (
                  <button
                    className="ml-auto min-h-11 underline underline-offset-4"
                    disabled={!ready}
                    onClick={() => {
                      setSourceGroup(first.sourceGroup!);
                      setVisible(20);
                    }}
                  >
                    Show only this page
                  </button>
                )}
              </header>
            )}
            {pageRows.map((row) => {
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
              const busy =
                !ready ||
                savingUrlFor === row.campId ||
                savingHintFor === row.campId ||
                retryingFor === row.campId;
              const datesOnly = manualDateRetryProgram({ ...row, websiteUrl: savedUrl }, year);
              const focused =
                !datesOnly &&
                !row.requiresRender &&
                kind === 'EXTRACTION_FAILED' &&
                !row.pendingReview &&
                !!savedUrl &&
                savedUrl === row.latestUrl &&
                !dirty;
              const compare =
                kind === 'AMBIGUOUS_MATCH' || kind === 'PROGRAM_MISMATCH' || kind === 'NO_ITEMS';
              const setupFailure = row.latestError.startsWith('traverse-recrawl:provider-unavailable:');
              const blocked = !setupFailure && [
                'BLOCKED',
                'NOT_TEXT',
                'ROBOTS_BLOCKED',
                'CONFIG_ERROR',
                'INVALID_URL',
                'MISSING_PAGE',
              ].includes(kind);
              const checkSource =
                (compare || kind === 'BLOCKED' || kind === 'ROBOTS_BLOCKED' || kind === 'JS_OR_THIN_PAGE') &&
                source &&
                !datesOnly &&
                !changedSource &&
                !dirty &&
                !row.requiresRender &&
                !row.pendingReview;
              const browserCheck = row.requiresRender || (kind === 'BROWSER_REQUIRED' && !changedSource);
              const providerLink = browserCheck ? currentSource || source : checkSource && source;
              const repair =
                !row.requiresRender &&
                !changedSource &&
                (kind === 'MISSING_PAGE' || kind === 'INVALID_URL' || !savedUrl);
              const prior = !changedSource ? priorHeadingIssue(row.priorHeading, year) : undefined;
              const issue = prior ?? (!changedSource && scheduleIssue(row.latestError) || undefined) ?? (setupFailure
                ? { label: 'Crawl setup failed', detail: 'The crawler could not start. Retry after checking the model and storage settings.' }
                : kind === 'AMBIGUOUS_MATCH' ? programMatchIssue(row.latestError, heading) : null);
              const canRecrawl =
                !!savedUrl &&
                !row.pendingReview &&
                !row.requiresRender &&
                !retryRuns[row.campId] &&
                (changedSource || (!blocked && kind !== 'BROWSER_REQUIRED'));
              const action = row.pendingReview
                ? 'Review the proposal before retrying.'
                : dirty
                  ? 'Save the website before retrying.'
                  : datesOnly
                    ? 'Compare all saved dates with the provider. A match clears this issue.'
                    : row.requiresRender
                      ? recommendation('BROWSER_REQUIRED', false)
                      : changedSource
                        ? 'The saved website changed. Retry uses the new link.'
                        : issue
                          ? issue.detail
                          : focused
                            ? 'Retry the program details without changing the camp name.'
                            : recommendation(kind, false);
              const retryButton = (full = false) => (
                <button
                  disabled={
                    row.requiresRender ||
                    busy ||
                    row.pendingReview ||
                    !!retryingFor ||
                    dirty ||
                    !savedUrl ||
                    !!retryRuns[row.campId]
                  }
                  onClick={async () => {
                    setRetryingFor(row.campId);
                    setRowMessages((prev) => ({ ...prev, [row.campId]: '' }));
                    try {
                      const runId = await retryCrawl(row.campId, row.latestRunId, savedUrl,
                        full ? 'full' : datesOnly ? 'dates' : 'default');
                      setRetryRuns((prev) => ({ ...prev, [row.campId]: runId }));
                      setRowMessages((prev) => ({
                        ...prev,
                        [row.campId]: 'Open the retry to see progress.',
                      }));
                    } catch (error) {
                      setRowMessages((prev) => ({
                        ...prev,
                        [row.campId]: error instanceof Error ? error.message : 'Failed to retry crawl',
                      }));
                    } finally {
                      setRetryingFor(null);
                    }
                  }}
                  title={
                    full ? 'Read the whole program again and send proposed changes to review' : undefined
                  }
                  className={
                    full
                      ? 'inline-flex items-center justify-center min-h-11 gap-1.5 px-1 text-sm font-semibold text-pine-700 hover:underline disabled:opacity-50'
                      : datesOnly
                        ? 'btn-primary px-3 text-sm'
                        : 'btn-secondary min-h-11 text-sm px-4'
                  }
                >
                  {retryingFor === row.campId ? (
                    <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                  ) : datesOnly && !full ? (
                    <CalendarDays size={16} aria-hidden />
                  ) : (
                    <RefreshCw size={16} aria-hidden />
                  )}
                  {full
                    ? 'Recrawl'
                    : datesOnly
                      ? 'Check 2027 dates'
                      : focused
                        ? 'Retry camp details'
                        : 'Retry'}
                </button>
              );
              return (
                <article
                  key={row.campId}
                  aria-labelledby={'camp-' + row.campId}
                  className="border-cream-300 px-4 sm:px-5 pt-4 pb-2 [&+article]:border-t"
                >
                  <div className="grid min-w-0 items-start gap-x-4 gap-y-2 grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_17rem]">
                    <div>
                      <h3 id={'camp-' + row.campId} className="font-display font-bold text-lg text-bark-700">
                        <Link
                          href={`/admin/camps/${row.campId}`}
                          className="underline decoration-pine-300/60 underline-offset-4 hover:decoration-current"
                        >
                          {row.campName}
                        </Link>
                      </h3>
                      <p className="mt-1 text-sm text-bark-400">
                        {areaName(row.communitySlug)} ·{' '}
                        {row.isPublic
                          ? row.hasSeasonDates
                            ? `Has ${year} dates`
                            : `No ${year} dates`
                          : 'Draft or hidden'}
                      </p>
                      {row.needsReview && <Link className="inline-flex min-h-11 items-center font-semibold text-sm text-pine-700 underline"
                        href={'/admin/source-checks?campId='+encodeURIComponent(row.campId)}>Check this camp</Link>}
                    </div>
                    <div>
                      <QueueStatus
                        state={
                          retryRuns[row.campId]
                            ? 'review'
                            : row.pendingReview || preserved
                              ? 'review'
                              : datesOnly
                                ? 'dates'
                                : blocked
                                  ? 'blocked'
                                  : 'attention'
                        }
                      >
                        {retryRuns[row.campId]
                          ? 'Retry started'
                          : row.pendingReview
                            ? 'Pending changes'
                            : datesOnly
                              ? 'Dates to check'
                              : (issue?.label ?? crawlResultLabels[kind])}
                      </QueueStatus>
                      {!retryRuns[row.campId] && <p className="mt-1 text-sm text-bark-500">{action}</p>}
                    </div>
                    <div className="flex min-w-0 items-center gap-x-2 gap-y-1 flex-wrap sm:col-span-2 xl:col-span-1 xl:justify-end [&_a]:min-h-11 [&_button]:min-h-11 [&_button]:max-w-full [&_a]:max-w-full">
                      {retryRuns[row.campId] ? (
                        <Link href={`/admin/crawls?runId=${retryRuns[row.campId]}`} className="btn-primary">
                          Follow retry
                        </Link>
                      ) : row.pendingReview ? (
                        <Link
                          className="btn-primary px-3 text-sm"
                          href={`/admin/changes?campId=${row.campId}`}
                        >
                          Review pending changes
                        </Link>
                      ) : repair ? (
                        <button
                          type="button"
                          disabled={busy}
                          className="btn-secondary"
                          onClick={() => focusWebsite(row.campId)}
                        >
                          <Link2 size={16} aria-hidden /> Fix website
                        </button>
                      ) : providerLink ? (
                        <a
                          href={providerLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-secondary px-3 text-sm"
                        >
                          <ExternalLink size={16} aria-hidden />
                          Provider page
                        </a>
                      ) : !canRecrawl ? (
                        <Link className="btn-secondary" href={`/admin/crawls?runId=${row.latestRunId}`}>
                          View crawl log
                        </Link>
                      ) : (
                        retryButton()
                      )}
                      {(checkSource || datesOnly || focused) &&
                        canRecrawl &&
                        reason !== 'DATES' &&
                        retryButton(true)}
                    </div>
                  </div>
                  <div className="relative mt-2 border-t border-cream-300/60">
                    <div className="flex flex-wrap items-center gap-x-4 sm:absolute sm:left-0 sm:top-0 text-sm font-semibold text-pine-700 [&_a]:min-h-11 [&_a]:inline-flex [&_a]:items-center [&_a]:gap-1.5 hover:[&_a]:underline">
                      <Link prefetch={false} href={`/admin/camps/${row.campId}`}>
                        <Pencil aria-hidden size={15} /> Edit camp
                      </Link>
                      <Link prefetch={false} href={`/admin/camps/${row.campId}#schedules`}>
                        <CalendarDays aria-hidden size={15} /> {row.hasSeasonDates ? 'Sessions' : 'Add dates'}
                      </Link>
                    </div>
                    <details className="group/row text-sm">
                      <summary className="flex cursor-pointer flex-wrap gap-x-2 items-center min-h-11 list-none sm:ml-48 sm:justify-end text-pine-700 [&::-webkit-details-marker]:hidden">
                        <ChevronDown
                          aria-hidden
                          size={16}
                          className="transition-transform group-open/row:rotate-180"
                        />
                        <span className="font-semibold">Source &amp; details</span>
                        <span className="text-xs text-bark-400">
                          {new Date(row.latestStartedAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            timeZone: 'America/Denver',
                          })}
                        </span>
                        {dirty && <span className="text-amber-800">Unsaved website</span>}
                      </summary>
                      <div className="space-y-3 border-t border-cream-300 pt-3">
                        {datesOnly && (
                          <p>
                            Check every 2027 date for “{datesOnly.heading}” without AI. Fees, hours and
                            registration stay unchanged.
                          </p>
                        )}
                        <p>
                          {crawlResultLabels[kind]}
                          {!preserved && (
                            <>
                              {' '}
                              · {row.failureCount} {row.failureCount === 1 ? 'failure' : 'failures'} in 45
                              days
                            </>
                          )}
                        </p>
                        <div className="flex flex-wrap gap-x-5 items-center text-pine-700">
                          {repair &&
                            savedUrl &&
                            !row.pendingReview &&
                            !retryRuns[row.campId] &&
                            retryButton()}
                          <Link
                            href={`/admin/crawls?runId=${row.latestRunId}`}
                            className="inline-flex items-center min-h-11 underline"
                          >
                            View crawl log
                          </Link>
                          {currentSource && (
                            <a
                              href={currentSource}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-11 items-center underline"
                            >
                              Saved website <ExternalLink className="ml-1 inline h-3 w-3" />
                            </a>
                          )}
                          {source && (
                            <a
                              href={source}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-11 items-center underline"
                            >
                              {preserved ? 'Crawled URL' : 'Failed URL'}{' '}
                              <ExternalLink className="ml-1 inline h-3 w-3" />
                            </a>
                          )}
                        </div>
                        {row.isPublic && row.version && (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cream-300 p-3">
                            <div>
                              <p className="font-semibold inline-flex gap-2 items-center">
                                <EyeOff size={16} aria-hidden /> Hide from families
                              </p>
                              <p>
                                Use for a closed or misleading listing. A failed check alone doesn’t mean it
                                closed.
                              </p>
                            </div>
                            <DecisionForm
                              key={row.version}
                              id={row.campId}
                              version={row.version}
                              kind="camp"
                              action="hold"
                              effect={'Return ' + row.campName + ' to drafts?'}
                            />
                          </div>
                        )}
                        {!preserved && row.latestError && (
                          <details className="text-sm text-bark-500">
                            <summary className="cursor-pointer py-2">Technical details</summary>
                            <p className="break-words">{row.latestError}</p>
                          </details>
                        )}

                        {browserCheck && !row.pendingReview && (
                          <p>
                            <Link href="/admin/crawls/refresh?view=all" className="underline">Check the refresh queue</Link>
                            {canManageHints && <> · For a manual check, run{' '}
                              <a className="underline" target="_blank" rel="noopener noreferrer" href="https://github.com/briananderson1222/campfit/actions/workflows/scrape.yml">
                                Camp directory refresh
                              </a>{' '}with <code>refresh</code> and <code className="break-all">{row.campSlug}</code>. Check the preview before turning off dry run.
                            </>}
                          </p>
                        )}
                        {kind === 'AMBIGUOUS_MATCH' && !datesOnly && !prior && (
                          <p>
                            {heading
                              ? `Look for “${heading}” on the shared page. Check the year before using dates or fees.`
                              : 'Open the provider page and compare all age ranges, dates and prices before retrying.'}
                          </p>
                        )}
                        {focused && (
                          <p>
                            This retry keeps the listing name and checks ages, grades, dates, prices and
                            registration. Changes go to review.
                            {/reached its length limit/i.test(row.latestError ?? '') &&
                              ' It reads smaller sections and allows a longer answer by default.'}
                          </p>
                        )}
                        {row.pendingReview && kind !== 'AMBIGUOUS_MATCH' && (
                          <p>{recommendation(kind, true)}</p>
                        )}
                        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                          <div className="flex min-w-0 flex-col rounded-xl border border-cream-300 bg-white/70 p-3">
                            <label
                              htmlFor={`url-${row.campId}`}
                              className="mb-1 block text-sm font-semibold text-bark-500"
                            >
                              Fix website URL
                            </label>
                            {dirty && <p className="mb-2 text-xs">Save the website before retrying.</p>}
                            <div className="mt-auto flex min-w-0 flex-col gap-2 sm:flex-row">
                              <input
                                id={`url-${row.campId}`}
                                disabled={busy}
                                value={effectiveUrl}
                                onChange={(event) =>
                                  setDraftUrls((prev) => ({ ...prev, [row.campId]: event.target.value }))
                                }
                                placeholder="https://..."
                                className="min-h-11 min-w-0 sm:flex-1 max-sm:text-base rounded-xl border border-cream-300 px-3 py-2 text-sm"
                              />
                              <button
                                aria-label="Save website URL"
                                disabled={busy || !!savingUrlFor || !dirty || !effectiveUrl.trim()}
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
                                    if (!res.ok || body?.ok !== true)
                                      throw new Error(
                                        body?.error ??
                                          'Could not confirm the website change. Check your sign-in and try again.',
                                      );
                                    if (domainOf(effectiveUrl.trim()) !== domain)
                                      setDraftHints((prev) => ({ ...prev, [row.campId]: '' }));
                                    setLastRepair(datesOnly ? row : null);
                                    setSavedUrls((prev) => ({ ...prev, [row.campId]: effectiveUrl.trim() }));
                                    setRetryRuns((prev) => ({ ...prev, [row.campId]: '' }));
                                    setRowMessages((prev) => ({
                                      ...prev,
                                      [row.campId]: 'Website URL saved',
                                    }));
                                  } catch (error) {
                                    setRowMessages((prev) => ({
                                      ...prev,
                                      [row.campId]:
                                        error instanceof Error ? error.message : 'Failed to save URL',
                                    }));
                                  } finally {
                                    setSavingUrlFor(null);
                                  }
                                }}
                                className="btn-secondary min-h-11 px-3 text-sm"
                              >
                                {savingUrlFor === row.campId ? (
                                  <Loader2 className="inline h-3 w-3 animate-spin" />
                                ) : (
                                  <Save size={15} aria-hidden />
                                )}{' '}
                                Save
                              </button>
                            </div>
                          </div>

                          {canManageHints && (
                            <div className="flex min-w-0 flex-col rounded-xl border border-cream-300 bg-white/70 p-3">
                              <label
                                htmlFor={`hint-${row.campId}`}
                                className="mb-1 block text-sm font-semibold text-bark-500"
                              >
                                Add crawl hint
                              </label>
                              {domain && !dirty && (
                                <p className="mb-2 text-xs">
                                  Applies to every camp on <strong>{domain}</strong>.
                                </p>
                              )}
                              <div className="mt-auto flex min-w-0 flex-col gap-2 sm:flex-row">
                                <input
                                  id={`hint-${row.campId}`}
                                  value={draftHints[row.campId] ?? ''}
                                  onChange={(event) =>
                                    setDraftHints((prev) => ({ ...prev, [row.campId]: event.target.value }))
                                  }
                                  disabled={busy || dirty || !domain}
                                  placeholder={
                                    dirty
                                      ? 'Save the website first'
                                      : domain
                                        ? `Hint for ${domain}`
                                        : 'Add a website first'
                                  }
                                  className="min-h-11 min-w-0 sm:flex-1 max-sm:text-base rounded-xl border border-cream-300 px-3 py-2 text-sm"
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
                                      if (!res.ok || !body?.id || body.domain !== domain)
                                        throw new Error(
                                          body?.error ??
                                            'Could not confirm the hint. Check your sign-in and try again.',
                                        );
                                      setDraftHints((prev) => ({ ...prev, [row.campId]: '' }));
                                      setRowMessages((prev) => ({
                                        ...prev,
                                        [row.campId]: `Saved crawl hint for ${domain}`,
                                      }));
                                    } catch (error) {
                                      setRowMessages((prev) => ({
                                        ...prev,
                                        [row.campId]:
                                          error instanceof Error ? error.message : 'Failed to save hint',
                                      }));
                                    } finally {
                                      setSavingHintFor(null);
                                    }
                                  }}
                                  aria-label="Save crawl hint"
                                  disabled={
                                    busy ||
                                    !!savingHintFor ||
                                    dirty ||
                                    !domain ||
                                    !(draftHints[row.campId] ?? '').trim()
                                  }
                                  className="btn-secondary min-h-11 px-3 text-sm disabled:opacity-40"
                                >
                                  {savingHintFor === row.campId ? (
                                    <Loader2 className="inline h-3 w-3 animate-spin" />
                                  ) : (
                                    <Lightbulb size={15} aria-hidden />
                                  )}{' '}
                                  Save
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </details>
                  </div>
                  {rowMessages[row.campId] && (
                    <p role="status" className="text-sm text-bark-700">
                      {rowMessages[row.campId]}
                    </p>
                  )}
                </article>
              );
            })}
          </section>
        ))}

        {visible < filtered.length && (
          <button disabled={!ready} className="btn-secondary" onClick={() => setVisible((n) => n + 20)}>
            Show {Math.min(20, filtered.length - visible)} more
          </button>
        )}
        {filtered.length === 0 && (
          <div className="glass-panel p-6 text-center text-bark-400">
            {rows.length
              ? 'No camps match the current filters.'
              : 'No unresolved camp crawls in the past 45 days.'}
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
