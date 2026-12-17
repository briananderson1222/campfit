'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ReviewItem } from '@kontourai/survey';
import { parseHostedReviewRequest, renderHostedReviewCard } from '@kontourai/survey/review-card';
import { useHydrated } from '@/lib/use-hydrated';
import { adminTheme } from './theme';

/**
 * One unresolved Survey field, rendered by the package's hosted review card
 * inside a fully sandboxed iframe, with a parent-side human confirmation.
 *
 * Trust model:
 * - The iframe (opaque origin, `allow-scripts` only) can only *ask*. Its
 *   message never writes anything; it only swaps the iframe for a
 *   confirmation drawn here from trusted props.
 * - `onDecision` runs once, and only from the confirm button in this
 *   component. It records a decision. Saving to the camp is still the separate
 *   Apply & Resolve step.
 */

export type HostedReviewDecision = 'accept' | 'hold';

export const HOSTED_REVIEW_DECISIONS: readonly HostedReviewDecision[] = Object.freeze(['accept', 'hold'] as const);

export const HOSTED_REVIEW_DECISION_LABELS: Readonly<Record<HostedReviewDecision, string>> = Object.freeze({
  accept: 'Use suggestion',
  hold: 'Keep current',
});

/** Ignore requests that arrive this soon after the card loads (click-through from the button that opened it). */
export const HOSTED_REVIEW_SETTLE_MS = 400;
/** The confirm button stays inert this long so a double click on the card can't land on it. */
export const HOSTED_REVIEW_ARM_MS = 700;

/**
 * Extra policy for the card document. The package card is self-contained, so
 * blocking every fetch, form post, and remote image costs nothing and keeps it
 * that way even if the markup changes. A meta policy can only tighten the card's own.
 */
const CARD_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; " +
  "connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'";
const CARD_POLICY_META = `<meta http-equiv="Content-Security-Policy" content="${CARD_POLICY}">`;

export function withCardPolicy(html: string): string {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + CARD_POLICY_META + html.slice(head.index + head[0].length);
  // No <head>: keep any doctype first so the card doesn't fall into quirks mode.
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + CARD_POLICY_META + html.slice(doctype[0].length);
  return CARD_POLICY_META + html;
}

/** Plain text for a trusted field value. React escapes it; nothing here is parsed as HTML. */
export function hostedReviewValueText(value: unknown): string {
  if (value === null || value === undefined) return 'Not set';
  if (typeof value === 'string') return value.trim() === '' ? 'Not set' : value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (Array.isArray(value) && value.every((v) => ['string', 'number', 'boolean'].includes(typeof v)))
    return value.length ? value.join(', ') : 'None';
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return 'Unavailable';
  }
}

function fingerprintOf(parts: unknown[]): string | null {
  try {
    return JSON.stringify(parts);
  } catch {
    return null;
  }
}

function secureUuid(): string | null {
  if (typeof window === 'undefined') return null;
  const c = globalThis.crypto;
  return c && typeof c.randomUUID === 'function' ? c.randomUUID() : null;
}

function frameIsShown(frame: HTMLIFrameElement): boolean {
  if (document.visibilityState !== 'visible') return false;
  // Catches a collapsed chat panel or `hidden` ancestor. Browsers without
  // checkVisibility rely on the focus requirement instead.
  return typeof frame.checkVisibility === 'function'
    ? frame.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    : true;
}

type Phase =
  | { kind: 'card' }
  | { kind: 'confirm'; decision: HostedReviewDecision; armed: boolean }
  | { kind: 'done'; decision: HostedReviewDecision }
  | { kind: 'unavailable'; reason: string };

type Props = {
  item: ReviewItem;
  campName: string;
  label: string;
  current: unknown;
  proposed: unknown;
  onDecision: (decision: HostedReviewDecision) => void;
  onClose: () => void;
};

export function HostedReviewCard({ item, campName, label, current, proposed, onDecision, onClose }: Props) {
  const hydrated = useHydrated();
  const headingId = useId();
  // Fresh per mount; the parent keys this component by session and journal length.
  const [binding] = useState(secureUuid);
  // The card and the confirmation describe the field as it was when this card opened.
  const [snapshot] = useState(() => ({
    item,
    campName,
    label,
    current,
    proposed,
    fingerprint: fingerprintOf([item, campName, label, current, proposed]),
  }));
  const fingerprint = useMemo(
    () => fingerprintOf([item, campName, label, current, proposed]),
    [item, campName, label, current, proposed],
  );
  const stale = snapshot.fingerprint === null || fingerprint !== snapshot.fingerprint;

  const [phase, setPhase] = useState<Phase>(() =>
    snapshot.fingerprint === null
      ? { kind: 'unavailable', reason: 'This field can’t be shown in a review card.' }
      : { kind: 'card' },
  );
  const [closed, setClosed] = useState(false);

  const srcDoc = useMemo(() => {
    if (!binding) return null;
    try {
      return withCardPolicy(
        renderHostedReviewCard({
          item: snapshot.item,
          binding,
          title: `${snapshot.label} · ${snapshot.campName}`,
          allowedDecisions: HOSTED_REVIEW_DECISIONS,
        }),
      );
    } catch {
      return null;
    }
  }, [binding, snapshot]);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const loadedAt = useRef<number | null>(null);
  const [interactive, setInteractive] = useState(false);
  const settleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  const navigated = useRef(false);
  const intentTaken = useRef(false);
  const decided = useRef(false);
  const closedRef = useRef(false);
  const live = useRef({ phase, stale });
  useLayoutEffect(() => {
    live.current = { phase, stale };
  });

  const onCloseRef = useRef(onClose);
  const onDecisionRef = useRef(onDecision);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    onDecisionRef.current = onDecision;
  });

  // The only path from the card to this component: one validated request,
  // from the live frame, after the person has interacted with it.
  useEffect(() => {
    if (!binding) return;
    const expectedBinding = binding;
    function onMessage(event: MessageEvent) {
      if (closedRef.current || decided.current || intentTaken.current || navigated.current) return;
      const { phase: current, stale: isStale } = live.current;
      if (current.kind !== 'card' || isStale) return;
      const frame = frameRef.current;
      const win = frame?.contentWindow;
      if (!frame || !frame.isConnected || !win || event.source !== win) return;
      if (event.origin !== 'null') return;
      if (loadedAt.current === null || performance.now() - loadedAt.current < HOSTED_REVIEW_SETTLE_MS) return;
      if (!frameIsShown(frame)) return;
      // Clicking or tabbing into the card focuses the iframe; a request with
      // focus elsewhere wasn't the person's action here.
      if (document.activeElement !== frame) return;
      const request = parseHostedReviewRequest(event.data, {
        item: snapshot.item,
        binding: expectedBinding,
        allowedDecisions: HOSTED_REVIEW_DECISIONS,
      });
      if (!request || request.itemName !== snapshot.item.metadata.name) return;
      if (!HOSTED_REVIEW_DECISIONS.includes(request.decision)) return;
      intentTaken.current = true;
      setPhase({ kind: 'confirm', decision: request.decision, armed: false });
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [binding, snapshot]);

  const confirming = phase.kind === 'confirm';
  const armed = phase.kind === 'confirm' && phase.armed;
  useEffect(() => {
    if (!confirming) return;
    headingRef.current?.focus();
    const timer = window.setTimeout(
      () => setPhase((p) => (p.kind === 'confirm' ? { ...p, armed: true } : p)),
      HOSTED_REVIEW_ARM_MS,
    );
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const settled = phase.kind === 'done' || phase.kind === 'unavailable';
  useEffect(() => {
    if (settled) headingRef.current?.focus();
  }, [settled]);

  function onFrameLoad() {
    if (loadedAt.current !== null) {
      // The card document only loads once. A second load means it navigated.
      navigated.current = true;
      setPhase({ kind: 'unavailable', reason: 'The review card changed unexpectedly, so it was closed.' });
      return;
    }
    // The guest disables its buttons once it sends a request. Prevent early
    // clicks so a request ignored during the settling period cannot strand it.
    loadedAt.current = performance.now();
    settleTimer.current = window.setTimeout(() => setInteractive(true), HOSTED_REVIEW_SETTLE_MS + 1);
  }

  function close() {
    if (closedRef.current) return;
    closedRef.current = true;
    setClosed(true);
    onCloseRef.current();
  }

  function confirm() {
    if (decided.current || closedRef.current) return;
    const { phase: current, stale: isStale } = live.current;
    if (current.kind !== 'confirm' || !current.armed || isStale) return;
    decided.current = true;
    setPhase({ kind: 'done', decision: current.decision });
    onDecisionRef.current(current.decision);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      close();
    }
  }

  if (closed) return null;

  const shown: Phase =
    stale && phase.kind !== 'done'
      ? { kind: 'unavailable', reason: 'This field changed while the card was open. Close it and review the latest values.' }
      : !srcDoc && phase.kind === 'card'
        ? hydrated
          ? { kind: 'unavailable', reason: 'The review card couldn’t be prepared in this browser.' }
          : phase
        : phase;

  const title = `Review ${snapshot.label} for ${snapshot.campName}`;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="hosted-review-card"
      data-phase={shown.kind}
      onKeyDown={onKeyDown}
      className={`${adminTheme.panel} min-w-0 overflow-hidden rounded-2xl`}
    >
      {shown.kind === 'card' && (
        <>
          <div className="flex items-start justify-between gap-2 px-3 pt-3">
            <h3 id={headingId} className={`${adminTheme.textStrong} min-w-0 text-sm font-semibold [overflow-wrap:anywhere]`}>
              {title}
            </h3>
            <CloseButton onClick={close} />
          </div>
          {hydrated && srcDoc ? (
            <iframe
              ref={frameRef}
              title={`${title} (review card)`}
              srcDoc={srcDoc}
              sandbox="allow-scripts"
              inert={!interactive}
              referrerPolicy="no-referrer"
              allow=""
              onLoad={onFrameLoad}
              data-testid="hosted-review-frame"
              className="mt-2 block h-[22rem] w-full min-w-0 border-0 bg-transparent"
            />
          ) : (
            <div className="mt-2 h-[22rem] w-full" aria-hidden />
          )}
          <p className={`${adminTheme.textMuted} px-3 pb-3 pt-2 text-xs`}>
            Confirm your choice outside this card to save the decision. Apply the review separately to update the listing.
          </p>
        </>
      )}

      {shown.kind === 'confirm' && (
        <div className="space-y-3 p-3" data-testid="hosted-review-confirmation">
          <h3
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className={`${adminTheme.textStrong} text-sm font-semibold focus:outline-none [overflow-wrap:anywhere]`}
          >
            {shown.decision === 'accept' ? `Use the suggested ${snapshot.label}?` : `Keep the current ${snapshot.label}?`}
          </h3>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
            <Row term="Camp" value={snapshot.campName} />
            <Row term="Field" value={snapshot.label} />
            <Row term="Current" value={hostedReviewValueText(snapshot.current)} testId="hosted-review-current" />
            <Row term="Suggested" value={hostedReviewValueText(snapshot.proposed)} testId="hosted-review-proposed" />
          </dl>
          <p className={`${adminTheme.textMuted} text-xs`}>
            {shown.decision === 'accept'
              ? 'This records your choice to use the suggestion. The camp isn’t changed until you choose Apply & Resolve.'
              : 'This records your choice to keep the current value. Applying the review will leave this field unchanged.'}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={close} className="btn-secondary min-h-11 text-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={!armed}
              aria-describedby={armed ? undefined : `${headingId}-arming`}
              className="btn-primary min-h-11 text-sm disabled:opacity-60"
            >
              Confirm · {HOSTED_REVIEW_DECISION_LABELS[shown.decision]}
            </button>
            {!armed && (
              <span id={`${headingId}-arming`} className="sr-only">
                Available in a moment.
              </span>
            )}
          </div>
        </div>
      )}

      {shown.kind === 'done' && (
        <div className="flex items-start justify-between gap-2 p-3" role="status" data-testid="hosted-review-done">
          <h3
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className={`${adminTheme.text} min-w-0 text-sm focus:outline-none [overflow-wrap:anywhere]`}
          >
            {shown.decision === 'accept'
              ? `Marked “${HOSTED_REVIEW_DECISION_LABELS.accept}” for ${snapshot.label}. Choose Apply & Resolve to save it.`
              : `Marked “Keep current” for ${snapshot.label}.`}
          </h3>
          <CloseButton onClick={close} />
        </div>
      )}

      {shown.kind === 'unavailable' && (
        <div className="flex items-start justify-between gap-2 p-3" data-testid="hosted-review-unavailable">
          <h3
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className={`${adminTheme.text} min-w-0 text-sm focus:outline-none [overflow-wrap:anywhere]`}
          >
            {shown.reason}
          </h3>
          <CloseButton onClick={close} />
        </div>
      )}
    </section>
  );
}

function Row({ term, value, testId }: { term: string; value: string; testId?: string }) {
  return (
    <>
      <dt className={`${adminTheme.textSubtle} font-medium`}>{term}</dt>
      <dd
        data-testid={testId}
        className={`${adminTheme.textStrong} max-h-32 min-w-0 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]`}
      >
        {value}
      </dd>
    </>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Close review card"
      title="Close review card"
      className="grid size-11 shrink-0 place-items-center rounded-lg text-bark-500 hover:bg-cream-200 focus-visible:outline-2 focus-visible:outline-pine-500"
    >
      <span aria-hidden className="text-lg leading-none">
        ×
      </span>
    </button>
  );
}
