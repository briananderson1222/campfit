'use client';

import { useEffect, useRef, useState } from 'react';
import type { CrawlRun } from '@/lib/admin/types';

export interface DiscoveryOutcome {
  created: number;
  skipped: number;
  skippedNames: string[];
  providerCreated: boolean;
}

/** Camps whose pages need a browser, sent to the browser crawler on GitHub (lib/admin/browser-crawl.ts). */
type Browser = { id: string; count: number; dispatched: boolean };
type Result = { runId?: string; browser?: Browser } & Partial<DiscoveryOutcome>;
type State = 'idle' | 'running' | 'done' | 'error';

/** What the button says while the browser crawler on GitHub gets going. */
export function browserNote(browser: Browser, alsoHere: boolean): string {
  const camps = browser.count === 1 ? 'This camp’s pages need' : `${browser.count} of these camps need`;
  const when = browser.dispatched ? 'It is starting now and takes a few minutes.' : 'It starts within ten minutes.';
  return alsoHere
    ? `${camps} a browser, so they went to the browser crawler on GitHub. ${when} Their run appears under Crawls.`
    : `${camps} a browser, so the browser crawler on GitHub reads ${browser.count === 1 ? 'it' : 'them'}. ${when}`;
}

/** How long the button waits for the browser crawler to start before pointing to Crawls. */
const BROWSER_WAIT_MS = 20 * 60_000;

/** A failed status check does not mean the server stopped the crawl. */
export function useCrawl() {
  const [state, setState] = useState<State>('idle');
  const [runId, setRunId] = useState<string>();
  const [progress, setProgress] = useState<CrawlRun>();
  const [outcome, setOutcome] = useState<DiscoveryOutcome>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [waitingFor, setWaitingFor] = useState<string>();
  const [browserRun, setBrowserRun] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function reset() {
    active.current?.abort();
    active.current = null;
    setRunId(undefined);
    setProgress(undefined);
    setOutcome(undefined);
    setError('');
    setNote('');
    setWaitingFor(undefined);
    setBrowserRun(false);
    setState('idle');
  }

  async function start(url: string, body: object = {}) {
    if (state === 'running') return;
    reset();
    setState('running');
    const controller = new AbortController();
    active.current = controller;
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error ?? 'Could not start the crawl. Check your connection and try again.');
      const result = data as Result;
      if (typeof result.created === 'number') {
        setOutcome(result as DiscoveryOutcome);
        if (!result.runId && !result.browser && result.created === 0) {
          setState('done');
          return;
        }
      }
      if (result.browser) setNote(browserNote(result.browser, !!result.runId));
      // Only browser camps: follow the request until the browser crawler's run starts.
      if (!result.runId && result.browser) {
        setWaitingFor(result.browser.id);
        return;
      }
      if (!result.runId) throw new Error('No crawl ID returned. Check the crawl monitor before retrying.');
      setRunId(result.runId);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Could not start the crawl.');
      setState('error');
    }
  }

  useEffect(() => {
    if (!waitingFor || runId || state !== 'running') return;
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    const timeout = setTimeout(() => {
      controller.abort();
      setError('Still waiting for the browser crawler. Its run will appear under Crawls when it starts.');
      setState('error');
    }, BROWSER_WAIT_MS);
    async function poll() {
      try {
        const response = await fetch(`/api/admin/crawl/browser/${waitingFor}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const request: { runId: string | null; finished: boolean; error: string | null } = await response.json();
        if (controller.signal.aborted) return;
        if (request.runId) {
          setBrowserRun(true);
          setRunId(request.runId);
        } else if (request.finished) {
          setState('error');
          setError(request.error ?? 'The browser crawler could not read this camp. Check Crawls for details.');
        } else next = setTimeout(poll, 5000);
      } catch {
        if (controller.signal.aborted) return;
        // A missed check is not a stopped crawler. Look again.
        next = setTimeout(poll, 10000);
      }
    }
    next = setTimeout(poll, 5000);
    return () => {
      controller.abort();
      clearTimeout(next);
      clearTimeout(timeout);
    };
  }, [waitingFor, runId, state]);

  useEffect(() => {
    if (!runId || state !== 'running') return;
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    const timeout = setTimeout(() => {
      controller.abort();
      setError('Still waiting for this crawl. Check its log before starting another.');
      setState('error');
    // A browser reads a page more slowly, and a hosted run stops at five minutes.
    }, browserRun ? 900_000 : 310_000);

    async function poll() {
      try {
        const response = await fetch(`/api/admin/crawl/${runId}/status-json`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const run: CrawlRun = await response.json();
        if (controller.signal.aborted) return;
        setProgress(run);
        if (run.status === 'COMPLETED') setState('done');
        else if (run.status === 'FAILED') {
          setState('error');
          setError('Crawl failed. Check the log for details.');
        } else if (run.status === 'RUNNING') next = setTimeout(poll, 3000);
        else throw new Error();
      } catch {
        if (controller.signal.aborted) return;
        setState('error');
        setError('Lost contact with the crawl. Check its log before retrying.');
      }
    }
    next = setTimeout(poll, 3000);
    return () => {
      controller.abort();
      clearTimeout(next);
      clearTimeout(timeout);
    };
  }, [runId, state, browserRun]);

  return {
    state, error, outcome, start, reset,
    /** Shown while camps that need a browser wait for, or are read by, the browser crawler. */
    note,
    reviewHref: runId ? `/admin/changes?runId=${encodeURIComponent(runId)}` : undefined,
    logHref: runId ? `/admin/crawls?runId=${runId}` : undefined,
    progress: progress && {
      processed: progress.processedCamps, total: progress.totalCamps,
      proposals: progress.newProposals, errors: progress.errorCount,
      preserved: progress.campLog?.filter(item => item.status === 'review_preserved').length ?? 0,
    },
  };
}
