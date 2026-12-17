'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { IntakeRow, IntakeScore } from '@/lib/admin/link-intake-report';

export type LinkState = 'waiting' | 'reading' | 'added' | 'listed' | 'queued' | 'failed';

export type LinkResult = {
  url: string;
  state: LinkState;
  message?: string;
  providerId?: string;
  providerName?: string;
  providerCreated?: boolean;
  pageKind?: 'camp' | 'listing';
  incomplete?: boolean;
  created: { id: string; name: string }[];
  skipped: { name: string; campId?: string; listedAs?: string }[];
  runId?: string;
};

type Answer = {
  error?: string;
  status?: 'added' | 'listed' | 'queued';
  message?: string;
  runId?: string;
  providerId?: string;
  providerName?: string;
  providerCreated?: boolean;
  pageKind?: 'camp' | 'listing';
  incomplete?: boolean;
  createdCamps?: { id: string; name: string }[];
  skippedCamps?: { name: string; campId?: string; listedAs?: string }[];
};

const blank = (url: string): LinkResult => ({ url, state: 'waiting', created: [], skipped: [] });

/**
 * Hands links to the intake route one at a time, so each answer shows as it
 * arrives and two links from one site never draft the same camp twice. The
 * first crawl of each drafted camp keeps running on the server after the
 * answer; `follow` reads how those crawls ended.
 */
export function useLinkIntake() {
  const [results, setResults] = useState<LinkResult[]>([]);
  const [running, setRunning] = useState(false);
  const [recent, setRecent] = useState<{ links: IntakeRow[]; score: IntakeScore } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const follow = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/crawl/onboard-url', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data?.links)) setRecent(data);
    } catch {
      // The record is extra. The answers above already say what happened.
    }
  }, []);

  const start = useCallback(async (links: string[], communitySlug: string) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setResults(links.map(blank));
    const update = (index: number, patch: Partial<LinkResult>) =>
      setResults(all => all.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    for (let index = 0; index < links.length; index++) {
      if (controller.signal.aborted) break;
      update(index, { state: 'reading' });
      try {
        const response = await fetch('/api/admin/crawl/onboard-url', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: links[index], communitySlug }), signal: controller.signal,
        });
        const data = (await response.json().catch(() => null)) as Answer | null;
        if (!response.ok || !data || data.error) {
          update(index, { state: 'failed', message: data?.error ?? 'CampFit could not read this link. Try again.' });
          continue;
        }
        if (data.status === 'queued') {
          update(index, { state: 'queued', message: data.message });
          continue;
        }
        update(index, {
          state: data.createdCamps?.length ? 'added' : 'listed',
          providerId: data.providerId, providerName: data.providerName, providerCreated: data.providerCreated,
          pageKind: data.pageKind, incomplete: data.incomplete, runId: data.runId,
          created: data.createdCamps ?? [], skipped: data.skippedCamps ?? [],
        });
      } catch {
        if (controller.signal.aborted) break;
        update(index, { state: 'failed', message: 'The connection dropped while reading this link. Check recent links before trying again.' });
      }
    }
    if (controller.signal.aborted) {
      setResults(all => all.map(item => (item.state === 'waiting' || item.state === 'reading'
        ? { ...item, state: 'failed', message: 'Stopped before this link was read.' } : item)));
    }
    active.current = null;
    setRunning(false);
    void follow();
  }, [follow]);

  const stop = useCallback(() => active.current?.abort(), []);
  const reset = useCallback(() => {
    active.current?.abort();
    setResults([]);
  }, []);

  // First crawls finish a minute or two after the answer. Keep the record fresh while any are open.
  const open = recent?.links.some(row => row.camps.some(camp => camp.state === 'waiting' && !camp.archived)) ?? false;
  useEffect(() => {
    if (running || !results.length || !open) return;
    const timer = setInterval(() => void follow(), 8000);
    const giveUp = setTimeout(() => clearInterval(timer), 6 * 60_000);
    return () => { clearInterval(timer); clearTimeout(giveUp); };
  }, [running, results.length, open, follow]);

  return { results, running, recent, start, stop, reset, follow };
}
