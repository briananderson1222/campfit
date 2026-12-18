'use client';

import { useEffect, useRef, useState } from 'react';
import type { CrawlRun } from '@/lib/admin/types';

export interface DiscoveryOutcome {
  created: number;
  skipped: number;
  skippedNames: string[];
  providerCreated: boolean;
}

type Result = { runId: string } | (DiscoveryOutcome & { runId?: string });
type State = 'idle' | 'running' | 'done' | 'error';

/** A failed status check does not mean the server stopped the crawl. */
export function useCrawl() {
  const [state, setState] = useState<State>('idle');
  const [runId, setRunId] = useState<string>();
  const [progress, setProgress] = useState<CrawlRun>();
  const [outcome, setOutcome] = useState<DiscoveryOutcome>();
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function reset() {
    active.current?.abort();
    active.current = null;
    setRunId(undefined);
    setProgress(undefined);
    setOutcome(undefined);
    setError('');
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
      if ('created' in result) {
        setOutcome(result);
        if (!result.runId && result.created === 0) {
          setState('done');
          return;
        }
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
    if (!runId || state !== 'running') return;
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    const timeout = setTimeout(() => {
      controller.abort();
      setError('Still waiting for this crawl. Check its log before starting another.');
      setState('error');
    }, 310_000);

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
    reviewHref: runId ? `/admin/changes?runId=${encodeURIComponent(runId)}` : undefined,
    logHref: runId ? `/admin/crawls?runId=${runId}` : undefined,
    progress: progress && {
      processed: progress.processedCamps, total: progress.totalCamps,
      proposals: progress.newProposals, errors: progress.errorCount,
      preserved: progress.campLog?.filter(item => item.status === 'review_preserved').length ?? 0,
    },
  };
}
