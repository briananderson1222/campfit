'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCrawl } from '../../use-crawl';
import Link from 'next/link';
import { CheckCircle, Loader2, Telescope, XCircle } from 'lucide-react';

export function FirstCrawlOffer({ providerId }: { providerId: string }) {
  const [dismissed, setDismissed] = useState(false);
  const { state, progress, error: errorMsg, start, logHref } = useCrawl();
  const router = useRouter();
  useEffect(() => {
    if (state === 'done') router.refresh();
  }, [router, state]);
  // Open work counted this offer, so skipping it says so instead of leaving a gap.
  if (dismissed) return <p className="rounded-lg border border-current/15 p-4 text-sm">First crawl skipped for now. The offer returns when you reopen this provider.</p>;
  const runFirstCrawl = () => start(`/api/admin/providers/${providerId}/crawl`, { discover: true });

  return (
    <div className="glass-panel p-5 border-pine-300/60 bg-pine-50/20">
      {state === 'idle' && (
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3">
            <Telescope className="w-5 h-5 text-pine-500 mt-0.5 shrink-0" />
            <div>
              <p className="font-display font-bold text-bark-700">Run a first crawl?</p>
              <p className="text-sm text-bark-400 mt-0.5">
                Discover programs from this provider&apos;s website and add them for review.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={() => setDismissed(true)} className="btn-secondary text-sm">
              Skip for now
            </button>
            <button onClick={runFirstCrawl} className="btn-primary text-sm gap-2">
              <Telescope className="w-3.5 h-3.5" />
              Run first crawl now
            </button>
          </div>
        </div>
      )}

      {logHref && <Link href={logHref} className="text-sm underline">View crawl log</Link>}
      {state === 'running' && (
        <div className="flex items-center gap-3">
          <Loader2 className="w-5 h-5 text-pine-500 animate-spin shrink-0" />
          <p className="text-sm text-bark-600">
            Crawling{progress ? ` — ${progress.processed}/${progress.total || '?'} camps` : '…'}
            {progress && progress.proposals > 0 ? ` · ${progress.proposals} proposals found so far` : ''}
          </p>
        </div>
      )}

      {state === 'done' && (
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <CheckCircle className="w-5 h-5 text-pine-500 shrink-0" />
            <p className="text-sm font-medium text-bark-700">
              {progress?.proposals ?? 0} item{(progress?.proposals ?? 0) !== 1 ? 's' : ''} ready for review · {progress?.errors ?? 0} errors
            </p>
          </div>
          <Link href={`/admin/changes?providerId=${providerId}`} className="btn-primary text-sm">
            Review items →
          </Link>
        </div>
      )}

      {state === 'error' && (
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <XCircle className="w-5 h-5 text-red-400 shrink-0" />
            <p className="text-sm text-red-500">{errorMsg ?? 'Crawl failed'}</p>
          </div>
          <button onClick={runFirstCrawl} className="btn-secondary text-sm">
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
