'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Keeps the page current while a run waits or is read (lib/admin/staff-crawl-worker.ts). */
export function useRunProgress(running: boolean) {
  const router = useRouter();
  const [started, setStarted] = useState(false);
  const busy = running || started;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => router.refresh(), 6000);
    return () => clearInterval(timer);
  }, [busy, router]);
  useEffect(() => {
    if (running || !started) return;
    const timer = setTimeout(() => setStarted(false), 20000);
    return () => clearTimeout(timer);
  }, [running, started]);
  return { busy, begin: () => setStarted(true) };
}
