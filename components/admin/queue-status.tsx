import { AlertTriangle, CircleX, Loader2, ClipboardList, CalendarDays, CheckCircle2 } from 'lucide-react';
import type { ReactNode } from 'react';

const states = {
  review: [ClipboardList, 'bg-sky-50 text-sky-700'],
  attention: [AlertTriangle, 'bg-amber-50 text-amber-800'],
  blocked: [CircleX, 'bg-red-50 text-red-700'],
  dates: [CalendarDays, 'bg-sky-50 text-sky-700'],
  running: [Loader2, 'bg-sky-50 text-sky-700'],
  done: [CheckCircle2, 'bg-pine-100 text-pine-700'],
} as const;

export function QueueStatus({ state, children }: { state: keyof typeof states; children: ReactNode }) {
  const [Icon, colors] = states[state];
  return (
    <span className={'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ' + colors}>
      <Icon size={15} className={state === 'running' ? 'animate-spin shrink-0' : 'shrink-0'} aria-hidden />
      {children}
    </span>
  );
}

export function RunStatus({ status, failed }: { status: string; failed: number }) {
  if (status === 'RUNNING') return <QueueStatus state="running">Running</QueueStatus>;
  if (status === 'FAILED') return <QueueStatus state="blocked">Failed</QueueStatus>;
  if (status === 'COMPLETED')
    return failed ? (
      <QueueStatus state="attention">Completed with errors</QueueStatus>
    ) : (
      <QueueStatus state="done">Completed</QueueStatus>
    );
  return <QueueStatus state="review">{status}</QueueStatus>;
}
