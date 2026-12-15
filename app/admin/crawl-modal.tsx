'use client';

import { areaName, staffAreas } from '@/lib/communities';
import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { Button, Checkbox, Dialog, Field, Input, Select } from '@kontourai/ui/react';
import { Play } from 'lucide-react';
import type { CrawlPriority, CrawlPreviewCamp } from '@/app/api/admin/crawl/preview/route';
import { useCrawl } from './use-crawl';

type Strategy = Exclude<CrawlPriority, 'stale'> | 'onboard_url';
const strategies: Record<Strategy, string> = {
  ready: 'Ready to crawl', all: 'All eligible websites', missing: 'Missing information',
  coming_soon: 'Registration opening soon', never_crawled: 'Never crawled',
  specific: 'Choose camps by name', onboard_url: 'Discover programs from a website',
};

interface Props {
  communities?: string[];
  retryWithCampIds?: string[];
  forceOpen?: boolean;
  onClose?: () => void;
}

export function CrawlModal({ communities, retryWithCampIds, forceOpen, onClose }: Props) {
  const id = useId();
  const [open, setOpen] = useState(!!forceOpen);
  const [priority, setPriority] = useState<Strategy>(retryWithCampIds?.length ? 'specific' : 'ready');
  const [community, setCommunity] = useState(communities?.[0] ?? '');
  const [limit, setLimit] = useState(10);
  const [query, setQuery] = useState('');
  const [url, setUrl] = useState('');
  const [discover, setDiscover] = useState(false);
  const [selected, setSelected] = useState<CrawlPreviewCamp[]>([]);
  const [retryIds, setRetryIds] = useState(retryWithCampIds);
  const [retryWarning, setRetryWarning] = useState('');
  const [results, setResults] = useState<CrawlPreviewCamp[]>([]);
  const [loading, setLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [setup, setSetup] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const { state, progress, start, reset, error, logHref, reviewHref, outcome } = useCrawl();
  const specific = priority === 'specific';
  const onboarding = priority === 'onboard_url';
  const camps = specific ? selected : results;
  const hasRetry = specific && !!retryIds?.length;

  useEffect(() => {
    if (!open || state !== 'idle') return;
    const controller = new AbortController();
    setSetup(null);
    void fetch('/api/admin/crawl/models', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { readiness } = await response.json();
        if (!controller.signal.aborted) setSetup(readiness?.ready ? '' : readiness?.message || 'Could not verify crawl setup.');
      })
      .catch(() => {
        if (!controller.signal.aborted) setSetup('Could not verify crawl setup. Check your connection.');
      });
    return () => controller.abort();
  }, [open, state, revision]);

  useEffect(() => {
    if (!open || state !== 'idle') return;
    setResults([]);
    setPreviewError('');
    setLoading(false);
    if (priority === 'onboard_url' || (priority === 'specific' && !query.trim() && !retryIds?.length)) return;
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({ priority, limit: String(limit) });
    if (community && !retryIds?.length) params.set('community', community);
    if (priority === 'specific') {
      if (retryIds?.length) params.set('ids', retryIds.join(','));
      else params.set('q', query.trim());
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/crawl/preview?${params}`, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.camps)) throw new Error();
        if (controller.signal.aborted) return;
        setResults(data.camps);
        if (priority === 'specific' && retryIds?.length) {
          setSelected(data.camps);
          setRetryIds(undefined);
          if (communities && data.camps.length) setCommunity(data.camps[0].communitySlug);
          if (data.camps.length !== retryIds.length) setRetryWarning('Some camps are no longer available. Check the selection before retrying.');
        }
      } catch {
        if (!controller.signal.aborted) setPreviewError('Could not load camps. Refresh the preview to try again.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, priority === 'specific' && !retryIds?.length ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, state, priority, query, community, communities, limit, retryIds, revision]);

  function close() {
    setSetup(null);
    setOpen(false);
    if (state !== 'running') reset();
    onClose?.();
  }

  function run() {
    if (onboarding) {
      void start('/api/admin/crawl/onboard-url', { url: url.trim(), communitySlug: community });
    } else {
      void start('/api/admin/crawl/start', { campIds: camps.map(c => c.id), discover, dueOnly: priority === 'ready' });
    }
  }

  function toggle(camp: CrawlPreviewCamp) {
    setSelected(prev => prev.some(c => c.id === camp.id) ? prev.filter(c => c.id !== camp.id) : [...prev, camp]);
  }

  return (
    <>
      {!forceOpen && (
        <button onClick={() => setOpen(true)} className="btn-primary gap-2">
          <Play className="w-4 h-4" />{state === 'running' ? 'Crawl progress' : 'Run crawl'}
        </button>
      )}
      {open && (
        <Dialog open onClose={close} title={retryWithCampIds?.length ? 'Retry crawl' : 'Run crawl'}
          actions={state === 'idle' ? <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" disabled={setup !== '' || (onboarding ? !url.trim() || !community : loading || !camps.length)}
              onClick={run}>
              {onboarding ? 'Discover programs' : `Crawl ${camps.length} camp${camps.length === 1 ? '' : 's'}`}
            </Button>
          </> : <>
            {logHref && <Link onClick={close} href={logHref} className="text-sm underline">View crawl log</Link>}
            {state !== 'running' && <Button onClick={reset}>Configure another</Button>}
            {state === 'done' && !!progress?.proposals && reviewHref && <Link href={reviewHref} className="btn-primary text-sm">Review changes</Link>}
          </>}>
          {state === 'idle' ? (
            <div className="space-y-4 text-sm">
              {setup === null && <p role="status">Checking crawl setup…</p>}
              {setup && (
                <div role="alert" className="rounded-lg border border-amber-500/50 p-3">
                  <p className="font-semibold">Manual crawl unavailable</p>
                  <p className="mt-1">{setup}</p>
                  <div className="mt-2 flex flex-wrap gap-4">
                    <button type="button" className="underline" onClick={() => setRevision(v => v + 1)}>Check again</button>
                    <Link className="underline" onClick={close} href="/admin/crawls/coverage">Refresh queue</Link>
                  </div>
                </div>
              )}
              <Field label="What should we check?" htmlFor={id + '-strategy'}>
                <Select id={id + '-strategy'} value={priority} onChange={e => { setPriority(e.target.value as Strategy); setRetryIds(undefined); setRetryWarning(''); }}>
                  {Object.entries(strategies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Community" htmlFor={id + '-scope'}>
                  <Select id={id + '-scope'} value={community} onChange={e => {
                    setCommunity(e.target.value); setResults([]); setSelected([]); setRetryIds(undefined); setRetryWarning('');
                  }}>
                    {!communities && <option value="">{onboarding ? 'Choose a community' : 'All communities'}</option>}
                    {(communities ?? staffAreas()).map(slug => <option key={slug} value={slug}>{areaName(slug)}</option>)}
                  </Select>
                </Field>

              {onboarding ? (
                <Field label="Program listing URL" htmlFor={id + '-url'} hint="We’ll add new programs and crawl them for review.">
                  <Input id={id + '-url'} type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.org/camps" />
                </Field>
              ) : <>
                {specific ? <>
                  <Field label="Search camps" htmlFor={id + '-search'}>
                    <Input id={id + '-search'} type="search" disabled={hasRetry && loading} value={query}
                      onChange={e => { setQuery(e.target.value); setRetryIds(undefined); }} />
                  </Field>
                  {retryWarning && <p role="alert">{retryWarning}</p>}
                  {!!selected.length && <div className="flex flex-wrap gap-2" aria-label="Selected camps">
                    {selected.map(c => <button key={c.id} onClick={() => toggle(c)} aria-label={`Remove ${c.name}`}
                      className="bg-pine-50 text-pine-700 rounded-lg px-2 py-1">{c.name} ×</button>)}
                  </div>}
                </> : (
                  <Field label="Batch size" htmlFor={id + '-limit'}>
                    <Select id={id + '-limit'} value={limit} onChange={e => setLimit(Number(e.target.value))}>
                      {[5, 10, 20, 50].map(n => <option key={n}>{n}</option>)}
                    </Select>
                  </Field>
                )}
                {priority === 'ready' && <p>Registration openings from yesterday through the next two days come first, then the oldest checks. Skips unnamed camps, pending reviews and recent attempts unless the website changed.</p>}
                {camps.some(c => c.pendingReview) && <p className="text-amber-800" role="status">New proposals can replace pending changes. Saved decisions and partial approvals are protected. <Link className="underline" href="/admin/review">Review them first</Link></p>}
                <div className="flex justify-between">
                  <strong>{specific ? 'Search results' : 'Camps to check'}</strong>
                  <button className="underline" disabled={loading} onClick={() => setRevision(r => r + 1)}>Refresh preview</button>
                </div>
                {previewError && <p role="alert" className="text-red-600">{previewError}</p>}
                {loading ? <p role="status">Loading camps…</p> : results.length ? (
                  <ul className="max-h-56 overflow-y-auto divide-y divide-cream-300">
                    {results.map(camp => <li key={camp.id} className="py-2">
                      {camp.openingSoon && <p className="font-semibold">{camp.openingDue?'Check after opening':'Registration date'} · {camp.openingSoon}</p>}
                      {specific ? <Checkbox checked={selected.some(c => c.id === camp.id)} onChange={() => toggle(camp)}
                        label={`${camp.name} · ${camp.communitySlug}`} /> : <>{camp.name} · {camp.communitySlug}</>}
                      {!!camp.missingFields?.length && <p className="text-sm">Missing {camp.missingFields.join(', ')}</p>}
                      <p className="mt-0.5 break-words text-xs text-bark-500">
                        {camp.websiteUrl?.replace(/^https?:\/\//i, '').split(/[?#]/)[0]}
                        {' · '}{camp.lastCrawledAt ? 'Crawled ' + new Date(camp.lastCrawledAt).toLocaleDateString() : 'No completed crawl'}
                        {camp.lastCrawlAttemptAt && (!camp.lastCrawledAt || new Date(camp.lastCrawlAttemptAt) > new Date(camp.lastCrawledAt)) &&
                          ' · Last attempt ' + new Date(camp.lastCrawlAttemptAt).toLocaleDateString()}
                        {camp.pendingReview && ' · Pending review'}
                      </p>
                    </li>)}
                  </ul>
                ) : !previewError && (!specific || query.trim()) && <p>{priority === 'ready' ? 'Nothing is due. Choose another filter for a manual check.' : 'No matching camps with a valid website.'}</p>}
                <Checkbox checked={discover} onChange={e => setDiscover(e.target.checked)} label="Also discover and add new programs from listing pages" />
              </>}
            </div>
          ) : (
            <div role="status" className="space-y-2">
              <strong>{state === 'running' ? 'Crawl in progress…' : state === 'done' ? (progress?.errors ? 'Finished with errors' : 'Complete') : error}</strong>
              {outcome && <p>{outcome.created} programs added · {outcome.skipped} already listed{outcome.providerCreated && ' · New provider created'}</p>}
              {!!outcome?.skipped && <p className="text-sm">{outcome.skippedNames.join(', ')}</p>}
              {progress && <p>{progress.processed} of {progress.total} camps · {progress.proposals} proposals · {progress.errors} errors</p>}
              {state === 'running' && logHref && <p>You can close this window and follow progress in the crawl monitor.</p>}
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
