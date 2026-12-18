'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/**
 * Keeps the page current while a run is going, and asks the server for the
 * run's next step. A long run reads in steps of a few minutes; the server
 * ignores the request when a step is already under way.
 */
export function useRunProgress(running: boolean, waiting: string | undefined) {
  const router = useRouter();
  const [started, setStarted] = useState(false);
  const [tick, setTick] = useState(0);
  const busy = running || started;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => { setTick((n) => n + 1); router.refresh(); }, 6000);
    return () => clearInterval(timer);
  }, [busy, router]);
  useEffect(() => {
    if (running || !started) return;
    const timer = setTimeout(() => setStarted(false), 20000);
    return () => clearTimeout(timer);
  }, [running, started]);
  const asked = useRef(0);
  useEffect(() => {
    if (!waiting || Date.now() - asked.current < 20000) return;
    asked.current = Date.now();
    void fetch('/api/admin/evals/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ continue: waiting }) }).catch(() => {});
  }, [waiting, tick]);
  return { busy, begin: () => setStarted(true) };
}
