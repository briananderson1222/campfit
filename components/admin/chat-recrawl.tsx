'use client';

import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useCrawl } from '@/app/admin/use-crawl';

type Crawl = ReturnType<typeof useCrawl>;
type Target = { proposalId: string; element: HTMLElement; cancel: () => void };

// The review owns its active crawl and its current, server-checked Survey version.
// A model request can only provide a place to display these controls.
export const ReviewCrawlTarget = createContext<Target | null>(null);

export function ReviewRecrawl({
  proposalId, name, crawl, blocked, start, revision,
}: {
  proposalId: string;
  name: string;
  crawl: Crawl;
  blocked: boolean;
  start: () => void;
  revision: string;
}) {
  const target = useContext(ReviewCrawlTarget);
  if (!target || target.proposalId !== proposalId) return null;
  return createPortal(
    <Recrawl name={name} crawl={crawl} blocked={blocked} start={start} revision={revision} cancel={target.cancel} />,
    target.element,
  );
}

export function CampRecrawl({ campId, name, cancel }: { campId: string; name: string; cancel: () => void }) {
  const crawl = useCrawl();
  return <Recrawl name={name} crawl={crawl} blocked={false} cancel={cancel}
    start={() => void crawl.start('/api/admin/camps/' + encodeURIComponent(campId) + '/crawl')} />;
}

function Recrawl({ name, crawl, blocked, start, revision, cancel }: {
  name: string;
  crawl: Crawl;
  blocked: boolean;
  start: () => void;
  revision?: string;
  cancel: () => void;
}) {
  const [initial] = useState(revision);
  const [started, setStarted] = useState(false);
  const submitted = useRef(false);
  const stale = initial !== revision;
  const { progress, state, error, reviewHref, logHref, note } = crawl;
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // The review renders into the thread after the reply has already scrolled.
    // Keep the controls visible without scrolling the page underneath the panel.
    const log = section.current?.closest('[role="log"]');
    if (!log || !section.current) return;
    const card = section.current;
    let pinned = true;
    const onScroll = () => { pinned = log.scrollHeight - log.scrollTop - log.clientHeight <= 2; };
    const show = () => {
      if (pinned && card.getBoundingClientRect().bottom > log.getBoundingClientRect().bottom) {
        log.scrollTop = log.scrollHeight;
      }
    };
    show();
    const resize = new ResizeObserver(show);
    resize.observe(log);
    resize.observe(card);
    log.addEventListener('scroll', onScroll);
    return () => {
      resize.disconnect();
      log.removeEventListener('scroll', onScroll);
    };
  }, [started, state, reviewHref, logHref]);
  if (!started) return (
    <section ref={section} className="space-y-2" aria-label="Confirm recrawl">
      <h3 className="font-semibold">Recrawl {name}?</h3>
      <p>The crawler will check the saved website using its configured model. Charges may apply.</p>
      <p>{revision
        ? 'A complete new proposal can replace pending choices and drafts. Applied changes stay. A failed or empty crawl keeps this review open.'
        : 'New suggestions go to review and may replace an untouched proposal. Saved review work is protected.'}</p>
      {stale && <p role="alert">The review changed. Ask again to use the latest decisions.</p>}
      {blocked && !stale && <p role="status">Finish the current review action or reload before starting another crawl.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-11 text-sm" disabled={blocked || stale}
          onClick={() => {
            if (submitted.current || blocked || stale) return;
            submitted.current = true;
            setStarted(true);
            start();
          }}>Start recrawl</button>
        <button type="button" className="btn-secondary min-h-11 text-sm" onClick={cancel}>Cancel</button>
      </div>
    </section>
  );
  return (
    <section ref={section} aria-label="Recrawl result" className="space-y-1">
      <p role={error ? 'alert' : 'status'}>{error || (state !== 'done'
        ? 'Checking the website for ' + name + '…'
        : progress?.preserved ? 'The crawl finished. The existing review was protected.'
        : progress?.proposals ? 'The crawl created a new proposal. Check the suggestions before applying them.'
        : progress?.errors ? 'The crawl finished with errors. No new proposal was created.'
        : 'The crawl finished without a new proposal.')}</p>
      {note && !error && state === 'running' && <p role="status">{note}</p>}
      {logHref && <Link prefetch={false} href={logHref} className="mr-3 inline-block py-2 underline">View crawl log</Link>}
      {reviewHref && !!progress?.proposals && <Link prefetch={false} href={reviewHref} className="inline-block py-2 underline">Open new suggestions</Link>}
    </section>
  );
}
