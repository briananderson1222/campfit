'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { Sparkles, X } from 'lucide-react';
import { chatPageForPath, type ChatPage } from '@/lib/admin/chat-page';
import { useHydrated } from '@/lib/use-hydrated';
import { cn } from '@/lib/utils';
import type { ChatModelChoice } from '@/lib/admin/chat-types';
import { ChatModelPicker } from './chat-model-picker';

/** The panel's element id, for `aria-controls` on anything that opens it. */
export const ADMIN_CHAT_ID = 'admin-chat';
/** Opens the panel on Operations from code that has no access to the context. */
export const ASK_EVENT = 'campfit:ask';
const ASK_HASH = '#ask';
/** Below this width the panel covers the page, so it opens as a modal. */
const COVERING = '(width < 40rem)';

export type ChatMode = 'page' | 'general';

/** A camp or proposal investigation shown on the current page. */
export type PageInvestigation = { kind: 'camp' | 'proposal'; title: string };

type OpenOptions = { mode?: ChatMode; focus?: boolean };

type AdminChat = {
  open: boolean;
  model: ChatModelChoice;
  /** What the panel shows: this page's investigation, or the operations chat. */
  mode: ChatMode;
  /** The investigation on this page, if any. */
  page: PageInvestigation | null;
  /** Static context for the current admin page. Undefined on the dashboard and private pages. */
  context: ChatPage | undefined;
  /** Where the page's investigation renders its conversation. */
  slot: HTMLDivElement | null;
  openChat: (options?: OpenOptions) => void;
  closeChat: () => void;
  setMode: (mode: ChatMode) => void;
  registerPage: (page: PageInvestigation) => () => void;
  /** An answer arrived. Marks the launcher when the panel is closed. */
  notify: () => void;
  /** A link in the panel was followed. On small screens the panel steps aside. */
  followLink: () => void;
};

const Context = createContext<AdminChat | null>(null);

/** Null outside the admin shell. */
export function useAdminChat() {
  return useContext(Context);
}

function visible(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element.isConnected && element.getClientRects().length > 0;
}

/**
 * One Ask CampFit for every admin page: a launcher in the bottom-right corner
 * and a panel anchored to it. On wide screens the panel is non-modal and the
 * page stays usable beside it; on narrow screens it covers the page as a modal.
 * The operations conversation lives here, so it survives moving between admin
 * pages. A camp or proposal page renders its own investigation into the panel
 * (see CampInvestigation), so that thread and its actions stay with the page.
 */
export function AdminChatProvider({
  operations,
  className,
  children,
}: {
  /** The operations chat. Mounted the first time Operations is opened. */
  operations: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const hydrated = useHydrated();
  const context = useMemo(() => chatPageForPath(pathname ?? ''), [pathname]);
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState<ChatModelChoice>('standard');
  const [preferred, setPreferred] = useState<ChatMode>('page');
  const [page, setPage] = useState<PageInvestigation | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [unread, setUnread] = useState(false);
  const [covering, setCovering] = useState(false);
  const [operationsMounted, setOperationsMounted] = useState(false);
  const mode: ChatMode = page && preferred === 'page' ? 'page' : 'general';

  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const general = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const wantsFocus = useRef(false);
  const restoreFocus = useRef(false);
  const openRef = useRef(false);
  const titleId = useId();
  const unreadId = useId();

  // Once Operations has been shown it stays mounted, so its conversation survives.
  const showOperations = operationsMounted || (open && mode === 'general');

  useEffect(() => {
    openRef.current = open;
    if (showOperations) setOperationsMounted(true);
  }, [open, showOperations]);

  const openChat = useCallback((options: OpenOptions = {}) => {
    if (options.mode) setPreferred(options.mode);
    const active = document.activeElement;
    if (!openRef.current && active && !dialog.current?.contains(active)) opener.current = active;
    wantsFocus.current = options.focus ?? true;
    setUnread(false);
    setOpen(true);
  }, []);

  const closeChat = useCallback(() => {
    const active = document.activeElement;
    restoreFocus.current = !active || active === document.body || Boolean(dialog.current?.contains(active));
    setOpen(false);
  }, []);

  const setMode = useCallback((next: ChatMode) => {
    setPreferred(next);
    wantsFocus.current = true;
  }, []);

  const registerPage = useCallback((next: PageInvestigation) => {
    setPage(next);
    // A camp or proposal page starts on its own investigation.
    setPreferred('page');
    // Following a link inside the open panel (a new review, or back to the original)
    // removes the focused control with the old page. Pick it up in the new thread.
    const active = document.activeElement;
    if (openRef.current && (!active || active === document.body)) wantsFocus.current = true;
    return () => setPage((current) => (current === next ? null : current));
  }, []);

  const notify = useCallback(() => {
    if (!openRef.current) setUnread(true);
  }, []);

  const followLink = useCallback(() => {
    if (window.matchMedia(COVERING).matches) setOpen(false);
  }, []);

  useEffect(() => {
    const query = window.matchMedia(COVERING);
    const update = () => setCovering(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  // `#ask` on any admin page (and the old /admin#ask links) opens Operations.
  useEffect(() => {
    const check = () => {
      if (window.location.hash === ASK_HASH) openChat({ mode: 'general' });
    };
    const ask = () => openChat({ mode: 'general' });
    check();
    // After a client navigation the hash can land a frame after the path.
    const frame = window.requestAnimationFrame(check);
    window.addEventListener('hashchange', check);
    window.addEventListener(ASK_EVENT, ask);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', check);
      window.removeEventListener(ASK_EVENT, ask);
    };
  }, [pathname, openChat]);

  // During a read, disabling its button can drop focus to the document.
  // Leave Escape to any other control the user has focused on the page.
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.target === document.body && event.key === 'Escape' && !event.defaultPrevented) closeChat();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, closeChat]);

  // Keep the native dialog in step with state, and modal only where it covers the page.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!open) {
      if (element.open) element.close();
      if (restoreFocus.current) {
        restoreFocus.current = false;
        (visible(opener.current) ? opener.current : launcher.current)?.focus();
      }
      opener.current = null;
      return;
    }
    if (element.open && element.matches(':modal') !== covering) element.close();
    if (!element.open) {
      if (covering) element.showModal();
      else element.show();
    }
  }, [open, covering]);

  // Move focus into the panel when someone opens it or switches what it shows.
  useEffect(() => {
    if (!open || !wantsFocus.current) return;
    wantsFocus.current = false;
    const section = mode === 'page' ? slot : general.current;
    const target =
      section?.querySelector<HTMLElement>('[data-chat-autofocus="1"]:not(:disabled)') ??
      section?.querySelector<HTMLElement>('[data-chat-autofocus="2"]') ??
      closeButton.current;
    target?.focus({ preventScroll: true });
  }, [open, mode, page, slot, showOperations]);

  const value = useMemo<AdminChat>(
    () => ({ open, mode, model, page, context, slot, openChat, closeChat, setMode, registerPage, notify, followLink }),
    [open, mode, model, page, context, slot, openChat, closeChat, setMode, registerPage, notify, followLink],
  );

  const pageLabel = page?.kind === 'proposal' ? 'This review' : 'This camp';

  return (
    <Context.Provider value={value}>
      <div className={className} data-admin-chat={open ? 'open' : undefined}>
        {children}

        <button
          ref={launcher}
          disabled={!hydrated}
          type="button"
          hidden={open}
          onClick={() => openChat()}
          aria-label="Ask CampFit"
          aria-describedby={unread ? unreadId : undefined}
          aria-expanded={open}
          aria-controls={ADMIN_CHAT_ID}
          title="Ask CampFit"
          data-testid="admin-chat-launcher"
          className="admin-chat-ui fixed bottom-[calc(1rem+var(--safe-bottom))] right-[calc(1rem+var(--safe-right))] z-40 grid h-13 w-13 place-items-center rounded-full bg-pine-600 text-white shadow-lg shadow-black/20 ring-1 ring-black/10 transition-transform hover:bg-pine-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine-500 motion-safe:hover:scale-105 dark:bg-pine-200 dark:text-pine-900 dark:ring-white/10 dark:hover:bg-pine-100"
        >
          <Sparkles size={22} aria-hidden />
          {unread && (
            <span
              data-testid="admin-chat-unread"
              className="absolute right-0 top-0 h-3.5 w-3.5 rounded-full bg-terracotta-500 ring-2 ring-cream-50 dark:ring-[var(--night-canvas)]"
            >
              <span id={unreadId} className="sr-only">
                New answer
              </span>
            </span>
          )}
        </button>

        <dialog
          ref={dialog}
          id={ADMIN_CHAT_ID}
          aria-labelledby={titleId}
          data-testid="admin-chat-panel"
          onCancel={(event) => {
            event.preventDefault();
            closeChat();
          }}
          onClose={() => {
            // Also reached when the browser closes a modal on its own. A breakpoint
            // switch reopens the dialog before this runs, so that one is ignored.
            if (!dialog.current?.open) setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            event.preventDefault();
            closeChat();
          }}
          className={cn(
            'admin-workspace admin-chat-ui z-40 m-0 max-h-none max-w-none flex-col overflow-hidden border-0 bg-cream-50 p-0 text-bark-700 open:flex',
            'dark:bg-[var(--night-panel)] dark:text-cream-200 backdrop:bg-black/40',
            // Narrow screens: the whole viewport, inside the safe areas.
            'fixed inset-0 h-dvh w-full pb-[var(--safe-bottom)] pl-[var(--safe-left)] pr-[var(--safe-right)] pt-[var(--safe-top)]',
            // Wider screens: a panel anchored where the launcher sits.
            'sm:inset-auto sm:bottom-[calc(1rem+var(--safe-bottom))] sm:right-[calc(1rem+var(--safe-right))] sm:h-[min(44rem,calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom)))] sm:w-[min(26rem,calc(100vw-2rem-var(--safe-left)-var(--safe-right)))] 2xl:h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom))] sm:rounded-3xl sm:border sm:border-cream-400/70 sm:p-0 sm:shadow-2xl sm:shadow-black/20 dark:sm:border-[var(--night-line)]',
          )}
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-current/10 py-1.5 pl-4 pr-1.5">
            <Sparkles size={18} aria-hidden className="hidden shrink-0 text-terracotta-600 min-[370px]:block" />
            <h2 id={titleId} className="min-w-0 flex-1 truncate font-display text-base font-bold">
              Ask CampFit
            </h2>
            {open && <ChatModelPicker value={model} onChange={setModel} />}
            <button
              ref={closeButton}
              type="button"
              onClick={closeChat}
              aria-label="Close Ask CampFit"
              title="Close (Esc)"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-bark-500 hover:bg-cream-200 hover:text-bark-700"
            >
              <X size={20} aria-hidden />
            </button>
          </div>

          {page && (
            <div className="shrink-0 px-3 pt-2.5">
              <div role="group" aria-label="Chat about" className="grid grid-cols-2 gap-1 rounded-2xl bg-cream-200 p-1">
                {(['page', 'general'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={mode === option}
                    onClick={() => option !== mode && setMode(option)}
                    className={cn(
                      'min-h-11 rounded-xl px-2 text-sm font-semibold transition-colors',
                      mode === option
                        ? 'bg-white text-pine-700 shadow-sm'
                        : 'text-bark-500 hover:bg-cream-100 hover:text-bark-700',
                    )}
                  >
                    {option === 'page' ? pageLabel : 'Operations'}
                  </button>
                ))}
              </div>
              {mode === 'page' && page.title && (
                <p className="mt-1.5 truncate px-1 text-xs text-bark-500" title={page.title}>
                  {page.kind === 'proposal' ? 'Proposed change to ' : ''}
                  <strong className="font-semibold text-bark-600">{page.title}</strong>
                </p>
              )}
            </div>
          )}

          <div ref={setSlot} hidden={mode !== 'page'} className="flex min-h-0 flex-1 flex-col" />
          <div ref={general} hidden={mode !== 'general'} className="flex min-h-0 flex-1 flex-col">
            {showOperations && operations}
          </div>
        </dialog>
      </div>
    </Context.Provider>
  );
}
