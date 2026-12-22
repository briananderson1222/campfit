'use client';

import { useEffect, useRef, useState } from 'react';
import type { CrawlRun } from '@/lib/admin/types';

export interface DiscoveryOutcome {
  created: number;
  skipped: number;
  skippedNames: string[];
  providerCreated: boolean;
}

/** The request the crawl worker takes (lib/admin/staff-crawl.ts). */
type Result = { waiting?: { id: string; count: number } } & Partial<DiscoveryOutcome>;
type State = 'idle' | 'running' | 'done' | 'error';

/** What the button says while the request is in line. */
export function waitingNote(seconds: number): string {
  return seconds < 60 ? 'In line. The crawl usually starts within a few seconds.'
    : 'Still in line. The crawler may be busy or offline. This crawl keeps its place, and its run will appear under Crawls.';
}

/** How long the button waits for a crawl to start before pointing to Crawls. */
const WAIT_MS = 20 * 60_000;

/** A failed status check does not mean the server stopped the crawl. */
export function useCrawl() {
  const [state, setState] = useState<State>('idle');
  const [runId, setRunId] = useState<string>();
  const [progress, setProgress] = useState<CrawlRun>();
  const [outcome, setOutcome] = useState<DiscoveryOutcome>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [waitingFor, setWaitingFor] = useState<string>();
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
        if (!result.waiting && result.created === 0) {
          setState('done');
          return;
        }
      }
      if (!result.waiting) throw new Error('The crawl was not queued. Check the crawl monitor before retrying.');
      setNote(waitingNote(0));
      setWaitingFor(result.waiting.id);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Could not start the crawl.');
      setState('error');
    }
  }

  useEffect(() => {
    if (!waitingFor || runId || state !== 'running') return;
    const controller = new AbortController();
    const since = Date.now();
    let next: ReturnType<typeof setTimeout>;
    const timeout = setTimeout(() => {
      controller.abort();
      setError('This crawl is still in line. Its run will appear under Crawls when it starts.');
      setState('error');
    }, WAIT_MS);
    async function poll() {
      try {
        const response = await fetch(`/api/admin/crawl/request/${waitingFor}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const request: { runId: string | null; finished: boolean; error: string | null } = await response.json();
        if (controller.signal.aborted) return;
        if (request.runId) {
          setNote('');
          setRunId(request.runId);
        } else if (request.finished) {
          setState('error');
          setError(request.error ?? 'The crawl could not run. Check Crawls for details.');
        } else {
          setNote(waitingNote((Date.now() - since) / 1000));
          next = setTimeout(poll, 3000);
        }
      } catch {
        if (controller.signal.aborted) return;
        // A missed check is not a stopped crawl. Look again.
        next = setTimeout(poll, 10000);
      }
    }
    next = setTimeout(poll, 2000);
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
    }, 900_000);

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
  }, [runId, state]);

  return {
    state, error, outcome, start, reset,
    /** Shown while the crawl is in line. */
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
