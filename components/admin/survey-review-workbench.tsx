'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReviewSessionEvent } from '@kontourai/survey';

import {
  createPersistentReviewSessionEventStore,
  mountReviewWorkbench,
  type ReviewSessionPersistenceStatus,
} from '@kontourai/survey/review-workbench';
import type { CampReviewQueueSession } from '@/lib/admin/survey-review-items';
import { createCampSurveyPresentationAdapter } from '@/lib/admin/survey-presentation';

const EMPTY_LABELS = {};

/**
 * Mounts the embeddable Survey review workbench (field-diff cards, per-field
 * decisions, provenance excerpts, and per-card audit details) and themes it to
 * campfit's brand via the `theme-campfit` token set (styles/survey-review-workbench.css).
 *
 * This is the SINGLE review surface: the field-diff it renders replaces the old
 * bespoke "Proposed Changes" list, and its per-card audit details replace the
 * separate decision trail. Everything the reviewer needs — current vs proposed,
 * the source excerpt/link the value came from, and the decision controls — is here.
 */
export function SurveyReviewWorkbench({
  session,
  isNewCamp = false,
  appliedFields,
  eventPersistence,
  onPersistedEventsChange,
  onStatusChange,
  fieldLabels = EMPTY_LABELS,
}: {
  session: CampReviewQueueSession;
  isNewCamp?: boolean;
  appliedFields?: ReadonlySet<string>;
  eventPersistence?: {
    readonly proposalId: string;
    readonly reviewSessionId: string;
    readonly initialEvents: readonly ReviewSessionEvent[];
  };
  onStatusChange?: (status: ReviewSessionPersistenceStatus) => void;
  onPersistedEventsChange?: (events: readonly ReviewSessionEvent[]) => void;
  fieldLabels?: Record<string, string>;
}) {
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const storageKey = `campfit:${session.items.map((item) => item.metadata.name).join(',')}`;
  const presentationAdapter = useMemo(
    () => createCampSurveyPresentationAdapter(fieldLabels, { newCamp: isNewCamp }),
    [fieldLabels, isNewCamp],
  );

  useEffect(() => {
    if (!workbenchRef.current) return;
    let active = true;
    const root = workbenchRef.current;
    const eventStore = eventPersistence
        ? createPersistentReviewSessionEventStore({
            initialEvents: eventPersistence.initialEvents,
            persist: async ({ events, expectedEventCount }) => {
              const persisted = await persistProposalReviewEvents(
                eventPersistence.proposalId,
                eventPersistence.reviewSessionId,
                events,
                expectedEventCount,
              );
              if (active) onPersistedEventsChange?.(persisted.events);
              return persisted;
            },
            onStatusChange: (state) => {
              if (!active) return;
              onStatusChange?.(state.status);
              const conflict = state.error instanceof Error && state.error.message.endsWith('409');
              setRetry(() => state.status === 'error' && !conflict
                ? () => eventStore.save(session, state.events)
                : null);
              setPersistenceError(state.status === 'error'
                ? conflict ? 'Saved decisions changed. Reload before continuing.' : 'Your latest decisions could not be saved.'
                : null);
            },
          })
        : createSessionStorageEventStore(storageKey);
    // Use the host's submission controls only. Keep the attested server
    // snapshot intact and disable text editing of structured values locally.
    const items = session.items.map(item => {
      const proposed = item.spec.candidates.find(candidate => candidate.role === 'proposed')?.value;
      return proposed && typeof proposed === 'object'
        ? { ...item, spec: { ...item.spec, editable: false } }
        : item;
    });
    mountReviewWorkbench(root, { ...session, items }, {
      presentationAdapter, hideApply: true, pageSize: 6, eventStore,
      queuePresentation: { title: 'Camp fields' },
    });
    // Survey replaces its DOM when filtering, paging or making a decision.
    const lockApplied = () => {
      for (const card of root.querySelectorAll<HTMLElement>('[data-testid="review-field"]')) {
        if (!appliedFields?.has(card.dataset.field ?? '')) continue;
        card.dataset.applied = 'true';
        const chip = card.querySelector<HTMLElement>('[data-testid="field-chip"]');
        if (chip && chip.textContent !== 'Applied') chip.textContent = 'Applied';
        card.querySelectorAll<HTMLButtonElement>('button, textarea, input, select').forEach(control => { control.disabled = true; });
        const undo = card.querySelector<HTMLButtonElement>('[data-testid="undo-decision"]');
        if (undo && undo.textContent !== 'Applied') undo.textContent = 'Applied';
      }
    };
    const observer = new MutationObserver(lockApplied);
    if (appliedFields?.size) {
      lockApplied();
      observer.observe(root, { childList: true, subtree: true });
    }
    return () => { active = false; observer.disconnect(); };
  }, [appliedFields, eventPersistence, onStatusChange, onPersistedEventsChange, presentationAdapter, session, storageKey]);

  if (session.items.length === 0) {
    return (
      <div className="rounded-xl border border-cream-300/70 bg-cream-50/80 p-3 text-xs text-bark-400 admin-surface">
        There are no fields to review.
      </div>
    );
  }

  return (
    <section className="space-y-3" aria-label="Survey review workbench">
      <div className="overflow-hidden rounded-xl border border-pine-200/70 bg-white/80 admin-surface-raised">
        <div ref={workbenchRef} className="survey-workbench-embed theme-campfit" />
      </div>

      {persistenceError && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-800" role="alert">
          {persistenceError}{' '}
          {retry && <button type="button" className="underline" onClick={retry}>Retry save</button>}{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>Reload saved decisions</button>
        </div>
      )}
    </section>
  );
}

function createSessionStorageEventStore(key: string) {
  return {
    load: () => {
      if (typeof window === 'undefined') return undefined;
      const value = window.sessionStorage.getItem(key);
      if (!value) return undefined;
      try {
        const parsed = JSON.parse(value) as unknown;
        return Array.isArray(parsed) ? parsed : undefined;
      } catch {
        return undefined;
      }
    },
    save: (_session: unknown, events: readonly unknown[]) => {
      if (typeof window === 'undefined') return;
      window.sessionStorage.setItem(key, JSON.stringify(events));
    },
  };
}

async function persistProposalReviewEvents(
  proposalId: string,
  reviewSessionId: string,
  events: readonly ReviewSessionEvent[],
  expectedEventCount: number,
): Promise<{ events: readonly ReviewSessionEvent[]; eventCount: number }> {
  const response = await fetch(`/api/admin/review/${proposalId}/survey-events`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reviewSessionId, events, expectedEventCount }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true || result.count !== events.length) {
    throw new Error(`Failed to persist Survey review events: ${response.status}`);
  }
  return {
    events,
    eventCount: events.length,
  };
}
