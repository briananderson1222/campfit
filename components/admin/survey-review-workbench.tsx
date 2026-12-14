'use client';

import { useEffect, useMemo, useRef } from 'react';
import { mountReviewWorkbench } from '@kontourai/survey/review-workbench';
import type { CampReviewQueueSession } from '@/lib/admin/survey-review-items';
import { createCampSurveyPresentationAdapter } from '@/lib/admin/survey-presentation';

// The isolated Survey fixture exercises the packaged renderer. Real reviews
// use ProposalFields and the server-owned journal.
export function SurveyReviewWorkbench({
  session,
  isNewCamp = false,
}: {
  session: CampReviewQueueSession;
  isNewCamp?: boolean;
}) {
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const storageKey = `campfit:${session.items.map((item) => item.metadata.name).join(',')}`;
  const presentationAdapter = useMemo(
    () => createCampSurveyPresentationAdapter({}, { newCamp: isNewCamp }),
    [isNewCamp],
  );

  useEffect(() => {
    const root = workbenchRef.current;
    if (!root) return;
    const eventStore = createSessionStorageEventStore(storageKey);
    const items = session.items.map((item) => {
      const proposed = item.spec.candidates.find((candidate) => candidate.role === 'proposed')?.value;
      return proposed && typeof proposed === 'object'
        ? { ...item, spec: { ...item.spec, editable: false } }
        : item;
    });
    mountReviewWorkbench(
      root,
      { ...session, items },
      {
        presentationAdapter,
        hideApply: true,
        pageSize: 6,
        eventStore,
        queuePresentation: { title: 'Camp fields' },
      },
    );
    return () => root.replaceChildren();
  }, [presentationAdapter, session, storageKey]);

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
