'use client';

import { programReader } from '@/lib/ingestion/date-programs';
import { AdminHeading } from '@/components/admin/workspace';
import { QueueStatus, RunStatus } from '@/components/admin/queue-status';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ChevronDown, ChevronUp, CheckCircle, XCircle, Minus, AlertTriangle,
  ExternalLink, RefreshCw, Loader2, Clock,
} from 'lucide-react';
import { classifyError, crawlResultLabels } from '@/lib/admin/crawl-error-kind';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { cn } from '@/lib/utils';
import { CrawlModal } from '@/app/admin/crawl-modal';
import { SchedulePanel } from './schedule-panel';
import type { CrawlRun, CrawlCampLogEntry } from '@/lib/admin/types';
import type { QueueSummary } from '@/lib/admin/crawl-queue';
import { runOutcome, retryTargets, campLogHeldBackLabel, campLogModelLine, campLogOutcome, campLogOutcomeCounts, campLogOutcomeNote, outputCapCount } from './camp-log-view';

function durationLabel(startedAt: string, completedAt: string | null, isRunning = false): string {
  const end = isRunning ? Date.now() : (completedAt ? new Date(completedAt).getTime() : Date.now());
  const ms = end - new Date(startedAt).getTime();
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function CampLogRow({ entry }: { entry: CrawlCampLogEntry }) {
  const [expanded, setExpanded] = useState(false);
  const outcome = campLogOutcome(entry);
  const note = campLogOutcomeNote(entry);
  const heldBack = campLogHeldBackLabel(entry);
  const noPrograms = !!entry.error && classifyError(entry.error) === 'NO_ITEMS';
  const documents = (entry.scheduleDocuments ?? []).map(safeExternalHref).filter((url): url is string => !!url);

  return (
    <div className={cn(
      'border-b border-cream-200/40 last:border-0',
      outcome === 'error' ? 'bg-red-50/40' : outcome === 'incomplete' ? 'bg-amber-50/50' : outcome === 'unchanged' ? '' : 'bg-pine-50/20'
    )}>
      <button
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm text-left hover:bg-cream-100/40 transition-colors"
      >
        {outcome === 'changed'
          ? <CheckCircle className="w-3.5 h-3.5 text-pine-500 shrink-0" />
          : outcome === 'error'
          ? <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
          : outcome === 'incomplete'
          ? <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-label="Incomplete extraction" />
          : <Minus className="w-3.5 h-3.5 text-bark-300 shrink-0" />}

        <span className="min-w-0 flex-1 basis-36 font-medium text-bark-600 break-words">{entry.campName}</span>
        <span className="text-xs text-bark-300 shrink-0">{Math.round(entry.durationMs / 1000)}s</span>

        {outcome === 'preserved' && <span className="text-xs font-semibold text-amber-800">Review preserved</span>}
        {entry.calendarWarning && <span className="text-xs font-bold text-amber-800">Check season</span>}
        {documents.length > 0 && <span className="text-xs font-semibold text-amber-800">{noPrograms ? 'Check program links' : 'Check schedule links'}</span>}
        {outcome === 'incomplete' && (
          <span className="text-xs px-1.5 py-0.5 bg-amber-200 text-amber-900 rounded-md font-semibold shrink-0">
            Incomplete
          </span>
        )}

        {heldBack && (
          <span data-testid="not-reproposed-label" className="text-xs px-1.5 py-0.5 bg-amber-100 text-amber-900 rounded-md font-medium shrink-0">
            {heldBack}
          </span>
        )}

        {entry.warnings && entry.warnings.length > 0 && (
          <span className="text-xs px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded-md font-medium shrink-0">
            {entry.warnings.length} warning{entry.warnings.length !== 1 ? 's' : ''}
          </span>
        )}

        {entry.fieldsChanged.length > 0 && (
          <span className="text-xs px-1.5 py-0.5 bg-pine-100 text-pine-700 rounded-md font-medium shrink-0">
            {entry.fieldsChanged.length} field{entry.fieldsChanged.length !== 1 ? 's' : ''}
          </span>
        )}

        {expanded ? <ChevronUp className="w-3.5 h-3.5 text-bark-300 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 text-bark-300 shrink-0" />}
      </button>

      {expanded && (
        <div className="px-3 sm:px-8 pb-3 space-y-1.5">
          {safeExternalHref(entry.url) && <a href={safeExternalHref(entry.url)} target="_blank" rel="noopener noreferrer"
            className="text-xs text-pine-500 hover:text-pine-600 flex items-center gap-1 break-all">
            <ExternalLink className="w-3 h-3 shrink-0" />
            {entry.url}
          </a>}
          <p className="text-xs text-bark-300">{campLogModelLine(entry)}</p>
          {noPrograms && typeof entry.preparedCharacters === 'number' && (
            <p className="text-sm">
              {entry.preparedCharacters.toLocaleString('en-US')} characters available for extraction.
              {' '}If the page shows more content, check for an embedded schedule or a separate booking site.
            </p>
          )}

          {entry.calendarWarning && <p className="text-amber-800">{entry.calendarWarning}</p>}
          {documents.length > 0 && (
            <div className="space-y-1 text-sm">
              <p>{noPrograms
                ? 'No programs found on the original page. Check these links for this camp, location and season before changing the website.'
                : entry.model === 'traverse:' + programReader
                  ? 'Open the linked schedule to check the date comparison.'
                  : 'Check these links separately. The crawler only read the original page.'}</p>
              {documents.map(url => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-pine-700 underline">
                  {url}
                </a>
              ))}
            </div>
          )}
          {entry.warnings && entry.warnings.length > 0 && (
            <ul className="text-xs text-amber-800 space-y-0.5 list-disc pl-4">
              {entry.warnings.map((warning, i) => <li key={i}>{warning}</li>)}
            </ul>
          )}

          {entry.fieldsChanged.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {entry.fieldsChanged.map(f => (
                <span key={f} className="text-xs px-1.5 py-0.5 bg-pine-50 border border-pine-200 text-pine-700 rounded">
                  {humanizeFieldName(f)}
                </span>
              ))}
            </div>
          )}

          {outcome === 'preserved' && <Link className="text-sm underline" href={'/admin/changes?campId='+encodeURIComponent(entry.campId)}>Check current review</Link>}
          {entry.error && outcome !== 'preserved' && (
            <details className="text-sm break-words">
              <summary className="cursor-pointer py-2 font-medium text-red-700">
                {crawlResultLabels[classifyError(entry.error)]} · Technical details
              </summary>
              {entry.error}
            </details>
          )}

          {note && (
            <p className={cn('text-xs', outcome === 'incomplete' ? 'text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1' : 'text-bark-300')}>
              {note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

interface RunWithLog extends CrawlRun {
  campLog: CrawlCampLogEntry[];
}

function CrawlRunCard({ run: initialRun, highlight, campNames, onRetry }: { run: RunWithLog; highlight: boolean; campNames: Record<string, string>; onRetry: (campIds: string[] | undefined) => void }) {
  const run = initialRun;
  const retryIds = retryTargets(run);
  const outcome = runOutcome(run);
  const [expanded, setExpanded] = useState(highlight || run.status === 'RUNNING');
  const [elapsed, setElapsed] = useState(() => durationLabel(run.startedAt, run.completedAt, run.status === 'RUNNING'));

  // Tick elapsed timer for running runs
  useEffect(() => {
    if (run.status !== 'RUNNING') return;
    const t = setInterval(() => setElapsed(durationLabel(run.startedAt, null, true)), 1000);
    return () => clearInterval(t);
  }, [run.startedAt, run.status]);

  // Update elapsed when completed
  useEffect(() => {
    if (run.status !== 'RUNNING') {
      setElapsed(durationLabel(run.startedAt, run.completedAt, false));
    }
  }, [run.status, run.startedAt, run.completedAt]);

  const progress = run.totalCamps > 0 ? (run.processedCamps / run.totalCamps) * 100 : 0;

  return (
    <div
      id={run.id}
      className={cn('glass-panel overflow-hidden', highlight && 'border-pine-300/60 bg-pine-50/20')}
    >
      {/* Live progress bar */}
      {run.status === 'RUNNING' && (
        <div className="h-1 bg-cream-200/60">
          <div className="h-full bg-pine-400 transition-all duration-1000" style={{ width: `${progress}%` }} />
        </div>
      )}

      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-3">
          <button
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="flex-1 basis-56 flex flex-col sm:flex-row items-start gap-3 text-left min-w-0"
          >
            <RunStatus {...outcome} />

            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-bark-700">
                {run.totalCamps > 0
                  ? `${run.processedCamps} / ${run.totalCamps} camps`
                  : run.status === 'RUNNING' ? 'Starting…' : 'No camps processed'}
                {run.newProposals > 0 && <span className="text-pine-600 font-normal ml-2">· {run.newProposals} proposals</span>}
                {outcome.preserved > 0 && outcome.status !== 'Preserved' && <span className="text-amber-800 ml-2">· {outcome.preserved} preserved</span>}
                {outcome.failed > 0 && <span className="text-red-500 font-medium ml-2">· {outcome.failed} error{outcome.failed !== 1 ? 's' : ''}</span>}
                {run.status === 'RUNNING' && run.processedCamps === 0 && (Date.now() - new Date(run.startedAt).getTime()) > 300000 && (
                  <span className="text-amber-600 font-normal ml-2">· may be stuck</span>
                )}
              </p>
              <p className="text-xs text-bark-300 mt-0.5 flex items-center gap-1.5 flex-wrap">
                <Clock className="w-3 h-3" />
                {elapsed}
                <span>·</span>
                {new Date(run.startedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                <span>·</span>
                {run.trigger}
                {run.triggeredBy && <><span>·</span>{run.triggeredBy}</>}
              </p>
              {run.campIds && run.campIds.length > 0 && (
                <p className="text-xs text-bark-400 mt-0.5 truncate">
                  {run.campIds.map(id => campNames[id] ?? id).join(', ')}
                </p>
              )}
            </div>

            {expanded
              ? <ChevronUp className="w-4 h-4 text-bark-300 mt-0.5 shrink-0" />
              : <ChevronDown className="w-4 h-4 text-bark-300 mt-0.5 shrink-0" />}
          </button>

          {run.newProposals > 0 && (
            <Link href={`/admin/changes?runId=${encodeURIComponent(run.id)}`} prefetch={false}
              className="text-xs px-2 py-1 bg-amber-100 text-amber-700 rounded-lg font-medium hover:bg-amber-200 transition-colors shrink-0">
              Review this run →
            </Link>
          )}
          {retryIds.length > 0 && (
            <button
              onClick={() => onRetry(retryIds)}
              className="text-xs px-2 py-1 bg-red-50 border border-red-200 text-red-700 rounded-lg font-medium hover:bg-red-100 shrink-0 flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> Retry {retryIds.length}
            </button>
          )}
        </div>

        {/* Camp log */}
        {expanded && (
          <div className="mt-4 border border-cream-300/40 rounded-xl overflow-hidden">
            {outcome.missing.map(({ campId }, index) => (
              <div key={index} className="break-words p-3 text-sm text-amber-800">
                Review preserved · {campNames[campId] ?? 'Camp'} ·{' '}
                <Link className="underline" href={'/admin/changes?campId='+encodeURIComponent(campId)}>Check current review</Link>
              </div>
            ))}
            {run.campLog.length > 0 ? (
              <>
                <div className="px-3 py-1.5 bg-cream-100/60 border-b border-cream-200/40 flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-semibold text-bark-400 uppercase tracking-wide">
                    Camp Log ({run.campLog.length}{run.status === 'RUNNING' ? ` / ${run.totalCamps}` : ''})
                  </span>
                  {(() => {
                    const counts = campLogOutcomeCounts(run.campLog);
                    const outputCap = outputCapCount(run.campLog);
                    return (
                      <div className="flex items-center gap-2 text-xs text-bark-300">
                        <span className="text-pine-600 font-medium">{counts.changed} changed</span>
                        <span>·</span>
                        <span>{counts.unchanged} unchanged</span>
                        {counts.preserved > 0 && <span>· {counts.preserved} reviews preserved</span>}
                        {counts.incomplete > 0 && (
                          <><span>·</span><span className="text-amber-700 font-medium">{counts.incomplete} incomplete</span></>
                        )}
                        {outputCap.truncated > 0 && (
                          <><span>·</span><span className="text-amber-700" title="CampFit limits the size of each answer. For failed reads, use Retry camp details to check smaller sections with a larger default response limit.">{outputCap.truncated} of {outputCap.extracted} hit output cap</span></>
                        )}
                        {counts.error > 0 && (
                          <><span>·</span><span className="text-red-500 font-medium">{counts.error} errors</span></>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="max-h-96 overflow-y-auto">
                  {run.campLog.map((entry, i) => <CampLogRow key={i} entry={entry} />)}
                  {run.status === 'RUNNING' && run.campLog.length < run.totalCamps && (
                    <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-bark-300 border-t border-cream-200/40">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Processing camp {run.campLog.length + 1} of {run.totalCamps}…
                    </div>
                  )}
                </div>
              </>
            ) : run.status === 'RUNNING' ? (() => {
              const elapsedMins = (Date.now() - new Date(run.startedAt).getTime()) / 60000;
              const isStale = elapsedMins > 5 && run.processedCamps === 0;
              return (
                <div className={`px-3 py-4 space-y-1 ${isStale ? '' : 'flex items-center gap-2'}`}>
                  {isStale ? (
                    <>
                      <p className="text-xs text-amber-600 font-medium flex items-center gap-1.5">
                        <XCircle className="w-3.5 h-3.5" />
                        Crawl appears stuck — no camps processed in {Math.round(elapsedMins)}m
                      </p>
                      <p className="text-xs text-bark-300">
                        Check the run again before retrying to avoid duplicate work.
                      </p>
                    </>
                  ) : (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-bark-300" />
                      <span className="text-xs text-bark-300">Waiting for first camp to complete…</span>
                    </>
                  )}
                  {outcome.failed > 0 && (
                    <p className="text-xs text-red-500 font-medium mt-1">
                      {outcome.failed} error{outcome.failed !== 1 ? 's' : ''} recorded
                    </p>
                  )}
                </div>
              );
            })() : outcome.status === 'FAILED' && run.campLog.length === 0 ? (
              <div className="px-3 py-4 space-y-1">
                <p className="text-xs text-red-500 font-medium flex items-center gap-1.5">
                  <XCircle className="w-3.5 h-3.5" /> {run.processedCamps ? 'Crawl could not finish' : 'Crawl failed before processing any camps'}
                </p>
                <p className="text-xs text-bark-300">
                  {run.errorLog?.find(entry => !entry.error?.startsWith('review-preserved:'))?.error || 'No reason was recorded.'}
                </p>
              </div>
            ) : run.totalCamps === 0 ? (
              <div className="px-3 py-4 space-y-1">
                <p className="text-xs text-red-500 font-medium">No camps were crawled</p>
                <p className="text-xs text-bark-300">
                  No eligible camps remained when this run started. Refresh the preview to check availability.
                </p>
                {run.campIds && run.campIds.length > 0 && (
                  <p className="text-xs text-bark-300">{run.campIds.map(id => campNames[id] ?? id).join(', ')}</p>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

export function CrawlMonitor({ communities }: { communities?: string[] }) {
  const searchParams = useSearchParams();
  const [runs, setRuns] = useState<RunWithLog[]>([]);
  const [queue, setQueue] = useState<QueueSummary | null>(null);
  const [campNames, setCampNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const highlightId = searchParams.get('runId') ?? undefined;
  const [retryOpen, setRetryOpen] = useState(false);
  const [retryCampIds, setRetryCampIds] = useState<string[] | undefined>();

  function handleRetry(campIds: string[] | undefined) {
    setRetryCampIds(campIds);
    setRetryOpen(true);
  }

  const [loadError, setLoadError] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const fetchRuns = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const query = highlightId ? `?runId=${encodeURIComponent(highlightId)}` : '';
      const r = await fetch('/api/admin/crawl/list' + query, { signal: controller.signal });
      if (!r.ok) throw new Error();
      const data = await r.json();
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.runs)) throw new Error();
      setRuns(data.runs);
      setQueue(data.queue ?? null);
      setCampNames(data.campNames ?? {});
      setLoadError(false);
    } catch {
      if (!controller.signal.aborted) setLoadError(true);
    } finally {
      if (!controller.signal.aborted) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }, [highlightId]);

  useEffect(() => {
    void fetchRuns();
    return () => inFlight.current?.abort();
  }, [fetchRuns]);

  // Scroll to highlighted run after data loads
  useEffect(() => {
    if (!highlightId || loading) return;
    const el = document.getElementById(highlightId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [highlightId, loading]);

  // Keep the last good list visible when a refresh fails.
  useEffect(() => {
    const hasRunning = runs.some(r => r.status === 'RUNNING');
    if (!hasRunning) return;
    const interval = setInterval(() => { if (!inFlight.current) void fetchRuns(); }, 5000);
    return () => clearInterval(interval);
  }, [runs, fetchRuns]);

  return (
    <div>
      {/* Single modal instance at page root — avoids fixed positioning issues inside overflow:hidden cards */}
      {retryOpen && (
        <CrawlModal
          communities={communities}
          retryWithCampIds={retryCampIds}
          forceOpen
          onClose={() => { setRetryOpen(false); void fetchRuns(); }}
        />
      )}

      <AdminHeading title="Crawl monitor" description="Open a run for details. Active runs refresh automatically.">
          <Link prefetch={false} className="btn-secondary text-sm" href="/admin/crawls/refresh">Refresh queue</Link>
          {!communities && <Link prefetch={false} className="btn-secondary text-sm" href="/admin/crawls/usage">AI usage</Link>}
          {!communities && <Link prefetch={false} className="btn-secondary text-sm" href="/admin/crawls/evals">Model evaluations</Link>}
          <button onClick={fetchRuns} className="btn-secondary text-sm gap-2">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <CrawlModal links communities={communities} onClose={() => { void fetchRuns(); }} />
      </AdminHeading>

      {queue ? (
        <section aria-label="Directory coverage" className="glass-panel mb-4 space-y-3 p-4 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="font-semibold">{queue.ready} eligible for manual refresh</h2>
            <span>{queue.recent} of {queue.active} crawled in 30 days</span>
          </div>
          {queue.upcomingReviews > 0 && (
            <Link href="/admin/changes?focus=upcoming" prefetch={false} className="block font-semibold text-pine-700 underline">
              Review upcoming sessions for {queue.upcomingReviews} {queue.upcomingReviews === 1 ? 'camp' : 'camps'}
            </Link>
          )}
          <nav aria-label="Crawl follow-up" className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-x-1 sm:gap-x-2">
            <Link className="flex min-h-11 items-center hover:underline" href="/admin/changes"><QueueStatus state="review">{queue.pending} awaiting review</QueueStatus></Link>
            <Link className="flex min-h-11 items-center hover:underline" href="/admin/crawls/diagnostics?show=failed"><QueueStatus state={queue.failed ? 'attention' : 'done'}>{queue.failed} {queue.failed === 1 ? 'failed crawl' : 'failed crawls'}</QueueStatus></Link>
            <Link className="flex min-h-11 items-center hover:underline" href="/admin/crawls/diagnostics?show=preserved"><QueueStatus state="review">{queue.preserved} {queue.preserved === 1 ? 'preserved review' : 'preserved reviews'}</QueueStatus></Link>
          </nav>
          <details className="border-t border-cream-300">
            <summary className="cursor-pointer py-3 font-semibold">Listing setup{queue.needsName > 0 && ` · ${queue.needsName} missing names`}{queue.needsUrl > 0 && ` · ${queue.needsUrl} missing links`}</summary>
            <div className="flex flex-wrap gap-x-5 text-pine-700 underline underline-offset-4 [&_a]:inline-flex [&_a]:items-center [&_a]:min-h-11">
              <Link href="/admin/camps?focus=name">{queue.needsName} hidden until named</Link>
              <Link href="/admin/camps?focus=website">{queue.needsUrl} need a website fix</Link>
              <Link href="/admin/camps?focus=shared">Check shared program pages</Link>
            </div>
            <p className="text-bark-500">{queue.neverCompleted} without a completed crawl · {queue.upcoming} with current or upcoming dates on file</p>
          </details>
        </section>
      ) : !loading && !loadError && <p role="alert">Directory counts unavailable. Refresh to try again.</p>}
      {!communities && <div id="schedule" className="scroll-mt-24"><SchedulePanel /></div>}
      {loadError && <p role="alert" className="mb-4 text-red-600">Could not refresh crawl history. Try Refresh again.</p>}
      {!loading && !loadError && highlightId && !runs.some(run => run.id === highlightId) && (
        <p role="status" className="mb-4">This crawl is unavailable in your communities.</p>
      )}

      <h2 className="font-display text-xl font-bold mt-6 mb-3">Recent runs</h2>
      {loading ? (
        <div className="flex items-center justify-center gap-2 text-bark-300 py-16">
          <Loader2 className="w-5 h-5 animate-spin" /> Loading…
        </div>
      ) : runs.length === 0 && loadError ? null : runs.length === 0 ? (
        <div className="glass-panel p-16 text-center">
          <p className="text-bark-300 text-lg">No crawl runs yet</p>
          <p className="text-bark-400 text-sm mt-2">Choose Run crawl to check camps or discover programs.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {runs.map(run => (
            <CrawlRunCard key={run.id + (highlightId === run.id ? '-active' : '')} run={run} highlight={run.id === highlightId} campNames={campNames} onRetry={handleRetry} />
          ))}
        </div>
      )}
    </div>
  );
}
