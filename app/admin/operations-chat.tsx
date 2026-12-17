'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  Flag,
  LoaderCircle,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  SendHorizontal,
} from 'lucide-react';
import {
  isToolName,
  TOOL_NAMES,
  type ChatAvailability,
  type ChatCard,
  type ChatModelChoice,
  type ChatResponse,
  type ToolName,
} from '@/lib/admin/chat-types';
import { pageTools, type ChatPage } from '@/lib/admin/chat-page';
import { useAdminChat } from '@/components/admin/admin-chat';
import { LinkIntake } from '@/components/admin/link-intake';
import { extractLinks } from '@/lib/admin/link-text';
import { cn } from '@/lib/utils';

const MAX_INPUT = 600;
/** A pasted list of links may run longer. Only the links are used from the extra text. */
const MAX_LINK_INPUT = 4000;
const MAX_QUERY = 80;
const MIN_REASON = 3;
const MAX_REASON = 1000;
const HISTORY_MESSAGES = 6;
const HISTORY_CHARS = 800;

/** `page` is the admin page the question was asked from, so its key goes with retries too. */
type Request = { message: string; tool?: ToolName; query?: string; model?: ChatModelChoice; page?: ChatPage };
type Turn = {
  id: number;
  request: Request;
  state: 'pending' | 'done' | 'error' | 'cancelled';
  response?: ChatResponse;
  error?: string;
  /** A screenshot of links, read on this device by the intake panel. */
  screenshot?: Blob;
  /** What link intake reported when it finished, for follow-up questions. */
  outcome?: string;
};

const labels: Record<ToolName, string> = {
  health: 'Site health',
  work: 'Top priorities',
  failures: 'Recent failures',
  reviews: 'Review queue',
  coverage: 'Coverage',
  links: 'Added links',
  usage: 'Model usage',
  listing: 'Listing lookup',
};
const STARTERS: ToolName[] = ['health', 'work', 'failures'];
const FOLLOW_UPS: Record<ToolName, ToolName[]> = {
  health: ['failures', 'work'],
  work: ['reviews', 'failures'],
  failures: ['health', 'work'],
  reviews: ['work', 'coverage'],
  coverage: ['health', 'reviews'],
  links: ['reviews', 'failures'],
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
  onFollow,
}: {
  card: ChatCard;
  isAdmin: boolean;
  onFollow: () => void;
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
                      onClick={onFollow}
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
          onClick={onFollow}
          className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-semibold text-pine-700 hover:underline"
        >
          {card.link.label} <ArrowRight size={16} aria-hidden />
        </Link>
      )}
    </div>
  );
}

/**
 * The operations conversation inside the Ask CampFit panel. It is mounted once
 * per admin visit and kept while you move between pages, so a question asked
 * on one page can be followed up on the next. Each question carries the fixed
 * key of the page it was asked from (never the URL or anything on the page).
 */
export function OperationsChat({ isAdmin }: { isAdmin: boolean }) {
  const chat = useAdminChat();
  const context = chat?.context;
  const notify = chat?.notify;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState<ChatAvailability | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const field = useRef<HTMLTextAreaElement>(null);
  const lookup = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const last = useRef<HTMLLIElement>(null);
  const note = useId();
  const moreId = useId();
  const pending = turns.some((turn) => turn.state === 'pending');
  const retryModel = status?.retry && status.retry !== status.standard ? status.retry : undefined;

  // Reports this person may read. Listing lookup needs a camp name, so it has its own form.
  const allowed = TOOL_NAMES.filter((name) => name !== 'listing' && (isAdmin || !adminOnly.has(name)));
  const tools = (names: ToolName[]) => names.filter((name) => allowed.includes(name));
  const suggested = context ? pageTools(context.key, allowed) : [];
  const starters = tools(STARTERS).filter((name) => !suggested.includes(name));
  // Before the first question the starters are on show; after it, every report is under More.
  const extra = turns.length ? allowed : allowed.filter((name) => !suggested.includes(name) && !starters.includes(name));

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

  useEffect(() => () => controller.current?.abort(), []);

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
        { role: 'assistant' as const, content: turn.outcome ?? turn.response!.reply },
      ])
      .slice(-HISTORY_MESSAGES)
      .map((message) => ({ ...message, content: message.content.slice(0, HISTORY_CHARS) }));
    const id = replaceId ?? nextId.current++;
    const turn: Turn = { id, request, state: 'pending' };
    setTurns((all) => (replaceId === undefined ? [...all, turn] : all.map((t) => (t.id === id ? turn : t))));
    setAnnouncement(request.tool ? `Loading ${labels[request.tool]}.` : 'Working on your question.');
    const abort = new AbortController();
    controller.current = abort;
    try {
      const res = await fetch('/api/admin/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          message: request.message.slice(0, extractLinks(request.message).links.length ? MAX_LINK_INPUT : MAX_INPUT),
          history,
          ...(request.tool ? { tool: request.tool } : {}),
          ...(request.query ? { query: request.query } : {}),
          ...(request.model ? { model: request.model } : {}),
          ...(request.page ? { page: request.page.key } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !isResponse(data)) throw new Error(errorText(data, res.status));
      finish(id, { state: 'done', response: data });
      setAnnouncement(`Answer ready: ${data.card.title}.`);
      notify?.();
    } catch (error) {
      if (abort.signal.aborted) {
        finish(id, { state: 'cancelled' });
        setAnnouncement('Cancelled.');
      } else {
        const message = error instanceof Error ? error.message : 'CampFit could not answer. Try again.';
        finish(id, { state: 'error', error: message });
        setAnnouncement(message);
        notify?.();
      }
    } finally {
      if (controller.current === abort) controller.current = null;
    }
  }

  function ask(tool: ToolName, search?: string) {
    if (pending) return;
    if (tool === 'listing') {
      const text = (search ?? '').trim().slice(0, MAX_QUERY);
      if (!text) {
        setMore(true);
        window.requestAnimationFrame(() => lookup.current?.focus());
        return;
      }
      setMore(false);
      run({ message: `Look up “${text}”`, tool, query: text, page: context });
      return;
    }
    setMore(false);
    run({ message: labels[tool], tool, page: context });
  }

  /** A screenshot of links opens link intake, which reads it on this device. */
  function takeScreenshot(file: Blob) {
    if (pending) return;
    const id = nextId.current++;
    setTurns((all) => [...all, {
      id, state: 'done', screenshot: file,
      request: { message: 'Add the camps from this screenshot', page: context },
      response: {
        reply: 'I’ll read the links from your screenshot on this device. Check them against the image, choose the community and confirm.',
        mode: 'tools', tool: 'links', card: { title: 'Added links' }, offer: { name: 'add_links', links: [] },
      },
    }]);
    setAnnouncement('Reading links from the screenshot.');
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const linked = extractLinks(input).links.length > 0;
    const message = input.trim().slice(0, linked ? MAX_LINK_INPUT : MAX_INPUT);
    if (!message || pending) return;
    setInput('');
    run({ message, page: context, model: chat?.model === 'standard' ? undefined : chat?.model });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
  }

  function reset() {
    controller.current?.abort();
    controller.current = null;
    setTurns([]);
    setInput('');
    setAnnouncement('Started a new chat.');
    field.current?.focus();
  }

  const modelName = (choice?: ChatModelChoice) =>
    choice === 'retry' ? retryModel ?? status?.retry :
      choice && choice !== 'standard' ? choice.split('@')[0] : status?.standard;
  const followLink = () => chat?.followLink();
  const reportButton = (name: ToolName) => (
    <button key={name} type="button" className={chip} disabled={pending} onClick={() => ask(name)}>
      {labels[name]}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-current/10 py-1 pl-4 pr-2 text-xs text-bark-500">
        {context ? (
          <p data-testid="admin-chat-page-context" className="flex min-w-0 items-center gap-1.5">
            <MapPin size={14} aria-hidden className="shrink-0" />
            <span className="truncate">
              On this page: <strong className="font-semibold text-bark-600">{context.label}</strong>
            </span>
          </p>
        ) : (
          <p className="min-w-0 truncate">Across your communities</p>
        )}
        <button type="button" onClick={reset} className={cn(quiet, 'ml-auto shrink-0 text-xs')} disabled={!turns.length}>
          <Plus size={15} aria-hidden /> New chat
        </button>
      </div>

      <ol
        ref={list}
        aria-label="Conversation"
        tabIndex={0}
        className="relative min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {!turns.length && (
          <li className="space-y-4">
            <p className="text-sm leading-relaxed text-bark-600">
              Live answers from CampFit’s own reports, with links to the records behind them. Report buttons read
              live CampFit data with no AI cost.
            </p>
            {context && suggested.length > 0 && (
              <div role="group" aria-label="Suggested for this page" className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-bark-500">For {context.label}</p>
                <div className="flex flex-wrap gap-2">{suggested.map(reportButton)}</div>
              </div>
            )}
            {starters.length > 0 && (
              <div role="group" aria-label="Live reports" className="space-y-2">
                {context && <p className="text-xs font-semibold uppercase tracking-wide text-bark-500">Across CampFit</p>}
                <div className="flex flex-wrap gap-2">{starters.map(reportButton)}</div>
              </div>
            )}
          </li>
        )}
        {turns.map((turn, index) => {
          const latest = index === turns.length - 1;
          const response = turn.response;
          const canStronger =
            !!retryModel && !turn.request.tool && turn.request.model !== 'retry' && turn.state !== 'pending';
          const guide = response?.mode === 'tools' && (response.card.title === 'What Ask CampFit can do' || response.card.title.startsWith('Ask CampFit on '));
          const stronger = canStronger && response?.mode === 'model' && response.model !== retryModel;
          return (
            <li key={turn.id} ref={latest ? last : undefined} className="min-w-0 space-y-3">
              <div className="flex flex-col items-end gap-1">
                <p className="max-w-[88%] rounded-3xl rounded-br-md bg-pine-600 px-4 py-2.5 text-white [overflow-wrap:anywhere]">
                  <span className="sr-only">You asked: </span>
                  {turn.request.tool && (
                    <span className="mr-1.5 text-xs font-semibold uppercase tracking-wide opacity-85">Report ·</span>
                  )}
                  {turn.request.message}
                  {turn.request.model === 'retry' && retryModel && (
                    <span className="block text-xs opacity-85">with {retryModel}</span>
                  )}
                </p>
                {turn.request.page && (
                  <p className="max-w-[88%] truncate text-xs text-bark-500">Asked on {turn.request.page.label}</p>
                )}
              </div>
              <article
                aria-label={response ? `Answer: ${response.card.title}` : 'Answer'}
                aria-busy={turn.state === 'pending'}
                className="flex min-w-0 gap-2.5"
              >
                <span
                  aria-hidden
                  className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cream-200 font-display text-sm font-bold text-terracotta-600"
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
                          <span className="rounded-full bg-pine-100 px-2 py-0.5 text-pine-700">{guide ? 'Guide · no AI' : 'Live report · no AI'}</span>
                        ) : (
                          <span className="rounded-full bg-cream-200 px-2 py-0.5 text-bark-600">
                            AI summary{response.model ? ` · ${response.model}` : ''}
                          </span>
                        )}
                        {response.mode === 'model' && (
                          <span className="font-normal text-bark-500">Check the linked records before acting.</span>
                        )}
                      </p>
                      {guide && <h3 className="mb-1 font-display font-bold">{response.card.title}</h3>}
                      <Reply text={response.reply} />
                      {response.offer?.name === 'add_links' ? (
                        <div data-testid="admin-chat-link-intake" className="mt-2 rounded-2xl border border-cream-400/60 bg-white/70 p-3">
                          <LinkIntake
                            compact
                            initialText={response.offer.links.join('\n')}
                            initialFile={turn.screenshot}
                            onFollow={followLink}
                            onDone={(summary) => { finish(turn.id, { outcome: summary }); notify?.(); }}
                          />
                        </div>
                      ) : (
                        !guide && <ResultCard card={response.card} isAdmin={isAdmin} onFollow={followLink} />
                      )}
                      {(stronger || latest) && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {latest &&
                            tools(guide ? STARTERS : FOLLOW_UPS[response.tool]).map((name) => (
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

      <div className="max-h-[60%] shrink-0 overflow-y-auto border-t border-current/10 px-4 pb-3 pt-3">
        <form onSubmit={submit} className="flex items-end gap-2">
          <textarea
            ref={field}
            data-chat-autofocus="1"
            aria-label="Ask CampFit"
            aria-describedby={note}
            rows={1}
            maxLength={MAX_LINK_INPUT}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const image = [...event.clipboardData.files].find((file) => file.type.startsWith('image/'));
              if (!image) return;
              event.preventDefault();
              takeScreenshot(image);
            }}
            onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
            onDrop={(event) => {
              const image = [...event.dataTransfer.files].find((file) => file.type.startsWith('image/'));
              if (!image) return;
              event.preventDefault();
              takeScreenshot(image);
            }}
            placeholder={
              turns.length
                ? 'Ask a follow-up…'
                : context
                  ? `Ask about ${context.label.charAt(0).toLowerCase()}${context.label.slice(1)}…`
                  : 'What needs attention today?'
            }
            className="min-h-12 max-h-40 min-w-0 flex-1 resize-none rounded-2xl border border-cream-400/60 bg-white px-4 py-3 text-bark-700 placeholder:text-bark-400 focus:border-pine-400 focus:outline-none focus:ring-2 focus:ring-pine-300/50 [field-sizing:content]"
          />
          <button
            type="submit"
            aria-label="Ask"
            disabled={!input.trim() || pending}
            className="btn-primary min-h-12 shrink-0 px-4 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <SendHorizontal size={17} aria-hidden />
          </button>
        </form>
        {input.length > MAX_INPUT - 100 && !extractLinks(input).links.length && (
          <p className="mt-1 text-right text-xs tabular-nums text-bark-500" aria-live="polite">
            {Math.min(input.length, MAX_INPUT)}/{MAX_INPUT} characters{input.length > MAX_INPUT ? '. The rest will be left out.' : ''}
          </p>
        )}

        <button
          type="button"
          className={cn(quiet, 'mt-1 -ml-3')}
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => setMore((open) => !open)}
        >
          More reports
          <ChevronDown size={16} aria-hidden className={cn('transition-transform', more && 'rotate-180')} />
        </button>
        <div id={moreId} hidden={!more} className="mt-1 space-y-2">
          {extra.length > 0 && (
            <div role="group" aria-label="More reports" className="flex flex-wrap gap-2">
              {extra.map(reportButton)}
            </div>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!query.trim() || pending) return;
              ask('listing', query);
              setQuery('');
            }}
          >
            <input
              ref={lookup}
              type="search"
              aria-label="Camp name"
              placeholder="Camp name"
              maxLength={MAX_QUERY}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-cream-400/60 bg-white px-3 text-sm"
            />
            <button type="submit" className={cn(chip, 'shrink-0')} disabled={!query.trim() || pending}>
              <Search size={15} aria-hidden /> Look up listing
            </button>
          </form>
        </div>

        <p id={note} className="mt-2 text-xs leading-relaxed text-bark-500">
          {chat && chat.model !== 'standard'
            ? `Questions use ${modelName(chat.model)}. This choice only affects chat.`
            : status?.available
            ? `Typed questions are answered by ${status.standard}, the crawler model, using those reports.`
            : status || statusFailed
              ? 'AI answers are off right now, so typed questions get the closest live report.'
              : 'Typed questions are answered by the crawler model, using those reports.'}{' '}
          Paste camp links or a screenshot of them to add new camps.{' '}
          Don’t include family names, emails or other personal details. Chat history clears when you reload.
        </p>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
