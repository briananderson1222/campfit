'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  CircleAlert,
  Flag,
  LoaderCircle,
  Plus,
  RotateCcw,
  Search,
  SendHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  isToolName,
  type ChatAvailability,
  type ChatCard,
  type ChatModelChoice,
  type ChatResponse,
  type ToolName,
} from '@/lib/admin/chat-types';
import { cn } from '@/lib/utils';

const MAX_INPUT = 600;
const MAX_QUERY = 80;
const MIN_REASON = 3;
const MAX_REASON = 1000;
const HISTORY_MESSAGES = 6;
const HISTORY_CHARS = 800;
// The sidebar shortcut and dashboard link talk to this component through window events,
// because a same-page Next.js navigation does not fire hashchange.
export const ASK_EVENT = 'campfit:ask';
export const DASHBOARD_EVENT = 'campfit:dashboard';

type Request = { message: string; tool?: ToolName; query?: string; model?: ChatModelChoice };
type Turn = {
  id: number;
  request: Request;
  state: 'pending' | 'done' | 'error' | 'cancelled';
  response?: ChatResponse;
  error?: string;
};

const labels: Record<ToolName, string> = {
  health: 'Site health',
  work: 'Top priorities',
  failures: 'Recent failures',
  reviews: 'Review queue',
  coverage: 'Coverage',
  usage: 'Model usage',
  listing: 'Listing lookup',
};
const STARTERS: ToolName[] = ['health', 'work', 'failures'];
const MORE: ToolName[] = ['reviews', 'coverage', 'usage'];
const FOLLOW_UPS: Record<ToolName, ToolName[]> = {
  health: ['failures', 'work'],
  work: ['reviews', 'failures'],
  failures: ['health', 'work'],
  reviews: ['work', 'coverage'],
  coverage: ['health', 'reviews'],
  usage: ['health', 'failures'],
  listing: ['failures', 'reviews'],
};
const adminOnly = new Set<ToolName>(['usage']);

/** Same-origin paths only. Anything else from a response renders as text. */
export function internalHref(href: unknown): string | undefined {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) return undefined;
  if (/[\\\s]/.test(href) || href.length > 500) return undefined;
  return href;
}

/** Model text is shown as plain text. Markup and link syntax are reduced to their words. */
export function plainText(text: string) {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`([^`]*)`/g, '$1')
    .trim();
}

function Reply({ text }: { text: string }) {
  const blocks = plainText(text).split(/\n\s*\n/).filter(Boolean);
  return (
    <div className="space-y-2 text-[0.95rem] leading-relaxed [overflow-wrap:anywhere]">
      {blocks.map((block, i) => {
        const lines = block.split('\n').filter((line) => line.trim());
        const bullet = /^\s*(?:[-*•]|\d+[.)])\s+/;
        if (lines.length > 1 && lines.every((line) => bullet.test(line))) {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {lines.map((line, j) => (
                <li key={j}>{line.replace(bullet, '')}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i} className="whitespace-pre-line">
            {block}
          </p>
        );
      })}
    </div>
  );
}

function isResponse(data: unknown): data is ChatResponse {
  const value = data as ChatResponse | null;
  return (
    !!value &&
    typeof value.reply === 'string' &&
    (value.mode === 'model' || value.mode === 'tools') &&
    isToolName(value.tool) &&
    !!value.card &&
    typeof value.card.title === 'string'
  );
}

function errorText(data: unknown, status: number) {
  const error = (data as { error?: unknown } | null)?.error;
  if (typeof error === 'string' && error.trim()) return error.trim().slice(0, 240);
  if (status === 429) return 'Too many questions right now. Wait a minute and try again.';
  if (status === 401 || status === 403) return 'Your account cannot use this. Sign in again or ask a site admin.';
  return 'CampFit could not answer. Try again.';
}

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return seconds >= 2 ? <span className="tabular-nums"> · {seconds}s</span> : null;
}

const chip =
  'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-cream-400/60 bg-white/70 px-3.5 text-sm font-semibold text-bark-600 transition-colors hover:border-pine-300 hover:bg-pine-50 disabled:cursor-not-allowed disabled:opacity-60';
const quiet =
  'inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-pine-700 hover:bg-pine-50 disabled:opacity-60';

function StaffFlag({ campId, title }: { campId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [href, setHref] = useState('/admin/trust');
  const reason = useRef<HTMLTextAreaElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const id = useId();

  useEffect(() => {
    if (open) reason.current?.focus();
  }, [open]);
  useEffect(() => {
    if (state === 'done' || state === 'error') result.current?.focus();
  }, [state]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const text = comment.trim();
    if (text.length < MIN_REASON || !confirmed || state === 'saving') return;
    setState('saving');
    try {
      const res = await fetch('/api/admin/chat/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campId, comment: text.slice(0, MAX_REASON), confirmed: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(errorText(data, res.status));
      setHref(internalHref(data.href) ?? '/admin/trust');
      setState('done');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not create the flag.');
      setState('error');
    }
  }

  if (state === 'done') {
    return (
      <p ref={result} tabIndex={-1} role="status" className="mt-2 text-sm font-semibold text-pine-700">
        Staff flag created for {title}.{' '}
        <Link href={href} prefetch={false} className="inline-flex min-h-11 items-center underline">
          Open staff flags
        </Link>
      </p>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Flag ${title} for staff`}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-bark-500 hover:bg-cream-200 hover:text-bark-700"
      >
        <Flag size={15} aria-hidden /> Flag
      </button>
    );
  }
  return (
    <form
      onSubmit={save}
      aria-label={`Staff flag for ${title}`}
      className="mt-2 space-y-3 rounded-2xl border border-cream-400/60 bg-cream-100 p-3 text-sm"
    >
      <p>
        Listing: <strong>{title}</strong>
      </p>
      <div>
        <label htmlFor={id + '-reason'} className="font-semibold">
          Reason for staff
        </label>
        <span id={id + '-hint'} className="block text-xs text-bark-500">
          In your own words. Staff see this on the flag.
        </span>
        <textarea
          id={id + '-reason'}
          ref={reason}
          required
          aria-describedby={id + '-hint'}
          minLength={MIN_REASON}
          rows={2}
          maxLength={MAX_REASON}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          className="mt-1 w-full rounded-xl border border-cream-400/60 bg-white px-3 py-2"
        />
      </div>
      <label className="flex min-h-11 items-start gap-2">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <span>I confirm this staff flag is for {title}.</span>
      </label>
      {state === 'error' && (
        <p ref={result} tabIndex={-1} role="alert" className="text-terracotta-600">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className="btn-primary"
          disabled={comment.trim().length < MIN_REASON || !confirmed || state === 'saving'}
        >
          {state === 'saving' ? 'Creating…' : 'Create staff flag'}
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setOpen(false);
            setState('idle');
          }}
        >
          Cancel flag
        </button>
      </div>
    </form>
  );
}

function ResultCard({
  card,
  isAdmin,
  onDashboardLink,
}: {
  card: ChatCard;
  isAdmin: boolean;
  onDashboardLink: (href: string) => void;
}) {
  const link = card.link && internalHref(card.link.href);
  return (
    <div className="mt-3 min-w-0 rounded-2xl border border-cream-400/60 bg-white/70 p-3 sm:p-4">
      <h3 className="font-display font-bold [overflow-wrap:anywhere]">{card.title}</h3>
      {!!card.metrics?.length && (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {card.metrics.map((metric, i) => (
            <div key={i} className="min-w-0 rounded-xl bg-cream-100 px-3 py-2">
              <dt className="text-xs text-bark-500 [overflow-wrap:anywhere]">{metric.label}</dt>
              <dd className="font-display text-lg font-bold tabular-nums [overflow-wrap:anywhere]">
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!!card.rows?.length && (
        <ul className="mt-3 divide-y divide-current/10">
          {card.rows.map((row, i) => {
            const target = internalHref(row.href);
            const href = target && /^\/admin\/(?:camps|review)\/[^/?#]+(?:\?[^#]*)?$/.test(target)
              ? target + '#investigate'
              : target;
            return (
              <li key={i} className="flex min-w-0 flex-wrap items-start gap-x-3 py-2">
                <div className="min-w-0 flex-1 basis-48">
                  {href ? (
                    <Link
                      href={href}
                      prefetch={false}
                      onClick={() => onDashboardLink(href)}
                      className="inline-flex min-h-11 items-center font-semibold text-pine-700 underline-offset-2 hover:underline [overflow-wrap:anywhere]"
                    >
                      {row.title}
                    </Link>
                  ) : (
                    <p className="pt-2 font-semibold [overflow-wrap:anywhere]">{row.title}</p>
                  )}
                  {row.detail && (
                    <p className="text-sm text-bark-500 [overflow-wrap:anywhere]">{row.detail}</p>
                  )}
                </div>
                {isAdmin && row.campId && (
                  <div className="basis-full sm:basis-auto">
                    <StaffFlag campId={row.campId} title={row.title} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {link && card.link && (
        <Link
          href={link}
          prefetch={false}
          onClick={() => onDashboardLink(link)}
          className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-semibold text-pine-700 hover:underline"
        >
          {card.link.label} <ArrowRight size={16} aria-hidden />
        </Link>
      )}
    </div>
  );
}

export function OperationsChat({ isAdmin, children }: { isAdmin: boolean; children: ReactNode }) {
  const [active, setActive] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState<ChatAvailability | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const section = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const last = useRef<HTMLLIElement>(null);
  const returning = useRef(false);
  const heading = useId();
  const note = useId();
  const moreId = useId();
  const pending = turns.some((turn) => turn.state === 'pending');
  const tools = (names: ToolName[]) => names.filter((name) => isAdmin || !adminOnly.has(name));
  const retryModel = status?.retry && status.retry !== status.standard ? status.retry : undefined;

  useEffect(() => {
    const abort = new AbortController();
    fetch('/api/admin/chat', { signal: abort.signal, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: ChatAvailability) => {
        if (typeof data?.available === 'boolean' && typeof data.standard === 'string') setStatus(data);
        else setStatusFailed(true);
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatusFailed(true);
      });
    return () => abort.abort();
  }, []);

  useEffect(() => {
    const focusAsk = () => {
      section.current?.scrollIntoView({ block: 'start' });
      field.current?.focus({ preventScroll: true });
    };
    const onHash = () => {
      if (window.location.hash === '#ask') focusAsk();
    };
    const onDashboard = () => setActive(false);
    onHash();
    // After a client navigation the hash can land a frame after mount.
    const frame = window.requestAnimationFrame(onHash);
    window.addEventListener('hashchange', onHash);
    window.addEventListener(ASK_EVENT, focusAsk);
    window.addEventListener(DASHBOARD_EVENT, onDashboard);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener(ASK_EVENT, focusAsk);
      window.removeEventListener(DASHBOARD_EVENT, onDashboard);
      controller.current?.abort();
    };
  }, []);

  useEffect(() => {
    // Opening the workspace brings its top, and so the composer, into view.
    if (active) section.current?.scrollIntoView({ block: 'start' });
    else if (returning.current) {
      returning.current = false;
      resume.current?.focus();
    }
  }, [active]);

  const lastKey = turns.length ? `${turns[turns.length - 1].id}-${turns[turns.length - 1].state}` : '';
  useEffect(() => {
    if (!lastKey) return;
    // Show the start of the newest question and answer inside the transcript only.
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (list.current && last.current)
      list.current.scrollTo({ top: Math.max(0, last.current.offsetTop - 8), behavior: reduce ? 'auto' : 'smooth' });
  }, [lastKey]);

  function finish(id: number, update: Partial<Turn>) {
    setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...update } : turn)));
  }

  async function run(request: Request, replaceId?: number) {
    if (controller.current) return;
    const history = turns
      .filter((turn) => turn.state === 'done' && turn.response && (replaceId === undefined || turn.id < replaceId))
      .flatMap((turn) => [
        { role: 'user' as const, content: turn.request.message },
        { role: 'assistant' as const, content: turn.response!.reply },
      ])
      .slice(-HISTORY_MESSAGES)
      .map((message) => ({ ...message, content: message.content.slice(0, HISTORY_CHARS) }));
    const id = replaceId ?? nextId.current++;
    const turn: Turn = { id, request, state: 'pending' };
    setTurns((all) => (replaceId === undefined ? [...all, turn] : all.map((t) => (t.id === id ? turn : t))));
    setActive(true);
    setAnnouncement(request.tool ? `Loading ${labels[request.tool]}.` : 'Working on your question.');
    const abort = new AbortController();
    controller.current = abort;
    try {
      const res = await fetch('/api/admin/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          message: request.message.slice(0, MAX_INPUT),
          history,
          ...(request.tool ? { tool: request.tool } : {}),
          ...(request.query ? { query: request.query } : {}),
          ...(request.model ? { model: request.model } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !isResponse(data)) throw new Error(errorText(data, res.status));
      finish(id, { state: 'done', response: data });
      setAnnouncement(`Answer ready: ${data.card.title}.`);
    } catch (error) {
      if (abort.signal.aborted) {
        finish(id, { state: 'cancelled' });
        setAnnouncement('Cancelled.');
      } else {
        const message = error instanceof Error ? error.message : 'CampFit could not answer. Try again.';
        finish(id, { state: 'error', error: message });
        setAnnouncement(message);
      }
    } finally {
      if (controller.current === abort) controller.current = null;
    }
  }

  function ask(tool: ToolName, search?: string) {
    if (pending) return;
    setMore(false);
    if (tool === 'listing') {
      const text = (search ?? '').trim().slice(0, MAX_QUERY);
      if (!text) return;
      run({ message: `Look up “${text}”`, tool, query: text });
      return;
    }
    run({ message: labels[tool], tool });
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const message = input.trim().slice(0, MAX_INPUT);
    if (!message || pending) return;
    setInput('');
    run({ message });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
  }

  function back() {
    returning.current = true;
    setActive(false);
  }

  function reset() {
    controller.current?.abort();
    controller.current = null;
    setTurns([]);
    setInput('');
    setAnnouncement('Started a new chat.');
    field.current?.focus();
  }

  // Result links to the dashboard itself must reveal it, since the page stays mounted.
  function onDashboardLink(href: string) {
    if (/^\/admin(?:[?#]|$)/.test(href)) setActive(false);
  }

  const modelName = (choice?: ChatModelChoice) =>
    choice === 'retry' ? retryModel ?? status?.retry : status?.standard;

  return (
    <>
      <section
        id="ask"
        ref={section}
        aria-labelledby={heading}
        className={cn(
          'glass-panel min-w-0 scroll-mt-24',
          // A viewport-tall workspace: the transcript scrolls, the composer stays in reach.
          active && 'flex h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-8rem)] min-h-[26rem] flex-col shadow-sm',
        )}
      >
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-4 sm:px-5',
            active && 'border-b border-current/10 pb-3',
          )}
        >
          <div className="min-w-0">
            <h2 id={heading} className="flex items-center gap-2 font-display text-lg font-bold">
              <Sparkles size={18} aria-hidden className="text-terracotta-600" />
              Ask CampFit
            </h2>
            {!active && (
              <p className="text-sm text-bark-500">
                Live answers from CampFit’s own reports, with links to the records behind them.
              </p>
            )}
          </div>
          {active ? (
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={back} className={quiet}>
                <ArrowLeft size={16} aria-hidden /> Back to dashboard
              </button>
              <button type="button" onClick={reset} className={quiet} disabled={!turns.length}>
                <Plus size={16} aria-hidden /> New chat
              </button>
            </div>
          ) : (
            turns.length > 0 && (
              <button type="button" ref={resume} onClick={() => setActive(true)} className={quiet}>
                Continue conversation
                <span className="rounded-full bg-pine-100 px-2 text-xs tabular-nums text-pine-700">
                  {turns.length}
                </span>
              </button>
            )
          )}
        </div>

        {active && (
          <ol
            ref={list}
            aria-label="Conversation"
            tabIndex={0}
            className="relative min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5"
          >
            {!turns.length && (
              <li className="py-6 text-center text-sm text-bark-500">
                Ask a question or pick a report below to start a new chat.
              </li>
            )}
            {turns.map((turn, index) => {
              const latest = index === turns.length - 1;
              const response = turn.response;
              const canStronger =
                !!retryModel && !turn.request.tool && turn.request.model !== 'retry' && turn.state !== 'pending';
              const stronger =
                canStronger && response?.mode === 'model' && response.model !== retryModel;
              return (
                <li key={turn.id} ref={latest ? last : undefined} className="min-w-0 space-y-3">
                  <div className="flex justify-end">
                    <p className="max-w-[min(36rem,88%)] rounded-3xl rounded-br-md bg-pine-600 px-4 py-2.5 text-white [overflow-wrap:anywhere]">
                      <span className="sr-only">You asked: </span>
                      {turn.request.tool && (
                        <span className="mr-1.5 text-xs font-semibold uppercase tracking-wide opacity-85">
                          Report ·
                        </span>
                      )}
                      {turn.request.message}
                      {turn.request.model === 'retry' && retryModel && (
                        <span className="block text-xs opacity-85">with {retryModel}</span>
                      )}
                    </p>
                  </div>
                  <article
                    aria-label={response ? `Answer: ${response.card.title}` : 'Answer'}
                    aria-busy={turn.state === 'pending'}
                    className="flex min-w-0 gap-3"
                  >
                    <span
                      aria-hidden
                      className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-cream-200 font-display text-sm font-bold text-terracotta-600"
                    >
                      C
                    </span>
                    <div className="min-w-0 flex-1">
                      {turn.state === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2 text-sm text-bark-500">
                          <LoaderCircle size={16} aria-hidden className="motion-safe:animate-spin" />
                          <span>
                            {turn.request.tool
                              ? 'Checking live reports'
                              : `Asking ${modelName(turn.request.model) ?? 'the crawler model'}`}
                            …<Elapsed />
                          </span>
                          <button type="button" className={quiet} onClick={() => controller.current?.abort()}>
                            Cancel
                          </button>
                        </div>
                      )}
                      {(turn.state === 'error' || turn.state === 'cancelled') && (
                        <div className="space-y-1 text-sm">
                          <p
                            className={cn(
                              'flex items-start gap-2',
                              turn.state === 'error' ? 'text-terracotta-600' : 'text-bark-500',
                            )}
                          >
                            <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
                            {turn.state === 'error' ? turn.error : 'Cancelled before CampFit answered.'}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            <button
                              type="button"
                              className={quiet}
                              disabled={pending}
                              onClick={() => run(turn.request, turn.id)}
                            >
                              <RotateCcw size={15} aria-hidden /> Retry
                            </button>
                            {canStronger && (
                              <button
                                type="button"
                                className={quiet}
                                disabled={pending}
                                onClick={() => run({ ...turn.request, model: 'retry' }, turn.id)}
                              >
                                Retry with {retryModel}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      {turn.state === 'done' && response && (
                        <>
                          <p className="mb-1.5 flex flex-wrap items-center gap-2 text-xs font-semibold">
                            {response.mode === 'tools' ? (
                              <span className="rounded-full bg-pine-100 px-2 py-0.5 text-pine-700">
                                Live report · no AI
                              </span>
                            ) : (
                              <span className="rounded-full bg-cream-200 px-2 py-0.5 text-bark-600">
                                AI summary{response.model ? ` · ${response.model}` : ''}
                              </span>
                            )}
                            {response.mode === 'model' && (
                              <span className="font-normal text-bark-500">Check the linked records before acting.</span>
                            )}
                          </p>
                          <Reply text={response.reply} />
                          <ResultCard card={response.card} isAdmin={isAdmin} onDashboardLink={onDashboardLink} />
                          {(stronger || latest) && (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              {latest &&
                                tools(FOLLOW_UPS[response.tool]).map((name) => (
                                  <button
                                    key={name}
                                    type="button"
                                    className={chip}
                                    disabled={pending}
                                    onClick={() => ask(name)}
                                  >
                                    {labels[name]}
                                  </button>
                                ))}
                              {stronger && (
                                <button
                                  type="button"
                                  className={quiet}
                                  disabled={pending}
                                  onClick={() => run({ ...turn.request, model: 'retry' })}
                                >
                                  <RotateCcw size={15} aria-hidden /> Ask again with {retryModel}
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        )}

        <div
          className={cn(
            'px-4 pb-4 sm:px-5',
            active ? 'border-t border-current/10 pt-3' : 'pt-3',
          )}
        >
          <form onSubmit={submit} className="flex items-end gap-2">
            <textarea
              ref={field}
              aria-label="Ask CampFit"
              aria-describedby={note}
              rows={1}
              maxLength={MAX_INPUT}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={active ? 'Ask a follow-up…' : 'What needs attention today?'}
              className="min-h-12 max-h-40 min-w-0 flex-1 resize-none rounded-2xl border border-cream-400/60 bg-white px-4 py-3 text-bark-700 placeholder:text-bark-400 focus:border-pine-400 focus:outline-none focus:ring-2 focus:ring-pine-300/50 [field-sizing:content]"
            />
            <button
              type="submit"
              aria-label="Ask"
              disabled={!input.trim() || pending}
              className="btn-primary min-h-12 shrink-0 px-4 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <SendHorizontal size={17} aria-hidden />
              <span className="hidden sm:inline">Ask</span>
            </button>
          </form>
          {input.length > MAX_INPUT - 100 && (
            <p className="mt-1 text-right text-xs tabular-nums text-bark-500" aria-live="polite">
              {input.length}/{MAX_INPUT} characters
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Live reports">
            {(!active || more) &&
              tools(STARTERS).map((name) => (
                <button key={name} type="button" className={chip} disabled={pending} onClick={() => ask(name)}>
                  {labels[name]}
                </button>
              ))}
            <button
              type="button"
              className={quiet}
              aria-expanded={more}
              aria-controls={moreId}
              onClick={() => setMore((open) => !open)}
            >
              {active ? 'Reports' : 'More reports'}
              <ChevronDown size={16} aria-hidden className={cn('transition-transform', more && 'rotate-180')} />
            </button>
          </div>
          <div id={moreId} hidden={!more} className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-2">
              {tools(MORE).map((name) => (
                <button key={name} type="button" className={chip} disabled={pending} onClick={() => ask(name)}>
                  {labels[name]}
                </button>
              ))}
            </div>
            <form
              className="flex max-w-md items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!query.trim() || pending) return;
                ask('listing', query);
                setQuery('');
              }}
            >
              <input
                type="search"
                aria-label="Camp name"
                placeholder="Camp name"
                maxLength={MAX_QUERY}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-cream-400/60 bg-white px-3 text-sm"
              />
              <button type="submit" className={chip} disabled={!query.trim() || pending}>
                <Search size={15} aria-hidden /> Look up listing
              </button>
            </form>
          </div>

          <p id={note} className="mt-3 text-xs leading-relaxed text-bark-500">
            {!active && 'Report buttons read live CampFit data with no AI cost. '}
            {status?.available
              ? `Typed questions are answered by ${status.standard}, the crawler model, using those reports.`
              : status || statusFailed
                ? 'AI answers are off right now, so typed questions get the closest live report.'
                : 'Typed questions are answered by the crawler model, using those reports.'}{' '}
            {active
              ? 'No personal details. Chat history clears when you leave.'
              : 'Don’t include family names, emails or other personal details. Chat history clears when you leave.'}
          </p>
        </div>
        <p role="status" className="sr-only">
          {announcement}
        </p>
      </section>
      <div hidden={active} className="space-y-7">
        {children}
      </div>
    </>
  );
}
