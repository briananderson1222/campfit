'use client';

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronDown, ChevronUp, FileSearch, Globe, ImagePlus, Loader2, PanelRightClose, PanelRightOpen, RotateCcw, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { adminTheme } from './theme';
import { ADMIN_CHAT_ID, useAdminChat } from './admin-chat';
import { ChatReviewSlot, useOpenChatReview } from './chat-review';
import { ReviewCrawlTarget, CampRecrawl } from './chat-recrawl';
import { prepareChatAction } from '@/lib/admin/chat-mcp-client';
import type { ChatAction } from '@/lib/admin/chat-action-tools';
import { ChatEditCard } from './chat-edit-card';
import { isChatEditRequest, parseChatEdit } from '@/lib/admin/chat-edit';
import type { ChatModelChoice as ModelChoice } from '@/lib/admin/chat-types';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import {
  FINDING_LABELS,
  INVESTIGATE_MESSAGE_MAX,
  INVESTIGATE_TEXT_MAX,
  isFindingField,
  type Finding,
  type Investigation,
} from '@/lib/admin/investigate-types';

// Loaded only when someone opens the evidence form, never prefetched.
const EvidenceInput = dynamic(
  () => import('@/components/admin/evidence-input').then((mod) => mod.EvidenceInput),
  { ssr: false, loading: () => <p role="status" className={cn('text-xs', adminTheme.textMuted)}>Loading evidence form…</p> },
);

const ENDPOINT = '/api/admin/chat/investigate';
// Never offer more than the server accepts.
const MESSAGE_MAX = Math.min(600, INVESTIGATE_MESSAGE_MAX);
const EVIDENCE_MAX = Math.min(12000, INVESTIGATE_TEXT_MAX);
const MAX_TURNS = 30;
/** Matches TICKET_TTL_MINUTES on the server. */
const TICKET_MINUTES = 30;
/** How long a handoff waits for the new review to open. */
const HANDOFF_MS = 60_000;
const ANCHOR = 'investigate';

type Action = 'diagnose' | 'read' | 'extract' | 'ask';
type Source = Investigation['source'];
type Availability = { available: boolean; standard: string; retry?: string };

type Turn =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'note'; text: string }
  | { id: string; role: 'error'; text: string }
  | {
      id: string;
      role: 'assistant';
      action: Action;
      tool?: ChatAction;
      reply: string;
      source: Source;
      model?: string;
      details?: string[];
      facts: Finding[];
      ticket?: string;
      /** Proposal created from these facts, if any. */
      staged?: string;
    };

type AssistantTurn = Extract<Turn, { role: 'assistant' }>;

const SOURCE_LABEL: Record<Source, string> = {
  history: 'Review history',
  website: 'Saved website',
  screenshot: 'Your evidence',
};

const NAME_ONLY = new Set(['name', 'organizationName', 'websiteUrl', 'providerId', 'communitySlug', 'slug']);

const hashSubscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};
const hashSnapshot = () => window.location.hash;
const hashServer = () => '';

// The thread (questions, replies, tickets) is never written to sessionStorage,
// localStorage or any other store. It lives in component state and clears
// when you leave. The server keeps only quoted facts, as tickets. One exception: when
// you create a review here, the thread is handed in memory to that new review
// for the same person and camp, then dropped as soon as the review opens.
// Module memory is per tab and gone on reload. It is only touched in effects
// and event handlers, never during server rendering.
type Handoff = { viewer: string; campId: string; proposalId: string; turns: Turn[]; at: number };
let handoff: Handoff | null = null;

function offerHandoff(next: Handoff) {
  handoff = next;
}

function claimHandoff(viewer: string, campId: string, proposalId: string | undefined): Turn[] {
  const held = handoff;
  if (!held) return [];
  const mine = Boolean(proposalId) && held.viewer === viewer && held.campId === campId &&
    held.proposalId === proposalId && Date.now() - held.at < HANDOFF_MS;
  if (!mine) {
    handoff = null;
    return [];
  }
  // Dropped after this commit. Strict Mode's immediate remount still sees it.
  setTimeout(() => {
    if (handoff === held) handoff = null;
  }, 0);
  return held.turns;
}

function isFinding(value: unknown): value is Finding {
  if (!value || typeof value !== 'object') return false;
  const fact = value as Record<string, unknown>;
  return typeof fact.field === 'string' && typeof fact.value === 'string' && typeof fact.quote === 'string';
}

function readInvestigation(data: unknown): (Investigation & { ticket?: string }) | null {
  if (!data || typeof data !== 'object') return null;
  const body = data as Record<string, unknown>;
  if (typeof body.reply !== 'string') return null;
  const source = body.source === 'website' || body.source === 'screenshot' ? body.source : 'history';
  return {
    reply: body.reply,
    source,
    facts: Array.isArray(body.facts) ? body.facts.filter(isFinding) : [],
    model: typeof body.model === 'string' ? body.model : undefined,
    details: Array.isArray(body.details) ? body.details.filter((d): d is string => typeof d === 'string') : undefined,
    ticket: typeof body.ticket === 'string' && body.ticket ? body.ticket : undefined,
  };
}

async function postJson(body: Record<string, unknown>, signal?: AbortSignal): Promise<{ data: unknown; ok: boolean }> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const text = await res.text().catch(() => '');
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { data, ok: res.ok };
}

function errorOf(data: unknown, fallback: string) {
  const error = data && typeof data === 'object' ? (data as { error?: unknown }).error : undefined;
  return typeof error === 'string' && error.trim() ? error : fallback;
}

let sequence = 0;
function nextId() {
  sequence += 1;
  return `${Date.now().toString(36)}-${sequence}`;
}

function fieldLabel(field: string) {
  return isFindingField(field) ? FINDING_LABELS[field] : humanizeFieldName(field);
}

function listFields(fields: string[]) {
  const labels = fields.map(fieldLabel);
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

export function CampInvestigation({
  campId,
  campName,
  proposalId,
  proposalFields,
  freshDiscovery = false,
  draft = false,
  canInvestigate,
  originProposalId,
  originCreated = true,
  viewer,
  children,
}: {
  campId: string;
  campName?: string;
  /** Pending proposal on this surface, if any. */
  proposalId?: string;
  proposalFields?: string[];
  freshDiscovery?: boolean;
  draft?: boolean;
  /** Site admins read websites, add evidence and create reviews. Moderators diagnose and ask. */
  canInvestigate: boolean;
  /** Proposal this review was created from, so reviewers can go back to it. */
  originProposalId?: string;
  /** False when the origin is only the page this review was opened from. */
  originCreated?: boolean;
  /** Signed-in staff member. A thread is only handed to the same person. */
  viewer: string;
  /** The real review (Survey workbench) rendered under the conversation. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const panelId = useId();
  const hash = useSyncExternalStore(hashSubscribe, hashSnapshot, hashServer);
  // The conversation lives in the Ask CampFit panel. Outside the admin shell it
  // falls back to opening under the card.
  const chat = useAdminChat();
  const openReview = useOpenChatReview(proposalId);
  const registerPage = chat?.registerPage;
  const openChat = chat?.openChat;
  const notify = chat?.notify;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = chat ? chat.open && chat.mode === 'page' : userOpen ?? hash === `#${ANCHOR}`;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<Action | 'stage' | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [pastedFile, setPastedFile] = useState<File>();
  const [crawlTarget, setCrawlTarget] = useState<HTMLDivElement | null>(null);
  const [crawlTurn, setCrawlTurn] = useState<string>();
  const [edit, setEdit] = useState<string | null>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [availability, setAvailability] = useState<Availability | null | undefined>(undefined);
  const abort = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  // This page offers its investigation to the panel, as the panel's default.
  useEffect(() => registerPage?.({ kind: proposalId ? 'proposal' : 'camp', title: campName ?? '' }),
    [registerPage, proposalId, campName]);

  // A link to #investigate (from operations answers, or a review created here) opens it.
  useEffect(() => {
    if (hash !== `#${ANCHOR}`) return;
    if (openChat) openChat({ mode: 'page', focus: false });
    else setUserOpen(null);
  }, [hash, openChat]);

  // Only a review just created from this thread, by the same person, picks it up.
  useEffect(() => {
    setTurns(claimHandoff(viewer, campId, proposalId));
  }, [viewer, campId, proposalId]);

  useEffect(() => () => abort.current?.abort(), []);

  // Model labels are fetched once the conversation is opened, never before.
  useEffect(() => {
    if (!open || !canInvestigate || availability !== undefined) return;
    let cancelled = false;
    fetch('/api/admin/chat')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: unknown) => {
        if (cancelled || !data || typeof data !== 'object') return;
        const body = data as Record<string, unknown>;
        if (typeof body.available !== 'boolean' || typeof body.standard !== 'string') return;
        setAvailability({
          available: body.available,
          standard: body.standard,
          retry: typeof body.retry === 'string' && body.retry ? body.retry : undefined,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [availability, canInvestigate, open]);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns, busy]);

  // A discovery that found little beyond the name. A small update is normal.
  const sparse = freshDiscovery && Boolean(proposalFields && proposalFields.length > 0 &&
    (proposalFields.length <= 2 || proposalFields.every((field) => NAME_ONLY.has(field))));
  const diagnoseLabel = proposalId ? 'Why only these fields?' : 'What is missing here?';
  const choice = chat?.model ?? 'standard';
  const selectedModel = choice === 'standard' ? availability?.standard : choice.split('@')[0];
  const modelOff = availability?.available === false && choice === 'standard';
  const latestTurn = turns.at(-1);
  const latestTool = latestTurn?.role === 'assistant' ? latestTurn.tool : undefined;
  const lastRead = [...turns].reverse().find((turn): turn is AssistantTurn => turn.role === 'assistant' && turn.action === 'read');

  const intro = proposalId
    ? sparse
      ? `This discovery only found ${listFields(proposalFields ?? [])}. Ask why, then ${canInvestigate ? 'read the saved website or add a screenshot of the program page to collect quoted facts.' : 'ask an admin to read the saved website.'}`
      : 'Ask about this proposal’s evidence or look for facts the crawl missed.'
    : `Ask what is missing for ${campName ?? 'this camp'}${draft ? ' before publishing' : ''}${canInvestigate ? ', or find quoted facts on the saved website or a screenshot.' : '.'}`;
  const roleNote = canInvestigate
    ? 'Paste a screenshot to find missing details, or type “Change the city to Boulder” to preview an edit. Quoted facts need approval in Survey.'
    : 'Moderators can diagnose and ask. An admin reads websites, adds evidence and creates reviews.';
  const keptNote = canInvestigate
    ? `This thread isn’t saved. It clears when you leave, unless you go straight to a review you create here. Quoted facts are kept in the admin audit log and can become a review for ${TICKET_MINUTES} minutes.`
    : 'This thread isn’t saved. It clears when you leave.';

  const append = useCallback((...next: Turn[]) => setTurns((current) => [...current, ...next].slice(-MAX_TURNS)), []);

  async function run(action: Action, userText: string, extra: { text?: string; message?: string; model?: ModelChoice; context?: { reply: string; details?: string[] } } = {}) {
    if (busy) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    append({ id: nextId(), role: 'user', text: userText });
    setBusy(action);
    try {
      const { data, ok } = await postJson({
        campId, ...(proposalId ? { proposalId } : {}), action,
        ...(action !== 'diagnose' && choice !== 'standard' ? { model: choice } : {}), ...extra,
      }, controller.signal);
      const result = ok ? readInvestigation(data) : null;
      if (!result) {
        append({ id: nextId(), role: 'error', text: errorOf(data, 'CampFit could not answer. Try again.') });
        if (action === 'ask' && extra.message) setMessage(extra.message);
        return;
      }
      const id = nextId();
      const suggestion = action === 'ask' ? (data as { action?: ChatAction }).action : undefined;
      let tool: ChatAction | undefined;
      if (suggestion) {
        try {
          tool = await prepareChatAction(suggestion, campId, proposalId, canInvestigate, controller.signal);
        } catch {
          if (controller.signal.aborted) return;
          append({ id, role: 'error', text: 'I couldn’t prepare that action for this listing. Reload the page and try again.' });
          setMessage(userText);
          return;
        }
        if (controller.signal.aborted) return;
        if (tool.name === 'review_changes') openReview();
        if (tool.name === 'prepare_recrawl') setCrawlTurn(id);
        if (tool.name === 'edit_listing' && canInvestigate) setEdit(tool.command ?? '');
        if (tool.name === 'add_evidence' && canInvestigate) {
          setMessage(userText);
          setEvidenceOpen(true);
        }
      }
      append({ id, role: 'assistant', ...result, action, tool });
      if (action === 'extract' && result.model) {
        setMessage('');
        closeEvidence();
      }
      notify?.();
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return;
      append({ id: nextId(), role: 'error', text: 'CampFit could not be reached. Check your connection and try again.' });
      if (action === 'ask' && extra.message) setMessage(extra.message);
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setBusy(null);
      }
    }
  }

  function ask(event: FormEvent) {
    event.preventDefault();
    const text = message.trim().slice(0, MESSAGE_MAX);
    if (!text || busy) return;
    // Only a staff member's own typed request can open an edit preview.
    // Model replies, history and pasted evidence never pass through this parser.
    if (canInvestigate && isChatEditRequest(text) && parseChatEdit(text)) {
      const controller = new AbortController();
      abort.current = controller;
      setBusy('ask');
      append({ id: nextId(), role: 'user', text });
      void prepareChatAction({ name: 'edit_listing', command: text }, campId, proposalId, true, controller.signal)
        .then(() => { if (!controller.signal.aborted) setEdit(text); })
        .catch(() => {
          if (!controller.signal.aborted) append({ id: nextId(), role: 'error', text: 'I couldn’t prepare this edit. Reload the listing and try again.' });
        })
        .finally(() => { if (abort.current === controller) setBusy(null); });
      return;
    }
    setMessage('');
    if (/^(?:help|what can you (?:do|help (?:me )?with)|what can i do here)[?!.]*$/i.test(text)) {
      append({ id: nextId(), role: 'user', text }, { id: nextId(), role: 'note', text:
        (proposalId ? 'Ask me to show the proposed changes or recrawl this listing. ' : '') +
        (canInvestigate
          ? 'I can check crawl history, start a recrawl after confirmation, read the saved website or extract details from a screenshot. Try “Set registration status to waitlist” to preview a change before saving.'
          : 'I can explain the crawl history and help identify missing details. Site admins can read the website or add screenshot evidence.') });
      return;
    }
    const prior = [...turns].reverse().find((turn): turn is AssistantTurn => turn.role === 'assistant');
    const context = prior ? { reply: prior.reply, details: prior.details } : undefined;
    void run('ask', text, { message: text, context });
  }

  function read(model: ModelChoice) {
    const label = model === 'retry' ? availability?.retry : availability?.standard;
    void run('read', model === 'retry'
      ? `Read the saved website again${label ? ` with ${label}` : ' with the retry model'}`
      : 'Read the saved website', { model });
  }

  function extract(text: string) {
    const evidence = text.slice(0, EVIDENCE_MAX);
    if (!evidence.trim()) return;
    const instruction = message.trim().slice(0, MESSAGE_MAX);
    void run('extract', instruction || `Shared evidence (${evidence.length.toLocaleString()} characters)`, {
      text: evidence, ...(instruction ? { message: instruction } : {}),
    });
  }

  function closeEvidence() {
    setEvidenceOpen(false);
    setPastedFile(undefined);
  }

  useEffect(() => {
    if (edit === null && !evidenceOpen) return;
    toolsRef.current?.scrollTo({ top: 0 });
  }, [edit, evidenceOpen]);

  async function stage(turn: AssistantTurn, fields: string[]) {
    if (busy || !turn.ticket) return false;
    setBusy('stage');
    try {
      const { data, ok } = await postJson({
        action: 'stage', campId, ...(proposalId ? { proposalId } : {}), ticket: turn.ticket, fields, confirmed: true,
      });
      const created = data && typeof data === 'object' ? (data as { ok?: unknown; proposalId?: unknown }) : null;
      if (!ok || created?.ok !== true || typeof created.proposalId !== 'string' || !created.proposalId) {
        append({ id: nextId(), role: 'error', text: errorOf(data, 'The review was not created. Nothing changed.') });
        return false;
      }
      const newId = created.proposalId;
      const next: Turn[] = [
        ...turns.map((item) => (item.id === turn.id && item.role === 'assistant' ? { ...item, staged: newId } : item)),
        { id: nextId(), role: 'note' as const, text: `Created a separate review with ${fields.length} ${fields.length === 1 ? 'fact' : 'facts'}. Decide each one in Survey. Nothing is applied until you do.` },
      ].slice(-MAX_TURNS);
      setTurns(next);
      // In memory, for this person and the new review only. See claimHandoff.
      offerHandoff({ viewer, campId, proposalId: newId, turns: next, at: Date.now() });
      const from = proposalId ? `?from=${encodeURIComponent(proposalId)}` : '';
      router.push(`/admin/changes/${encodeURIComponent(newId)}${from}#${ANCHOR}`);
      return true;
    } catch {
      append({ id: nextId(), role: 'error', text: 'The review was not created. Check your connection and try again.' });
      return false;
    } finally {
      setBusy(null);
    }
  }

  function decline() {
    append({ id: nextId(), role: 'note', text: 'No review created. Nothing changed.' });
  }

  function cancelCrawl() {
    setCrawlTurn(undefined);
    append({ id: nextId(), role: 'note', text: 'Recrawl cancelled. No job was started.' });
  }

  function clear() {
    setCrawlTurn(undefined);
    setMessage('');
    abort.current?.abort();
    setBusy(null);
    setTurns([]);
  }

  const disabled = busy !== null;

  const inPanel = Boolean(chat);
  const showPanel = () => (openChat ? openChat({ mode: 'page' }) : setUserOpen(true));
  const summary = sparse
    ? `Only ${listFields(proposalFields ?? [])} found. Find out why.`
    : 'Diagnose this record and find quoted facts.';

  // The conversation, its actions and its composer. In the admin shell this is
  // shown in the Ask CampFit panel, but this component still owns it, so the
  // thread, the handoff and the review on the page are untouched by opening,
  // closing or switching the panel.
  const conversation = (
    <div
      data-testid="camp-investigation-panel"
      onKeyDown={(event) => {
        if (chat && event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          chat.closeChat();
        }
      }}
      className={cn('admin-investigation flex min-h-0 flex-col gap-3', inPanel ? 'flex-1 px-3 pb-3 pt-2.5' : 'px-3 pb-3 pt-3 sm:px-4')}
    >
      {originProposalId && (
        <p className={cn('flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-3 py-2 text-xs', adminTheme.surface)}>
          <span>{originCreated ? 'Created from another review. That proposal is unchanged.' : 'Opened from another review for this camp.'}</span>
          <Link prefetch={false} className="inline-flex min-h-6 items-center gap-1 font-semibold underline" href={`/admin/changes/${encodeURIComponent(originProposalId)}`}>
            <ArrowLeft aria-hidden className="h-3 w-3" /> {originCreated ? 'Back to original proposal' : 'Back to that proposal'}
          </Link>
        </p>
      )}

      <div
        ref={logRef}
        role="log"
        aria-label="Ask CampFit conversation"
        aria-live="polite"
        tabIndex={0}
        data-chat-autofocus="2"
        className={cn(
          'space-y-2 overflow-y-auto overscroll-contain rounded-xl bg-cream-100/60 p-2.5',
          inPanel ? 'min-h-24 flex-1' : 'max-h-[min(28rem,55dvh)]',
          'admin-surface border border-cream-300',
        )}
      >
        <Bubble>
          <p>{intro}</p>
          <details className={cn('mt-1 text-xs', adminTheme.textMuted)}>
            <summary className="cursor-pointer py-1 underline">Actions and privacy</summary>
            <p>{roleNote}</p>
            <p className={cn('mt-1 text-xs', adminTheme.textMuted)} data-testid="investigation-retention">{keptNote}</p>
          </details>
        </Bubble>
        {turns.map((turn) => {
          if (turn.role === 'user') return (
            <p key={turn.id} className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl bg-pine-600 px-3 py-2 text-sm text-cream-50 [overflow-wrap:anywhere]">
              {turn.text}
            </p>
          );
          if (turn.role === 'note') return (
            <p key={turn.id} role="status" className={cn('px-1 text-xs', adminTheme.textMuted)}>{turn.text}</p>
          );
          if (turn.role === 'error') return (
            <p key={turn.id} role="alert" className="max-w-[92%] rounded-2xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
              {turn.text}
            </p>
          );
          return (
            <Bubble key={turn.id} testId="investigation-reply">
              <p className={cn('mb-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide', adminTheme.textMuted)}>
                <SourceIcon source={turn.source} />
                <span>{SOURCE_LABEL[turn.source]}</span>
                {turn.model && <span className="font-normal normal-case tracking-normal">· {turn.model}</span>}
              </p>
              <p className="whitespace-pre-wrap">{turn.reply}</p>
              {!!turn.details?.length && (
                <ul className={cn('mt-1.5 list-disc space-y-0.5 pl-4 text-xs', adminTheme.textMuted)}>
                  {turn.details.map((detail, index) => <li key={index}>{detail}</li>)}
                </ul>
              )}
              {turn.id === crawlTurn && turn.tool?.name === 'prepare_recrawl' && (
                <div className="mt-2 border-t border-current/10 pt-2" ref={setCrawlTarget}>
                  {!proposalId && <CampRecrawl campId={campId} name={campName || 'this camp'} cancel={cancelCrawl} />}
                </div>
              )}
              {latestTurn === turn && turn.tool?.name === 'read_website' && canInvestigate && (
                <button type="button" className="btn-secondary mt-2 min-h-11 text-sm" disabled={disabled || modelOff} onClick={() => read(choice)}>
                  Read saved website
                </button>
              )}
              {turn.facts.length > 0 && (
                <FactPicker
                  turn={turn}
                  canStage={canInvestigate}
                  busy={disabled}
                  staging={busy === 'stage'}
                  keepsProposal={Boolean(proposalId)}
                  onStage={(fields) => stage(turn, fields)}
                  onDecline={decline}
                />
              )}
            </Bubble>
          );
        })}
        {busy && busy !== 'stage' && (
          <p role="status" className={cn('flex items-center gap-2 px-1 text-xs', adminTheme.textMuted)}>
            <Loader2 aria-hidden className="h-3.5 w-3.5 motion-safe:animate-spin" />
            {busy === 'read' ? 'Reading the saved website…' : busy === 'extract' ? 'Reading your evidence…' : 'Checking…'}
          </p>
        )}
      </div>

      <div ref={toolsRef} className={cn('admin-investigation-tools shrink-0 space-y-2.5', inPanel && 'overflow-y-auto overscroll-contain', inPanel && (edit !== null || evidenceOpen ? 'max-h-[73%]' : 'max-h-[55%]'))}>
        {edit !== null && canInvestigate ? (
          <ChatEditCard campId={campId} command={edit} onClose={() => setEdit(null)} onSaved={() => {
            setEdit(null);
            if (edit) setMessage('');
            append({ id: nextId(), role: 'note', text: 'Change saved. Check any pending suggestions against the updated listing.' });
            router.refresh();
          }} />
        ) : <>
        <div className="flex flex-wrap gap-1.5 empty:hidden" role="group" aria-label="Next steps" hidden={evidenceOpen}>
          {proposalId && latestTool?.name === 'review_changes' && <ChatReviewSlot proposalId={proposalId} campName={campName} />}
          {!turns.length && <Chip disabled={disabled} onClick={() => void run('diagnose', diagnoseLabel)}>
            <FileSearch aria-hidden className="h-3.5 w-3.5" /> {diagnoseLabel}
          </Chip>}
          {canInvestigate && (
            <>
              {latestTurn?.role === 'assistant' && latestTurn.action === 'diagnose' && <Chip disabled={disabled || modelOff} onClick={() => read(choice)}>
                <Globe aria-hidden className="h-3.5 w-3.5" /> Read saved website
              </Chip>}
              {lastRead && lastRead === latestTurn && availability?.retry && (
                <Chip disabled={disabled || modelOff} onClick={() => read('retry')}>
                  <RotateCcw aria-hidden className="h-3.5 w-3.5" /> Retry with {availability.retry}
                </Chip>
              )}
            </>
          )}
        </div>
        {canInvestigate && !evidenceOpen && (modelOff || (latestTurn?.role === 'assistant' && latestTurn.action === 'diagnose')) && (
          <p className={cn('text-xs', adminTheme.textMuted)}>
            {modelOff
              ? 'Model reading is off. You can still diagnose this record or preview an edit.'
              : `Reading uses the crawler model${selectedModel ? ` (${selectedModel})` : ''}.`}
          </p>
        )}

        {canInvestigate && evidenceOpen && (
          <div className="space-y-2" data-testid="investigation-evidence">
            <button type="button" onClick={closeEvidence}
              disabled={disabled} className={cn('min-h-10 px-2 text-sm underline', adminTheme.textMuted)}>
              Close evidence
            </button>
            {modelOff && <p role="status">Select an available model to extract details.</p>}
            <EvidenceInput onExtract={extract} busy={disabled || modelOff} pastedFile={pastedFile}
              instruction={message} onInstructionChange={setMessage} />
          </div>
        )}

        <form onSubmit={ask} hidden={evidenceOpen} className="space-y-1.5">
          <label htmlFor={`${panelId}-message`} className="sr-only">Ask CampFit about this camp</label>
          <textarea
            id={`${panelId}-message`}
            data-chat-autofocus="1"
            value={message}
            onPaste={(event) => {
              if (!canInvestigate || modelOff || event.clipboardData.getData('text/plain').trim()) return;
              const file = Array.from(event.clipboardData.files).find((f) => f.type.startsWith('image/'));
              if (!file) return;
              event.preventDefault();
              setPastedFile(file);
              setEvidenceOpen(true);
            }}
            onChange={(event) => setMessage(event.target.value.slice(0, MESSAGE_MAX))}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            maxLength={MESSAGE_MAX}
            rows={2}
            disabled={disabled}
            placeholder={proposalId ? 'Ask about this review or request a change…' : 'Ask about this camp or request a change…'}
            className={cn('block w-full resize-y rounded-xl border-cream-400 bg-white', adminTheme.input)}
          />
          <div className="flex flex-wrap items-center gap-2">
            {canInvestigate && (
              <button type="button" aria-label="Screenshot or paste" title="Screenshot or paste"
                disabled={disabled || modelOff} onClick={() => setEvidenceOpen(true)}
                className="admin-link grid size-11 shrink-0 place-items-center rounded-full hover:bg-pine-50 disabled:opacity-50">
                <ImagePlus aria-hidden size={19} />
              </button>
            )}
            <button type="submit" disabled={disabled || !message.trim()} className="btn-primary min-h-11 text-sm disabled:opacity-60">
              Ask
            </button>
            <span className={cn('text-xs tabular-nums max-[365px]:sr-only', adminTheme.textMuted)} aria-live="off">
              {message.length}/{MESSAGE_MAX}
            </span>
            {turns.length > 0 && (
              <button type="button" onClick={clear} className={cn('ml-auto min-h-9 text-xs underline', adminTheme.textMuted)}>
                Clear conversation
              </button>
            )}
          </div>
        </form>
        </>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4" data-testid="camp-investigation-surface">
      {/* The inline shortcut stays on the record. The conversation opens beside it. */}
      <section
        id={ANCHOR}
        aria-labelledby={`${panelId}-title`}
        className={cn('scroll-mt-20 rounded-2xl', adminTheme.panel)}
        data-testid="camp-investigation"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4">
          <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-pine-500 admin-link" />
          <div className="min-w-0 flex-1 basis-40">
            <h2 id={`${panelId}-title`} className={cn('text-sm font-semibold', adminTheme.textStrong)}>Ask CampFit</h2>
            <p className={cn('text-xs [overflow-wrap:anywhere]', adminTheme.textMuted)}>
              {open && inPanel
                ? 'Open in the Ask CampFit panel.'
                : turns.length
                  ? `${summary} Your conversation is still open.`
                  : summary}
            </p>
          </div>
          {!open && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                showPanel();
                void run('diagnose', diagnoseLabel);
              }}
              className={cn('min-h-9 rounded-full px-3 text-xs font-medium hover:border-pine-300', adminTheme.chip)}
            >
              {diagnoseLabel}
            </button>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={inPanel ? ADMIN_CHAT_ID : `${panelId}-body`}
            onClick={() => {
              if (open) {
                if (chat) chat.closeChat();
                else setUserOpen(false);
              } else showPanel();
            }}
            className={cn('inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium', adminTheme.textMuted)}
          >
            {inPanel
              ? open ? <PanelRightClose aria-hidden className="h-3.5 w-3.5" /> : <PanelRightOpen aria-hidden className="h-3.5 w-3.5" />
              : open ? <ChevronUp aria-hidden className="h-3.5 w-3.5" /> : <ChevronDown aria-hidden className="h-3.5 w-3.5" />}
            {open ? 'Hide chat' : 'Open chat'}
          </button>
        </div>

        {!inPanel && (
          <div id={`${panelId}-body`} hidden={!open} className="border-t border-cream-300/60">
            {conversation}
          </div>
        )}
      </section>
      {inPanel && chat?.slot && createPortal(conversation, chat.slot)}

      {children && (
        <ReviewCrawlTarget.Provider value={proposalId && crawlTarget && crawlTurn
          ? { proposalId, element: crawlTarget, cancel: cancelCrawl } : null}>
          <div data-testid="investigation-review-card">{children}</div>
        </ReviewCrawlTarget.Provider>
      )}
    </div>
  );
}

function Bubble({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="admin-surface-raised max-w-[96%] rounded-2xl px-3 py-2 text-sm shadow-sm [overflow-wrap:anywhere]">
      {children}
    </div>
  );
}

function Chip({ children, disabled, pressed, onClick }: { children: ReactNode; disabled?: boolean; pressed?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors hover:border-pine-300 disabled:opacity-50',
        adminTheme.chip,
        pressed && 'border-pine-400',
      )}
    >
      {children}
    </button>
  );
}

function SourceIcon({ source }: { source: Source }) {
  const Icon = source === 'website' ? Globe : source === 'screenshot' ? ImagePlus : FileSearch;
  return <Icon aria-hidden className="h-3 w-3" />;
}

function originText(turn: AssistantTurn) {
  const by = turn.model ? `, read by ${turn.model}` : '';
  if (turn.source === 'website') return `Quoted from the saved website${by}.`;
  if (turn.source === 'screenshot') return `Quoted from the text you shared${by}. Screenshots are read on this device and never uploaded.`;
  return 'Quoted from earlier crawls and reviews.';
}

function FactPicker({
  turn,
  canStage,
  busy,
  staging,
  keepsProposal,
  onStage,
  onDecline,
}: {
  turn: AssistantTurn;
  canStage: boolean;
  busy: boolean;
  staging: boolean;
  keepsProposal: boolean;
  onStage: (fields: string[]) => Promise<boolean>;
  onDecline: () => void;
}) {
  const groupId = useId();
  // Nothing is preselected. One fact per field.
  const [picked, setPicked] = useState<number[]>([]);
  const [confirming, setConfirming] = useState(false);
  const selectable = canStage && Boolean(turn.ticket) && !turn.staged;
  const fields = picked.map((index) => turn.facts[index]?.field).filter((field): field is string => Boolean(field));

  function toggle(index: number) {
    setConfirming(false);
    setPicked((current) => {
      if (current.includes(index)) return current.filter((item) => item !== index);
      const field = turn.facts[index]?.field;
      return [...current.filter((item) => turn.facts[item]?.field !== field), index];
    });
  }

  return (
    <fieldset className="mt-2 space-y-1.5" data-testid="investigation-facts" aria-describedby={`${groupId}-origin`}>
      <legend className="text-xs font-semibold">
        {selectable ? 'Quoted facts · choose any to review' : 'Quoted facts'}
      </legend>
      <p id={`${groupId}-origin`} className={cn('text-xs', adminTheme.textMuted)}>{originText(turn)}</p>
      <ul className="space-y-1.5">
        {turn.facts.map((fact, index) => {
          const body = (
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold">{fieldLabel(fact.field)}</span>
              <span className="block">{fact.value}</span>
              <q className={cn('mt-0.5 block border-l-2 border-pine-300 pl-2 text-xs italic', adminTheme.textMuted)}>{fact.quote}</q>
            </span>
          );
          return (
            <li key={`${fact.field}-${index}`} className={cn('rounded-xl px-2.5 py-2', adminTheme.surface)} data-testid="investigation-fact">
              {selectable ? (
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0 accent-pine-600"
                    checked={picked.includes(index)}
                    disabled={busy}
                    onChange={() => toggle(index)}
                    aria-label={`${fieldLabel(fact.field)}: ${fact.value}`}
                  />
                  {body}
                </label>
              ) : <div className="flex items-start gap-2">{body}</div>}
            </li>
          );
        })}
      </ul>

      {turn.staged ? (
        <p className="text-xs">
          Review created.{' '}
          <Link prefetch={false} className="font-semibold underline" href={`/admin/changes/${encodeURIComponent(turn.staged)}#${ANCHOR}`}>Open it in Survey</Link>
        </p>
      ) : !canStage ? (
        <p className={cn('text-xs', adminTheme.textMuted)}>An admin can turn these facts into a review.</p>
      ) : !turn.ticket ? (
        <p className={cn('text-xs', adminTheme.textMuted)}>These facts can’t be staged. Ask again to refresh them.</p>
      ) : confirming ? (
        <div role="group" aria-label="Confirm new review" className="space-y-2 rounded-xl border border-pine-300 p-2.5">
          <p className="text-xs">
            Create a separate review with {fields.length} {fields.length === 1 ? 'fact' : 'facts'} ({fields.map(fieldLabel).join(', ')})?
            {' '}The listing does not change until you apply it in Survey.{keepsProposal ? ' This proposal stays open as it is.' : ''}
            {' '}The quotes go with it as suggestions to check. They can’t verify the listing.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              className="btn-primary min-h-9 gap-1.5 text-sm"
              onClick={async () => {
                if (await onStage(fields)) setPicked([]);
                setConfirming(false);
              }}
            >
              {staging && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
              Create review
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-secondary min-h-9 text-sm"
              onClick={() => {
                setConfirming(false);
                setPicked([]);
                onDecline();
              }}
            >
              Don’t create
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy || picked.length === 0}
          onClick={() => setConfirming(true)}
          className="btn-secondary min-h-9 text-sm disabled:opacity-50"
        >
          {picked.length ? `Review ${picked.length} selected` : 'Select facts to review'}
        </button>
      )}
    </fieldset>
  );
}
