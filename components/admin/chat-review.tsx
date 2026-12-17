'use client';

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ClipboardCheck, PanelBottomClose, PanelLeft } from 'lucide-react';
import { useAdminChat } from './admin-chat';
import { cn } from '@/lib/utils';

/*
 * One Survey card, two places to work on it.
 *
 * The review page renders its decision card (Survey, notes and the apply,
 * keep, next and reject buttons) once, inside a host element. When staff
 * ask to see the proposed changes, that same host element is moved into
 * the chat; when they go back to the page, close the chat or switch it away
 * from this review, it is moved home again. React keeps rendering the card
 * where it always did, so nothing remounts: unsaved corrections, notes, saved
 * event counts and every guard in ReviewPanel stay exactly as they were. The
 * chat never renders a second copy and never acts for the reviewer.
 */

type Card = { proposalId: string; host: HTMLElement; home: HTMLElement };
type Target = { proposalId: string; element: HTMLElement; focus: (what: 'heading' | 'button') => void };
type Placement = 'page' | 'chat';
/** Where focus goes once the card has moved. */
type Pending = 'chat' | 'page' | 'slot';

type ChatReview = {
  /** Where the card is shown right now. */
  placement: Placement;
  /** The proposal whose card is on this page, if any. */
  cardProposalId: string | null;
  /** Short progress line for the chat button, from ReviewPanel. */
  status: string | null;
  /** Staff chose where to review: in the chat, or back on the page. */
  show: (where: Placement) => void;
  /** Fold the card away in the chat. It goes back to the page, which is not scrolled. */
  hide: () => void;
  registerCard: (card: Card) => () => void;
  registerTarget: (target: Target) => () => void;
  setStatus: (proposalId: string, status: string | null) => void;
};

const Context = createContext<ChatReview | null>(null);

export function useReviewInChat() {
  return useContext(Context)?.placement === 'chat';
}

/** Only open the workbench in response to an action for this proposal. */
export function useOpenChatReview(proposalId?: string) {
  const review = useContext(Context);
  return () => {
    if (proposalId && review?.cardProposalId === proposalId) review.show('chat');
  };
}

function moveInto(parent: HTMLElement, node: HTMLElement) {
  if (node.parentNode !== parent) parent.appendChild(node);
}

/**
 * Wraps the review page (CampInvestigation and ReviewPanel) so the chat and
 * the page share one decision card.
 */
export function ChatReviewProvider({ children }: { children: ReactNode }) {
  const chat = useAdminChat();
  const [wanted, setWanted] = useState(false);
  const [card, setCard] = useState<Card | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [status, setStatusState] = useState<{ proposalId: string; text: string | null } | null>(null);
  const pendingFocus = useRef<Pending | null>(null);
  const cardRef = useRef<Card | null>(null);

  // The chat shows this review only while it is open on this review. Anywhere
  // else (closed, Operations, another proposal), the card is on the page.
  const placement: Placement =
    wanted && chat?.open && chat.mode === 'page' && card && target && target.proposalId === card.proposalId
      ? 'chat'
      : 'page';

  const show = useCallback(
    (where: Placement) => {
      pendingFocus.current = where;
      setWanted(where === 'chat');
      // On narrow screens the chat covers the page, so step aside for it.
      if (where === 'page') chat?.followLink();
    },
    [chat],
  );

  const hide = useCallback(() => {
    pendingFocus.current = 'slot';
    setWanted(false);
  }, []);

  const registerCard = useCallback((next: Card) => {
    cardRef.current = next;
    setCard(next);
    return () => {
      if (cardRef.current === next) cardRef.current = null;
      setCard((current) => (current === next ? null : current));
    };
  }, []);

  const registerTarget = useCallback((next: Target) => {
    setTarget(next);
    return () => {
      // The chat is going away with the card inside: send it home now, not a render later.
      const current = cardRef.current;
      if (current && next.element.contains(current.host)) moveInto(current.home, current.host);
      setTarget((value) => (value === next ? null : value));
    };
  }, []);

  const setStatus = useCallback((proposalId: string, text: string | null) => {
    setStatusState((current) =>
      current?.proposalId === proposalId && current.text === text ? current : { proposalId, text },
    );
  }, []);

  // Move the one card to where it belongs. Runs before paint.
  useLayoutEffect(() => {
    if (!card) return;
    if (placement === 'chat' && target) moveInto(target.element, card.host);
    else moveInto(card.home, card.host);
    const focus = pendingFocus.current;
    if (focus === 'slot' && placement === 'page') {
      pendingFocus.current = null;
      target?.focus('button');
      return;
    }
    if (focus !== placement) return;
    pendingFocus.current = null;
    if (placement === 'chat') {
      target?.focus('heading');
      target?.element.scrollTo?.({ top: 0 });
    } else {
      card.host.focus({ preventScroll: true });
      card.host.scrollIntoView({ block: 'start' });
    }
  }, [card, target, placement]);

  const cardProposalId = card?.proposalId ?? null;
  const value = useMemo<ChatReview>(
    () => ({
      placement,
      cardProposalId,
      status: status && status.proposalId === cardProposalId ? status.text : null,
      show,
      hide,
      registerCard,
      registerTarget,
      setStatus,
    }),
    [placement, cardProposalId, status, show, hide, registerCard, registerTarget, setStatus],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * The movable part of ReviewPanel. Without a ChatReviewProvider it renders in
 * place like any other wrapper.
 */
export function ChatReviewHost({
  proposalId,
  campName,
  status,
  children,
}: {
  proposalId: string;
  campName?: string;
  /** Short progress line for the chat button, e.g. "2 of 3 decisions saved". */
  status?: string;
  children: ReactNode;
}) {
  const review = useContext(Context);
  const chat = useAdminChat();
  const home = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const registerCard = review?.registerCard;
  const setStatus = review?.setStatus;
  const inChat = review?.placement === 'chat' && review.cardProposalId === proposalId;

  useLayoutEffect(() => {
    const homeElement = home.current;
    const hostElement = host.current;
    if (!registerCard || !homeElement || !hostElement) return;
    const unregister = registerCard({ proposalId, home: homeElement, host: hostElement });
    return () => {
      // Back home before React removes this subtree, so nothing is left in the chat.
      moveInto(homeElement, hostElement);
      unregister();
    };
  }, [registerCard, proposalId]);

  useLayoutEffect(() => {
    setStatus?.(proposalId, status ?? null);
  }, [setStatus, proposalId, status]);

  // Inside the chat this card is still part of the page's React tree, so the
  // panel never hears its keys. Escape closes the chat as it does everywhere else.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!inChat || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    chat?.closeChat();
  };

  return (
    <>
      {inChat && (
        <div
          role="status"
          data-testid="chat-review-away"
          className="glass-panel admin-surface-raised flex flex-wrap items-center gap-x-3 gap-y-2 p-4 text-sm"
        >
          <ClipboardCheck aria-hidden className="h-4 w-4 shrink-0 text-pine-500 admin-link" />
          <span className="min-w-0 flex-1 basis-48">
            Review changes is open in Ask CampFit{status ? ` · ${status}` : ''}.
          </span>
          <button type="button" onClick={() => review?.show('page')} className="btn-secondary min-h-10 text-sm">
            <PanelLeft aria-hidden className="h-4 w-4" />
            Show here
          </button>
        </div>
      )}
      {/* `home` only ever contains `host`; React never moves either. */}
      <div ref={home} data-chat-review-home="">
        <div
          ref={host}
          tabIndex={-1}
          role="region"
          aria-label={`Review changes${campName ? ` to ${campName}` : ''}`}
          data-testid="review-decision-card"
          data-placement={inChat ? 'chat' : 'page'}
          onKeyDown={onKeyDown}
          className={cn(
            'scroll-mt-20 space-y-6 outline-none @container',
            // Tighter in the chat panel: one column, smaller padding.
            inChat && [
              'space-y-4 text-sm [&_.glass-panel]:rounded-2xl [&_.glass-panel]:p-3 sm:[&_#review-choices]:p-3',
              "[&_[class~='sm:grid-cols-2']]:grid-cols-1",
            ],
          )}
        >
          {children}
        </div>
      </div>
    </>
  );
}

/**
 * Mounted in the chat's "This review" conversation. Offers the page's own
 * Survey card and shows it here when staff ask for it.
 */
export function ChatReviewSlot({ proposalId, campName }: { proposalId: string; campName?: string }) {
  const review = useContext(Context);
  const chat = useAdminChat();
  // State, not a ref: the target re-registers if this element is ever replaced.
  const [placeholder, setPlaceholder] = useState<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const placeholderId = useId();
  const registerTarget = review?.registerTarget;

  useLayoutEffect(() => {
    if (!registerTarget || !placeholder) return;
    return registerTarget({
      proposalId,
      element: placeholder,
      focus: (what) => (what === 'heading' ? heading.current : opener.current)?.focus({ preventScroll: true }),
    });
  }, [registerTarget, proposalId, placeholder]);

  // Only this proposal's own card. A different or closed review offers nothing.
  // Only inside the Ask CampFit panel: an inline conversation has nowhere to move it.
  const offered = Boolean(chat && review && review.cardProposalId === proposalId);
  const open = offered && review?.placement === 'chat';

  return (
    <section
      hidden={!offered}
      aria-labelledby={open ? headingId : undefined}
      aria-label={open ? undefined : 'Review changes'}
      data-testid="chat-review"
      className="admin-review-slot space-y-2"
    >
      {offered && review && (open ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3
            ref={heading}
            id={headingId}
            tabIndex={-1}
            className="min-w-0 flex-1 basis-32 truncate text-sm font-semibold outline-none"
            title={campName}
          >
            Review changes{campName ? <span className="sr-only"> to {campName}</span> : null}
          </h3>
          <button
            type="button"
            onClick={() => review.show('page')}
            className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-medium underline"
          >
            <PanelLeft aria-hidden className="h-3.5 w-3.5" />
            Show on page
          </button>
          <button
            type="button"
            aria-expanded
            aria-controls={placeholderId}
            onClick={review.hide}
            aria-label="Hide review changes"
            title="Hide review"
            className="grid h-10 w-10 place-items-center rounded-lg text-bark-500 hover:bg-cream-200"
          >
            <PanelBottomClose aria-hidden className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          ref={opener}
          type="button"
          aria-expanded={false}
          aria-controls={placeholderId}
          onClick={() => review.show('chat')}
          className="btn-primary flex min-h-11 w-full flex-wrap items-center justify-center gap-x-2 text-sm"
        >
          <ClipboardCheck aria-hidden className="h-4 w-4 shrink-0" />
          <span>Review changes</span>
          {chat?.open && review.status && <span className="text-xs font-normal opacity-90">· {review.status}</span>}
        </button>
      ))}
      {/* Always the same element: the page's card is moved in and out of it. */}
      <div
        ref={setPlaceholder}
        id={placeholderId}
        hidden={!open}
        data-testid="chat-review-card"
        className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl"
      />
    </section>
  );
}
