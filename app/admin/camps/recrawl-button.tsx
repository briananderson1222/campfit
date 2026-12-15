'use client';

import { Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCrawl } from '../use-crawl';

export function RecrawlButton({ campId, campName }: { campId: string; campName: string }) {
  const { state, start, progress, error, logHref } = useCrawl();
  const running = state === 'running';
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <button
        onClick={() => start(`/api/admin/camps/${campId}/crawl`)}
        disabled={running}
        className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-pine-700 hover:bg-pine-50"
        aria-label={`Recrawl ${campName}`}
      >
        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        {running ? 'Crawling…' : 'Crawl'}
      </button>
      {error && <span role="alert" className="text-red-600">{error}</span>}
      {state === 'done' && progress && <span role="status">{progress.proposals} proposals · {progress.errors} errors</span>}
      {logHref && <Link className="underline" href={logHref}>View log</Link>}
    </div>
  );
}
