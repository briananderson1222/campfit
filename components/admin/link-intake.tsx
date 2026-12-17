'use client';

import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import Link from 'next/link';
import { CircleAlert, CircleCheck, Clock, Image as ImageIcon, LoaderCircle } from 'lucide-react';
import { areaName, staffAreas } from '@/lib/communities';
import { extractLinks, MAX_INTAKE_LINKS } from '@/lib/admin/link-text';
import { checkScreenshot, OcrCancelled, readScreenshotText, ScreenshotProblem, type OcrJob } from '@/lib/admin/screenshot-ocr';
import { scoreIntake, type IntakeCampState, type IntakeRow } from '@/lib/admin/link-intake-report';
import { cn } from '@/lib/utils';
import { useLinkIntake, type LinkResult } from './use-link-intake';

const CAMP_STATE: Record<IntakeCampState, string> = {
  review: 'Details ready for review',
  read: 'Read. Nothing new to review',
  failed: 'First crawl failed',
  waiting: 'Crawling…',
};

function host(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '') + (parsed.pathname === '/' ? '' : parsed.pathname);
  } catch {
    return url;
  }
}

/** A sentence a person can act on: what the batch did and what is left. */
export function intakeSummary(results: Pick<LinkResult, 'state' | 'created'>[], rows: Pick<IntakeRow, 'status' | 'camps'>[]) {
  const count = (state: LinkResult['state']) => results.filter(result => result.state === state).length;
  const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const drafted = results.reduce((sum, result) => sum + result.created.length, 0);
  const parts = [
    count('added') && `${plural(count('added'), 'link')} added ${plural(drafted, 'camp')}`,
    count('listed') && `${count('listed')} already listed`,
    count('queued') && `${count('queued')} saved for the browser crawler`,
    count('failed') && `${count('failed')} could not be read`,
  ].filter(Boolean);
  const score = scoreIntake(rows);
  const crawl = score.camps ? [
    score.review && `${score.review} ready for review`,
    score.read && `${score.read} read with nothing new`,
    score.campFailed && `${score.campFailed} failed their first crawl`,
    score.waiting && `${score.waiting} still crawling`,
  ].filter(Boolean) : [];
  return {
    links: `${plural(results.length, 'link')}: ${parts.join(', ') || 'nothing read yet'}.`,
    crawl: crawl.length ? `First crawl of the new camps: ${crawl.join(', ')}.` : '',
  };
}

function ResultRow({ result, row, onFollow }: { result: LinkResult; row?: IntakeRow; onFollow?: () => void }) {
  const icon = result.state === 'reading' ? <LoaderCircle size={16} aria-hidden className="motion-safe:animate-spin" />
    : result.state === 'waiting' ? <Clock size={16} aria-hidden className="text-bark-400" />
    : result.state === 'failed' ? <CircleAlert size={16} aria-hidden className="text-terracotta-600" />
    : result.state === 'queued' ? <Clock size={16} aria-hidden className="text-amber-700" />
    : <CircleCheck size={16} aria-hidden className="text-pine-600" />;
  const states = new Map(row?.camps.map(camp => [camp.id, camp]) ?? []);
  return (
    <li className="min-w-0 space-y-1 py-2.5">
      <p className="flex min-w-0 items-start gap-2 font-semibold">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{host(result.url)}</span>
      </p>
      <div className="space-y-1 pl-6 text-sm">
        {result.state === 'waiting' && <p className="text-bark-500">Waiting its turn.</p>}
        {result.state === 'reading' && <p className="text-bark-500">Reading the page…</p>}
        {(result.state === 'failed' || result.state === 'queued') && <p>{result.message}</p>}
        {result.providerId && (
          <p>
            <Link href={`/admin/providers/${result.providerId}`} prefetch={false} onClick={onFollow} className="underline">
              {result.providerName || 'Provider'}
            </Link>
            {result.providerCreated ? ' · new provider, check its name and details' : ' · existing provider'}
            {result.pageKind === 'camp' && ' · read as one camp'}
          </p>
        )}
        {!!result.created.length && (
          <ul className="space-y-0.5">
            {result.created.map(camp => {
              const state = states.get(camp.id);
              return (
                <li key={camp.id}>
                  <span className="font-semibold">New draft:</span>{' '}
                  <Link href={`/admin/camps/${camp.id}`} prefetch={false} onClick={onFollow} className="underline">{camp.name}</Link>
                  {state && <>
                    {' · '}
                    {state.state === 'review' && state.proposal
                      ? <Link href={`/admin/review/${state.proposal}`} prefetch={false} onClick={onFollow} className="underline">{CAMP_STATE.review}</Link>
                      : <span className={state.state === 'failed' ? 'text-terracotta-600' : undefined}>{CAMP_STATE[state.state]}</span>}
                  </>}
                </li>
              );
            })}
          </ul>
        )}
        {!!result.skipped.length && (
          <p>
            Already listed:{' '}
            {result.skipped.map((camp, index) => (
              <span key={camp.name + index}>
                {index > 0 && ', '}
                {camp.campId
                  ? <Link href={`/admin/camps/${camp.campId}`} prefetch={false} onClick={onFollow} className="underline">{camp.listedAs || camp.name}</Link>
                  : camp.name}
              </span>
            ))}
          </p>
        )}
        {result.incomplete && <p className="text-amber-800">Part of this page could not be read, so some camps may be missing.</p>}
      </div>
    </li>
  );
}

/**
 * Hand over links and let CampFit do the rest: find the camps on each page,
 * draft them under the right provider with their own page to crawl, and start
 * each first crawl. Paste anything, or a screenshot. Used by the crawl dialog
 * and by Ask CampFit, so both run the same intake.
 */
export function LinkIntake({ communities, initialText = '', initialFile, autoStart = false, compact = false, disabled, onFollow, onDone }: {
  /** A moderator's communities. Site admins choose from every community. */
  communities?: string[];
  initialText?: string;
  /** A pasted screenshot to read as soon as the panel opens. */
  initialFile?: Blob;
  autoStart?: boolean;
  compact?: boolean;
  /** Why links cannot be read right now, for example a crawl setup problem. */
  disabled?: string;
  onFollow?: () => void;
  onDone?: (summary: string) => void;
}) {
  const id = useId();
  const areas = communities ?? staffAreas();
  const [text, setText] = useState(initialText);
  const [community, setCommunity] = useState(areas.length === 1 || areas.includes('denver') ? (areas.length === 1 ? areas[0] : 'denver') : '');
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const job = useRef<OcrJob | null>(null);
  const taken = useRef<Blob | null>(null);
  const announced = useRef(false);
  const { results, running, recent, start, stop, reset } = useLinkIntake();
  const found = useMemo(() => extractLinks(text), [text]);
  const started = results.length > 0;

  async function readScreenshot(file: Blob) {
    job.current?.cancel();
    setProblem('');
    setReading('Opening the screenshot…');
    try {
      const checked = await checkScreenshot(file);
      const current = readScreenshotText(checked, progress =>
        setReading(`${progress.stage === 'reading' ? 'Reading text' : 'Loading the reader'}… ${Math.round(progress.progress * 100)}%`));
      job.current = current;
      const read = await current.result;
      const links = extractLinks(read).links;
      if (!links.length) setProblem('No links were found in this screenshot. Paste them as text instead.');
      else setText(existing => [existing.trim(), ...links].filter(Boolean).join('\n'));
    } catch (error) {
      if (error instanceof OcrCancelled) return;
      setProblem(error instanceof ScreenshotProblem ? error.message : 'This screenshot could not be read. Paste the links as text instead.');
    } finally {
      job.current = null;
      setReading(null);
    }
  }

  useEffect(() => {
    if (initialFile && taken.current !== initialFile) {
      taken.current = initialFile;
      void readScreenshot(initialFile);
    }
    return () => job.current?.cancel();
  }, [initialFile]);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const image = [...event.clipboardData.files].find(file => file.type.startsWith('image/'));
    if (!image) return;
    event.preventDefault();
    void readScreenshot(image);
  }

  const mine = useMemo(() => {
    // The newest record for each link in this batch carries its camps' crawl state.
    const byUrl = new Map<string, IntakeRow>();
    for (const row of recent?.links ?? []) if (!byUrl.has(row.url)) byUrl.set(row.url, row);
    return results.map(result => byUrl.get(result.url)).filter((row): row is IntakeRow => !!row);
  }, [recent, results]);
  const summary = intakeSummary(results, mine);

  useEffect(() => {
    if (autoStart && !started && !running && found.links.length && community && !disabled) void start(found.links, community);
    // Start once, with what the panel opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!started || running || announced.current) return;
    announced.current = true;
    onDone?.(summary.links);
  }, [started, running, summary.links, onDone]);

  if (started) {
    return (
      <div className="min-w-0 space-y-2 text-sm">
        <p role="status" className="font-semibold">
          {running ? `Reading ${results.length} ${results.length === 1 ? 'link' : 'links'}, one at a time…` : summary.links}
        </p>
        {!running && summary.crawl && <p role="status">{summary.crawl}</p>}
        <ol className={cn('divide-y divide-cream-300', !compact && 'max-h-[26rem] overflow-y-auto')}>
          {results.map(result => (
            <ResultRow key={result.url} result={result} row={mine.find(row => row.url === result.url)} onFollow={onFollow} />
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {running
            ? <button type="button" className="min-h-11 font-semibold underline" onClick={stop}>Stop after this link</button>
            : <>
              <button type="button" className="min-h-11 font-semibold underline" onClick={() => { announced.current = false; reset(); }}>Add more links</button>
              <Link href="/admin/review" prefetch={false} onClick={onFollow} className="inline-flex min-h-11 items-center underline">Review proposed details</Link>
              <Link href="/admin/directory?tab=drafts" prefetch={false} onClick={onFollow} className="inline-flex min-h-11 items-center underline">Camp drafts</Link>
            </>}
        </div>
        {!running && <p className="text-xs text-bark-500">New camps are drafts. Nothing is public until you review and publish it.</p>}
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-3 text-sm">
      <div className="space-y-1">
        <label htmlFor={id + '-links'} className="font-semibold">Camp links</label>
        <textarea
          id={id + '-links'}
          value={text}
          rows={compact ? 4 : 6}
          onChange={event => setText(event.target.value)}
          onPaste={onPaste}
          placeholder={'Paste links, an email, or a screenshot of one.\nhttps://example.org/summer-camps'}
          className="max-h-60 w-full rounded-xl border border-cream-400/60 bg-white px-3 py-2 text-bark-700 placeholder:text-bark-400 focus:border-pine-400 focus:outline-none focus:ring-2 focus:ring-pine-300/50"
        />
        <p className="text-xs text-bark-500">
          Any text works. CampFit picks out the links, finds the camps on each page and drafts them for review.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold underline">
          <ImageIcon size={16} aria-hidden /> Read a screenshot
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
            onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void readScreenshot(file); }} />
        </label>
        {reading && <span role="status" className="text-bark-500">{reading}</span>}
      </div>
      {problem && <p role="alert" className="text-terracotta-600">{problem}</p>}
      {!!found.links.length && (
        <div>
          <p className="font-semibold">{found.links.length} {found.links.length === 1 ? 'link' : 'links'} found</p>
          <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto text-xs text-bark-500">
            {found.links.map(link => <li key={link} className="[overflow-wrap:anywhere]">{host(link)}</li>)}
          </ul>
          {found.more > 0 && <p className="mt-1 text-amber-800">Only the first {MAX_INTAKE_LINKS} are read at a time. {found.more} more will be left out.</p>}
        </div>
      )}
      <div className="space-y-1">
        <label htmlFor={id + '-area'} className="font-semibold">Community</label>
        <select id={id + '-area'} value={community} onChange={event => setCommunity(event.target.value)}
          className="min-h-11 w-full rounded-xl border border-cream-400/60 bg-white px-3 text-bark-700">
          {areas.length !== 1 && <option value="">Choose a community</option>}
          {areas.map(slug => <option key={slug} value={slug}>{areaName(slug)}</option>)}
        </select>
      </div>
      {disabled && <p role="alert" className="text-amber-800">{disabled}</p>}
      <button type="button" className="btn-primary min-h-11 px-4 disabled:cursor-not-allowed disabled:opacity-60"
        disabled={!found.links.length || !community || !!disabled || !!reading}
        onClick={() => void start(found.links, community)}>
        {found.links.length > 1 ? `Add camps from ${found.links.length} links` : 'Add camps from this link'}
      </button>
    </div>
  );
}
