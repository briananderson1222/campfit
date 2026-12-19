'use client';

import { Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCrawl } from '../use-crawl';

// `prominent` is the record page's main action. The compact form sits in a list row.
export function RecrawlButton({ campId, campName, prominent }: { campId: string; campName: string; prominent?: boolean }) {
  const { state, start, progress, error, logHref, note } = useCrawl();
  const running = state === 'running';
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <button
        onClick={() => start(`/api/admin/camps/${campId}/crawl`)}
        disabled={running}
        className={prominent
          ? 'btn-primary min-h-11 gap-1.5 text-sm'
          : 'flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-pine-700 hover:bg-pine-50'}
        aria-label={`Recrawl ${campName}`}
      >
        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        {running ? 'Crawling…' : prominent ? 'Crawl now' : 'Crawl'}
      </button>
      {note && !error && <span role="status" className="basis-full">{note}</span>}
      {error && <span role="alert" className="text-red-600">{error}</span>}
      {state === 'done' && progress && <span role="status">{progress.proposals} proposals · {progress.errors} errors</span>}
      {logHref && <Link className="underline" href={logHref}>View log</Link>}
    </div>
  );
}
