'use client';

import {
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Clock,
  ExternalLink,
  EyeOff,
  PanelsTopLeft,
  Pencil,
  Search,
  RefreshCw,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import type { SourceReview } from '@/lib/admin/source-decisions';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { formatCampDate, sessionDateRange } from '@/lib/date-format';
import { retryCrawl } from '@/components/admin/retry-crawl';
import { useHydrated } from '@/lib/use-hydrated';

const choices = [
  {
    key: 'checked',
    label: 'Listing is correct',
    hint: 'Record a source check',
    icon: CircleCheck,
    title: 'Confirm this listing',
    submit: 'Confirm and continue',
  },
  {
    key: 'corrected',
    label: 'Details changed',
    hint: 'Edit dates, name, link or heading',
    icon: Pencil,
    title: 'Edit camp',
    submit: 'Save and continue',
  },
  {
    key: 'later',
    label: 'Check later',
    hint: 'Schedule another look',
    icon: Clock,
    title: 'When should we check again?',
    submit: 'Schedule check',
  },
  {
    key: 'hidden',
    label: 'No longer offered',
    hint: 'Return to drafts',
    icon: EyeOff,
    title: 'Return this camp to drafts?',
    submit: 'Return to drafts',
  },
] as const;
const link = 'inline-flex items-center min-h-11 gap-1.5 text-pine-700 font-semibold hover:underline';
const input = 'input-field mt-1 text-base font-normal';
const eyebrow = 'flex items-center gap-1.5 text-bark-500 font-medium text-xs';
const heading = 'font-display text-lg font-bold leading-tight';

export function ReviewCard({
  camp,
  next,
  children,
}: {
  camp: SourceReview | null;
  next: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  return (
    <>
      <div role="status" className="text-pine-700 font-semibold text-sm [overflow-wrap:anywhere]">
        {message}
      </div>
      {camp ? (
        <Review
          key={camp.version}
          camp={camp}
          pending={pending}
          done={(result) => {
            setMessage(camp.name + ' · ' + result);
            startTransition(() => {
              router.replace(next);
              router.refresh();
            });
          }}
        />
      ) : (
        children || (
          <section className="glass-panel p-6 text-center">
            <CircleCheck className="mx-auto mb-3 text-pine-600" size={32} />
            <h2 className={heading}>No source checks due</h2>
          </section>
        )
      )}
    </>
  );
}

function Review({
  camp,
  done,
  pending,
}: {
  camp: SourceReview;
  done: (message: string) => void;
  pending: boolean;
}) {
  const [choice, setChoice] = useState<(typeof choices)[number]>();
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState('');
  const [retrying, setRetrying] = useState(false);
  async function recrawl(mode: 'dates' | 'full') {
    if (!camp.websiteUrl || retrying || retry) return;
    setRetrying(true);
    setError('');
    try {
      setRetry(await retryCrawl(camp.id, camp.run, camp.websiteUrl, mode));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start a crawl.');
    } finally {
      setRetrying(false);
    }
  }
  const ready = useHydrated();
  const busy = saving || pending || retrying;
  const focus = useRef<HTMLHeadingElement>(null);
  const website = safeExternalHref(camp.websiteUrl);
  const edit = '/admin/camps/' + encodeURIComponent(camp.id) + '?from=follow-up';
  const mode = choice?.key;
  const first = camp.dates[0];
  function select(c?: (typeof choices)[number]) {
    setError('');
    setChoice(c);
    requestAnimationFrame(() => focus.current?.focus());
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !mode) return;
    const data = new FormData(e.currentTarget);
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/admin/source-decisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: camp.id,
          version: camp.version,
          outcome: mode,
          confirmed: data.has('confirmed'),
          delay: Number(data.get('delay')),
          name: data.get('name'),
          websiteUrl: data.get('websiteUrl'),
          ...(mode === 'corrected' ? { heading: data.get('heading') } : {}),
          note: data.get('note'),
        }),
      });
      const result = await res.json();
      if (!res.ok || !result.message) {
        setError(result.error || 'Could not save. Check your connection and try again.');
        setStale(res.status === 409);
        setSaving(false);
        return;
      }
      done(result.message);
    } catch {
      setSaving(false);
      setError('Could not confirm the save. Reload to check the review history.');
    }
  }
  return (
    <article className="glass-panel p-3 sm:p-5 text-sm [overflow-wrap:anywhere]">
      {!choice ? (
        <>
          {error && (
            <p role="alert" className="mb-3 text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
          <div className="flex items-start gap-2 sm:gap-3 mb-3 sm:mb-4">
            <div className="rounded-xl bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200 p-2">
              <Search size={20} />
            </div>
            <div>
              <h3 className={heading} tabIndex={-1} ref={focus}>
                {camp.finding.title}
              </h3>
              <p className="mt-1 text-bark-500">
                {camp.finding.detail}{' '}
                {camp.finding.label === 'No name match' && 'Check for a rename before hiding it.'}
              </p>
              {camp.heading && <p className="mt-1 text-bark-500">Saved page heading · {camp.heading}</p>}
              {camp.reminder && <p className="mt-2 font-semibold">Last note · {camp.reminder}</p>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:gap-5 py-2 sm:py-3 border-y border-current/15 text-xs sm:text-sm">
            <section className="min-w-0 flex flex-col items-start">
              <h4 className={eyebrow}>
                <CalendarDays size={15} />
                CampFit listing
              </h4>
              <strong className="mt-1 text-sm sm:text-base">
                {first ? sessionDateRange(...first) : camp.year + ' dates pending'}
              </strong>
              {camp.dates.length > 1 && (
                <details>
                  <summary className="cursor-pointer py-2 text-pine-700">
                    All {camp.dates.length} sessions
                  </summary>
                  {camp.dates.map((range, i) => (
                    <p key={i}>{sessionDateRange(...range)}</p>
                  ))}
                </details>
              )}
              <p className="mb-1 text-bark-500">
                {camp.ages} · {camp.price}
              </p>
              <Link className={link + ' mt-auto'} href={edit}>
                <Pencil size={14} /> Edit camp
              </Link>
            </section>
            <section className="min-w-0 flex flex-col items-start border-l border-current/15 pl-2 sm:pl-5">
              <h4 className={eyebrow}>
                <PanelsTopLeft size={15} />
                Provider page
              </h4>
              <strong className="mt-1 text-sm sm:text-base">{camp.finding.label}</strong>
              <p className="mb-1 text-bark-500">Crawl · {formatCampDate(camp.attempted)}</p>
              {camp.scheduleLinks.map(({ label, url }) => (
                <a key={url} className={link} href={url} target="_blank" rel="noopener noreferrer">
                  {label}{url.endsWith('.pdf') ? ' (PDF)' : ''} <ExternalLink size={14} />
                </a>
              ))}
              {website ? (
                <a className={link + ' mt-auto'} href={website} target="_blank" rel="noopener noreferrer">
                  Open provider <ExternalLink size={14} />
                </a>
              ) : (
                <button className={link + ' mt-auto'} disabled={!ready} onClick={() => select(choices[1])}>
                  Fix link
                </button>
              )}
            </section>
          </div>
          <h3 className="font-semibold mt-4 mb-2">What did you find?</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {choices.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => select(item)}
                disabled={!ready || busy}
                className="flex items-center gap-3 px-3 py-2 sm:py-3 text-left rounded-xl border border-current/15 bg-pine-50 dark:bg-pine-400/10 hover:border-pine-500 hover:bg-pine-100 dark:hover:bg-pine-400/20 transition-colors"
              >
                <item.icon
                  size={20}
                  className={item.key === 'hidden' ? 'text-red-700 dark:text-red-300' : 'text-pine-700'}
                />
                <span className="font-semibold">
                  {item.label}
                  <span className="block text-xs font-normal text-bark-500">{item.hint}</span>
                </span>
                <ChevronRight size={16} className="ml-auto text-bark-500" />
              </button>
            ))}
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <h3 className={heading} tabIndex={-1} ref={focus}>
            {choice.title}
          </h3>
          <fieldset disabled={busy} className="min-w-0 space-y-4 mt-3">
            {mode === 'later' && (
              <>
                <p>The listing stays public. It returns here if the question is still open.</p>
                <label className="block font-semibold">
                  Review again in
                  <select name="delay" defaultValue="14" className={input}>
                    <option value="7">1 week</option>
                    <option value="14">2 weeks</option>
                    <option value="30">30 days</option>
                  </select>
                </label>
              </>
            )}
            {mode === 'corrected' && (
              <>
                <label className="block font-semibold">
                  Program name
                  <input name="name" className={input} required defaultValue={camp.name} />
                </label>
                <label className="block font-semibold">
                  Provider link
                  <input
                    type="url"
                    name="websiteUrl"
                    className={input}
                    required
                    defaultValue={camp.websiteUrl ?? ''}
                  />
                </label>
                <div>
                  <label className="block font-semibold">
                    Heading on the provider’s page (optional)
                    <input
                      name="heading"
                      className={input}
                      maxLength={120}
                      defaultValue={camp.heading ?? ''}
                      aria-describedby="heading-help"
                    />
                  </label>
                  <p id="heading-help" className="mt-1 text-xs text-bark-500">
                    Use this when the page lists several programs and calls this one something else.
                    Copy the heading exactly. Families still see the name above.
                  </p>
                </div>
                <div className="border-y border-current/15 py-2">
                  <p>Edit other fields in the camp editor, then return to confirm.</p>
                  <div className="flex gap-x-5 flex-wrap">
                    {[
                      ['schedules', 'Session dates'],
                      ['eligibility', 'Ages'],
                      ['pricing', 'Fees'],
                    ].map(([anchor, title]) => (
                      <Link className={link} key={anchor} href={edit + '#' + anchor}>
                        {title}
                        <ChevronRight size={14} />
                      </Link>
                    ))}
                  </div>
                </div>
              </>
            )}
            {mode === 'checked' && (
              <p>This records your source check. The public verification badge stays unchanged.</p>
            )}
            {mode === 'hidden' && (
              <p>
                This removes the public listing. A missing name or broken link alone doesn’t establish
                closure.
              </p>
            )}
            {(mode === 'hidden' || mode === 'later') && (
              <label className="block font-semibold">
                {mode === 'hidden'
                  ? 'What confirmed it was discontinued?'
                  : 'What should we check? (optional)'}
                <textarea
                  rows={3}
                  maxLength={500}
                  className={input}
                  name="note"
                  required={mode === 'hidden'}
                />
              </label>
            )}
            {(mode === 'hidden' || mode === 'checked') && (
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  required
                  name="confirmed"
                  type="checkbox"
                  className="size-5 shrink-0 accent-pine-600"
                />
                {mode === 'hidden'
                  ? 'The provider confirmed this camp is no longer offered.'
                  : 'I checked the program, location and season on the provider’s site.'}
              </label>
            )}
            {error && (
              <div role="alert" className="text-red-700 dark:text-red-300">
                {error}{' '}
                {stale && (
                  <button type="button" className="underline" onClick={() => location.reload()}>
                    Reload review
                  </button>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              <button
                className={
                  mode === 'hidden'
                    ? 'rounded-xl border border-current px-4 py-3 font-semibold text-red-700 dark:text-red-300'
                    : 'btn-primary'
                }
                disabled={stale}
              >
                {busy ? 'Saving…' : choice.submit}
              </button>
              <button type="button" className={link} onClick={() => select()}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <footer className="flex flex-wrap gap-x-4 items-center justify-between mt-2 text-xs text-bark-500">
        <Link
          className={link}
          prefetch={false}
          href={'/admin/crawls/diagnostics?campId=' + encodeURIComponent(camp.id)}
        >
          View diagnostics
        </Link>
        {!choice &&
          camp.canRetry &&
          (retry ? (
            <Link className={link} href={'/admin/crawls?runId=' + encodeURIComponent(retry)}>
              Follow retry <ChevronRight size={14} />
            </Link>
          ) : (
            <div className="flex flex-wrap gap-x-4">
              {camp.canCheckDates && (
                <button type="button" className={link} onClick={() => recrawl('dates')} disabled={!ready || busy}>
                  <CalendarDays size={14} /> Check dates without AI
                </button>
              )}
              <button type="button" className={link} onClick={() => recrawl('full')} disabled={!ready || busy}>
                <RefreshCw size={14} /> {retrying ? 'Starting…' : camp.canCheckDates ? 'Full recrawl' : 'Recrawl now'}
              </button>
            </div>
          ))}
      </footer>
    </article>
  );
}
