import type { ReviewItem, ReviewSessionEvent } from '@kontourai/survey';
import {
  buildReviewSessionEvent,
  buildReviewSessionEvents,
  defaultReviewSessionName,
  replayReviewSessionEvents,
  type ReviewWorkbenchDecision,
} from '@kontourai/survey/review-workbench';
import type { CampReviewQueueSession } from './survey-review-items';

export type Choice = Exclude<ReviewWorkbenchDecision, 'select-proposed'>;
export type Change = { item: ReviewItem; decision: Choice | null; edited?: unknown; note?: string; descriptionRevision?: string };

// Use Survey's canonical decision builder, including typed corrections and
// unconfirmed reasons. Append to the server-owned journal without rewriting
// earlier events or manufacturing decisions for already applied items.
export function appendChoices(
  snapshot: CampReviewQueueSession,
  events: readonly ReviewSessionEvent[],
  changes: Change[],
) {
  const next = [...events];
  const previous = replayReviewSessionEvents(snapshot, events);
  const occurredAt = new Date().toISOString();
  for (const { item, decision, edited, note, descriptionRevision } of changes) {
    const name = item.metadata.name;
    const base = { sessionName: defaultReviewSessionName, occurredAt, reviewItemName: name };
    if (!decision) {
      next.push(
        buildReviewSessionEvent(snapshot, {
          ...base,
          sequence: next.length + 1,
          eventType: 'decision-changed',
          data: { workbenchDecision: null },
        }),
      );
      continue;
    }
    if (note === '' && previous.notesByItemName[name]) {
      next.push(
        buildReviewSessionEvent(snapshot, {
          ...base,
          sequence: next.length + 1,
          eventType: 'note-changed',
          rationale: '',
        }),
      );
    }
    const built = buildReviewSessionEvents({
      ...snapshot,
      reviewedAt: occurredAt,
      items: [item],
      activeItemName: name,
      decisionsByItemName: { [name]: decision },
      notesByItemName: note ? { [name]: note } : {},
      editedValuesByItemName: edited === undefined ? {} : { [name]: edited },
    });
    for (const { spec } of built) {
      if (spec.eventType !== 'decision-changed' && spec.eventType !== 'note-changed') continue;
      const data = descriptionRevision && spec.eventType === 'decision-changed'
        ? { ...spec.data, descriptionRevision }
        : spec.data;
      next.push(buildReviewSessionEvent(snapshot, { ...spec, data, sequence: next.length + 1 }));
    }
  }
  return next;
}

export function lastDescriptionRevision(events: readonly ReviewSessionEvent[], itemName: string) {
  return events.findLast(({ spec }) => spec.reviewItemName === itemName &&
    (spec.eventType === 'decision-changed' || spec.eventType === 'decision-submitted'))?.spec.data?.descriptionRevision;
}
