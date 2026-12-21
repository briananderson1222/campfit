'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Car, Check, HelpCircle, ListChecks, LogIn, MessageSquare, MessagesSquare,
  Pencil, Plus, ThumbsDown, ThumbsUp, Trash2, X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { FEEDBACK_MIN_ACCOUNTS, type FeedbackState, type FeedbackAnswer as Answer, type FeedbackTag as Tag } from '@/lib/parent-feedback';
import { routes } from '@/lib/routes';
import { cn } from '@/lib/utils';

export const FEEDBACK_HASH = '#parent-feedback';

const ANSWERS: { value: Answer; label: string; Icon: typeof ThumbsUp }[] = [
  { value: 'yes', label: 'Yes', Icon: ThumbsUp },
  { value: 'maybe', label: 'Maybe', Icon: HelpCircle },
  { value: 'no', label: 'No', Icon: ThumbsDown },
];
const TAGS: { value: Tag; label: string; Icon: typeof Car }[] = [
  { value: 'pickup', label: 'Pickup', Icon: Car },
  { value: 'communication', label: 'Communication', Icon: MessageSquare },
  { value: 'organization', label: 'Organization', Icon: ListChecks },
];
const answerLabel = (a: Answer) => ANSWERS.find((x) => x.value === a)!.label;
const tagLabel = (t: Tag) => TAGS.find((x) => x.value === t)!.label;

type Draft = { year: number | null; answer: Answer | null; tags: Tag[]; attended: boolean };
const EMPTY: Draft = { year: null, answer: null, tags: [], attended: false };

class FeedbackError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function call(url: string, init?: RequestInit): Promise<FeedbackState> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  if (!res.ok) {
    const message = [400, 401, 403, 404, 429, 503].includes(res.status)
      ? (await res.json().catch(() => null))?.error : null;
    throw new FeedbackError(message || '', res.status);
  }
  return (await res.json()) as FeedbackState;
}

const chip =
  'inline-flex min-h-11 cursor-pointer select-none items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ' +
  'border-cream-400/60 bg-cream-50 text-bark-600 hover:border-pine-300 dark:border-pine-200/40 dark:bg-[var(--night-input)] dark:text-cream-200 ' +
  'has-[:checked]:border-pine-500 has-[:checked]:bg-pine-50 has-[:checked]:text-pine-700 dark:has-[:checked]:border-pine-300 dark:has-[:checked]:bg-pine-500/20 dark:has-[:checked]:text-pine-100 ' +
  'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-pine-400 has-[:focus-visible]:ring-offset-1';
const legend = 'mb-2 text-xs font-semibold uppercase tracking-wide text-bark-400 dark:text-cream-400';
const smallBtn =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-sm text-bark-500 hover:text-pine-700 dark:text-cream-300 dark:hover:text-pine-200 disabled:opacity-50';

/**
 * Parents' own answer to one question about a camp they say their child
 * attended: would you return? Shows the aggregate only once the server has
 * enough distinct accounts, says plainly that attendance is self-reported, and
 * opens the short form inline (never a modal) on request or on arrival at
 * #parent-feedback. Nothing is preselected and answers are never sent to
 * analytics.
 */
export function ParentFeedback({ slug, area }: { slug: string; area: string }) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let account: string | null | undefined;
    const { data } = createClient().auth.onAuthStateChange((event, session) => {
      const next = session?.user.id ?? null;
      if (event === 'SIGNED_OUT' || (event === 'SIGNED_IN' && next !== account)) {
        setRevision(n => n + 1);
      }
      account = next;
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return <FeedbackPanel key={slug + ':' + revision} slug={slug} area={area} />;
}

function FeedbackPanel({ slug, area }: { slug: string; area: string }) {
  const url = `/api/camps/${encodeURIComponent(slug)}/feedback`;
  const [state, setState] = useState<FeedbackState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sectionRef = useRef<HTMLElement>(null);
  const firstFieldRef = useRef<HTMLFieldSetElement>(null);
  const summary = state?.summary ?? null;
  const mine = state?.mine ?? [];
  const remaining = state?.years.filter(y => !mine.some(m => m.year === y)) ?? [];

  const load = useCallback(async () => {
    setLoadFailed(false);
    try { setState(await call(url)); } catch { setLoadFailed(true); }
  }, [url]);

  // Long camp pages should only read feedback when it is near the viewport.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || !('IntersectionObserver' in window) || window.location.hash === FEEDBACK_HASH) {
      void load();
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    }, { rootMargin: '500px' });
    observer.observe(section);
    return () => observer.disconnect();
  }, [load]);

  // Consume the deep link once so saving or cancelling never reopens the form.
  useEffect(() => {
    if (!state) return;
    const check = () => {
      if (window.location.hash !== FEEDBACK_HASH) return;
      sectionRef.current?.scrollIntoView({ block: 'start' });
      if (state.signedIn && remaining.length && !open) startNew();
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [state, remaining.length, open]);

  useEffect(() => {
    if (open) firstFieldRef.current?.querySelector('input')?.focus();
  }, [open]);

  function startNew() {
    setDraft(EMPTY);
    setError('');
    setNotice('');
    setOpen(true);
  }
  function startEdit(year: number) {
    const mine = state?.mine.find((m) => m.year === year);
    if (!mine) return;
    // Their own earlier answer, not a suggestion; attendance is still re-confirmed.
    setDraft({ year, answer: mine.answer, tags: [...mine.tags], attended: false });
    setError('');
    setNotice('');
    setOpen(true);
  }

  function failed(reason: unknown, fallback: string) {
    if (reason instanceof FeedbackError && reason.status === 401) {
      setOpen(false);
      setDraft(EMPTY);
      setState(null);
      void load();
    }
    setError(reason instanceof FeedbackError && reason.message ? reason.message : fallback);
  }

  async function save() {
    if (draft.year == null || !draft.answer || !draft.attended) return;
    setNotice('');
    setBusy(true);
    setError('');
    try {
      setState(await call(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: draft.year, answer: draft.answer, tags: draft.tags, attended: true }),
      }));
      setOpen(false);
      setDraft(EMPTY);
      setNotice('Thanks. Your answer is saved.');
    } catch (reason) {
      failed(reason, 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(year: number) {
    setNotice('');
    setBusy(true);
    setError('');
    try {
      setState(await call(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year }),
      }));
      if (draft.year === year) { setOpen(false); setDraft(EMPTY); }
      setNotice(`Your ${year} answer is removed.`);
    } catch (reason) {
      failed(reason, 'Could not remove. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const replacing = draft.year != null && mine.some((m) => m.year === draft.year);
  const canSave = draft.year != null && !!draft.answer && draft.attended && !busy;
  const loginHref = '/auth/login?next=' + encodeURIComponent(routes.campDetail(area, slug) + FEEDBACK_HASH);

  return (
    <section
      ref={sectionRef}
      id="parent-feedback"
      aria-labelledby="parent-feedback-heading"
      className="glass-panel scroll-mt-28 p-5 animate-fade-up stagger-2"
      data-testid="parent-feedback"
    >
      <h2 id="parent-feedback-heading" className="flex items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
        <MessagesSquare className="h-5 w-5 text-pine-400" aria-hidden />
        Parent feedback
      </h2>

      {/* At a glance */}
      <div className="mt-3" aria-live="polite">
        {!state && !loadFailed && <p className="text-sm text-bark-400 dark:text-cream-400">Loading…</p>}
        {loadFailed && (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-bark-500 dark:text-cream-300">
            Feedback is unavailable right now.
            <button type="button" className="min-h-11 font-semibold underline" onClick={() => void load()}>Retry</button>
          </p>
        )}
        {state && summary && (
          <div data-testid="parent-feedback-summary">
            <p className="flex items-baseline gap-2">
              <span className="font-display text-3xl font-bold text-pine-600 dark:text-pine-200">{summary.yesPercent}%</span>
              <span className="text-sm font-semibold text-bark-600 dark:text-cream-200">would return</span>
            </p>
            <p className="text-xs text-bark-400 dark:text-cream-400">
              {summary.count} parents · Attendance is self-reported
            </p>
            {summary.tags.length > 0 && (
              <ul aria-label="Parents liked" className="mt-2 flex flex-wrap gap-1.5">
                {summary.tags.map((t) => {
                  const Icon = TAGS.find((x) => x.value === t)?.Icon ?? Check;
                  return (
                    <li key={t} className="inline-flex items-center gap-1 rounded-full bg-pine-50 px-2.5 py-1 text-xs font-semibold text-pine-700 dark:bg-pine-500/15 dark:text-pine-100">
                      <Icon className="h-3.5 w-3.5" aria-hidden />{tagLabel(t)}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        {state && !summary && (
          <p className="text-sm text-bark-500 dark:text-cream-300">Results appear after {FEEDBACK_MIN_ACCOUNTS} parents answer.</p>
        )}
      </div>

      {/* Own answers */}
      {mine.length > 0 && (
        <ul aria-label="Your answers" className="mt-3 space-y-1 border-t border-cream-300/60 pt-3 dark:border-pine-700/50">
          {mine.map((m) => (
            <li key={m.year} className="flex flex-wrap items-center gap-x-2 text-sm text-bark-600 dark:text-cream-200">
              <Check className="h-4 w-4 text-pine-500" aria-hidden />
              <span><span className="font-semibold">You · {m.year}</span> · {answerLabel(m.answer)}{m.tags.length > 0 && ' · ' + m.tags.map(tagLabel).join(', ')}</span>
              <span className="ml-auto inline-flex">
                {state?.years.includes(m.year) && <button type="button" className={smallBtn} disabled={busy} onClick={() => startEdit(m.year)} aria-label={`Edit your ${m.year} answer`} title="Edit">
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>}
                <button type="button" className={smallBtn} disabled={busy} onClick={() => void remove(m.year)} aria-label={`Remove your ${m.year} answer`} title="Remove">
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {notice && !open && <p role="status" className="mt-2 text-sm text-pine-700 dark:text-pine-200">{notice}</p>}
      {error && !open && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}

      {/* Invite */}
      {state && !open && (
        state.signedIn ? (
          remaining.length > 0 && (
            <button type="button" disabled={busy} onClick={startNew} className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-pine-700 hover:underline dark:text-pine-200">
              <Plus className="h-4 w-4" aria-hidden />
              {mine.length ? 'Add another year' : 'Went here? Would you return?'}
            </button>
          )
        ) : (
          <Link prefetch={false} href={loginHref} className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-pine-700 hover:underline dark:text-pine-200">
            <LogIn className="h-4 w-4" aria-hidden />
            Went here? Sign in to answer
          </Link>
        )
      )}

      {/* Form, inline */}
      {state?.signedIn && open && (
        <form
          className="mt-4 space-y-4 border-t border-cream-300/60 pt-4 dark:border-pine-700/50"
          onSubmit={(e) => { e.preventDefault(); void save(); }}
          aria-label="Your feedback"
        >
          <fieldset ref={firstFieldRef}>
            <legend className={legend}>Year attended</legend>
            <div className="flex flex-wrap gap-2">
              {(replacing ? [draft.year!] : remaining).map((y) => (
                <label key={y} className={chip}>
                  <input type="radio" name="pf-year" className="sr-only" checked={draft.year === y}
                    onChange={() => setDraft((d) => ({ ...d, year: y, attended: false }))} />
                  {y}
                </label>
              ))}
            </div>
            {replacing && <p className="mt-1 text-xs text-bark-400 dark:text-cream-400">Replaces your {draft.year} answer.</p>}
          </fieldset>

          <fieldset>
            <legend className={legend}>Would you return?</legend>
            <div className="flex flex-wrap gap-2">
              {ANSWERS.map(({ value, label, Icon }) => (
                <label key={value} className={chip}>
                  <input type="radio" name="pf-answer" className="sr-only" checked={draft.answer === value}
                    onChange={() => setDraft((d) => ({ ...d, answer: value }))} />
                  <Icon className="h-4 w-4" aria-hidden />{label}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className={legend}>What went well? <span className="font-normal normal-case">(optional)</span></legend>
            <div className="flex flex-wrap gap-2">
              {TAGS.map(({ value, label, Icon }) => (
                <label key={value} className={chip}>
                  <input type="checkbox" className="sr-only" checked={draft.tags.includes(value)}
                    onChange={(e) => setDraft((d) => ({
                      ...d,
                      tags: e.target.checked ? [...d.tags, value] : d.tags.filter((t) => t !== value),
                    }))} />
                  <Icon className="h-4 w-4" aria-hidden />{label}
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm text-bark-600 dark:text-cream-200">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-pine-600" checked={draft.attended}
              onChange={(e) => setDraft((d) => ({ ...d, attended: e.target.checked }))} />
            <span>
              My child attended this camp{draft.year != null ? ` in ${draft.year}` : ''}.
              <span className="block text-xs text-bark-400 dark:text-cream-400">Only group results are public. No child details.</span>
            </span>
          </label>

          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={!canSave}
              className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-full bg-pine-600 px-5 text-sm font-semibold text-white hover:bg-pine-700 dark:bg-pine-500 dark:hover:bg-pine-400',
                !canSave && 'cursor-not-allowed opacity-50')}>
              <Check className="h-4 w-4" aria-hidden />{busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className={smallBtn} disabled={busy} onClick={() => { setOpen(false); setError(''); }}>
              <X className="h-4 w-4" aria-hidden />Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
