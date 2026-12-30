'use client';

import { useMemo, useState, useRef, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { DescriptionDraft } from './description-draft';
import { useReviewInChat } from './chat-review';
import { useHydrated } from '@/lib/use-hydrated';
import type { ReviewItem, ReviewSessionEvent } from '@kontourai/survey';
import {
  createPersistentReviewSessionEventStore,
  replayReviewSessionEvents,
  validateProposedValue,
  editedValueFromEditorText,
  type ReviewSessionPersistenceStatus,
} from '@kontourai/survey/review-workbench';
import { appendChoices, lastDescriptionRevision, type Change, type Choice } from '@/lib/admin/review-journal';
import type { CampReviewQueueSession } from '@/lib/admin/survey-review-items';
import type { CampChangeProposal } from '@/lib/admin/types';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { relatedEdits } from '@/lib/admin/review-context';
import {
  needsSeasonCheck,
  seasonCheck,
  reviewCaution,
  validRegistrationDay,
} from '@/lib/admin/proposal-classification';
import { safeExternalHref, displayExternalUrl } from '@/lib/admin/safe-url';
import { labelFor } from '@/lib/enums';
import { denverDate } from '@/lib/types';
import { registrationDateInQuote } from '@/lib/ingestion/session-year';
import { formatCampDate } from '@/lib/date-format';
import { FieldTimelineNote } from './field-timeline';
import { CampFieldValue } from './camp-field-controls';
import { RowCitations } from '@/app/admin/changes/[id]/row-citations';

const HostedReviewCard = dynamic(() => import('./hosted-review-card').then((m) => m.HostedReviewCard), {
  ssr: false,
  loading: () => <p role="status">Loading review card…</p>,
});

type Journal = readonly ReviewSessionEvent[];
type Props = {
  proposal: CampChangeProposal;
  session: CampReviewQueueSession;
  reviewSessionId: string;
  initialEvents: Journal;
  appliedFields: ReadonlySet<string>;
  newerFields: ReadonlySet<string>;
  onPersistedEventsChange: (events: Journal) => void;
  onStatusChange: (status: ReviewSessionPersistenceStatus) => void;
  fieldLabels: Record<string, string>;
  newCamp: boolean;
};
const statuses = {
  'accept-proposed': 'Use suggestion',
  'keep-current': 'Keep current',
  'reject-proposed': 'Flagged as incorrect',
  'could-not-confirm': 'Unconfirmed',
  'select-proposed': 'Use suggestion',
};

function Value({ field, value }: { field: string; value: unknown }) {
  if ((field === 'categories' || field === 'campTypes') && Array.isArray(value))
    return <span>{value.map((v) => humanizeFieldName(String(v).toLowerCase())).join(', ') || 'None'}</span>;
  return <CampFieldValue field={field} value={value} expanded />;
}

export function ProposalFields({
  session,
  proposal,
  reviewSessionId,
  initialEvents,
  appliedFields,
  newerFields,
  onPersistedEventsChange,
  onStatusChange,
  fieldLabels,
  newCamp,
}: Props) {
  const [events, setEvents] = useState<Journal>(initialEvents);
  const [failure, setFailure] = useState<'conflict' | 'offline' | null>(null);
  const [buildError, setBuildError] = useState('');
  const latest = useRef(initialEvents);
  const hydrated = useHydrated();
  const inChat = useReviewInChat();
  const store = useRef<ReturnType<typeof createPersistentReviewSessionEventStore> | null>(null);
  function getStore() {
    return (store.current ??= createPersistentReviewSessionEventStore({
      initialEvents,
      async persist({ events, expectedEventCount }) {
        const response = await fetch('/api/admin/review/' + encodeURIComponent(proposal.id) + '/survey-events', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reviewSessionId, events, expectedEventCount }),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || result?.ok !== true || result.count !== events.length)
          throw new Error(String(response.status));
        return { events, eventCount: events.length };
      },
      onStatusChange(state) {
        if (state.status === 'saved') onPersistedEventsChange(state.events);
        if (state.events.length !== latest.current.length) return;
        setFailure(
          state.status === 'error'
            ? state.error instanceof Error && ['401', '403', '409', '404'].includes(state.error.message)
              ? 'conflict'
              : 'offline'
            : null,
        );
        onStatusChange(state.status);
      },
    }));
  }
  const replay = useMemo(() => replayReviewSessionEvents(session, events), [session, events]);
  function save(next: Journal) {
    setFailure(null);
    latest.current = next;
    setEvents(next);
    onStatusChange('saving');
    getStore().save(session, next);
  }
  function decide(changes: Change[]) {
    try {
      setBuildError('');
      save(appendChoices(session, latest.current, changes));
    } catch {
      setBuildError(
        'Could not record the choice. Check the correction or provide a reason for an unconfirmed value.',
      );
    }
  }
  if (!hydrated) return <p role="status">Loading review controls…</p>;
  const choice = (i: ReviewItem) => replay.decisionsByItemName[i.metadata.name];
  const unresolved = session.items.filter((i) => !appliedFields.has(i.spec.target) && !choice(i));
  const conflicts = session.items.filter(
    (i) =>
      !appliedFields.has(i.spec.target) &&
      newerFields.has(i.spec.target) &&
      (!choice(i) || choice(i) === 'accept-proposed'),
  );
  const label = (item: ReviewItem) => fieldLabels[item.spec.target] ?? humanizeFieldName(item.spec.target);
  return (
    <div className="space-y-3 text-sm wrap-anywhere" data-testid="review-fields">
      {failure && (
        <div
          role="alert"
          className="sticky top-14 z-10 p-3 rounded-xl bg-amber-50 text-amber-950 border border-amber-300"
        >
          {failure === 'conflict'
            ? 'Saved decisions changed, or this review is no longer current. Reload before continuing.'
            : 'Your latest decisions could not be saved.'}{' '}
          {failure === 'offline' && (
            <button className="underline p-2" onClick={() => save(events)}>
              Retry save
            </button>
          )}
          <button className="underline p-2" onClick={() => window.location.reload()}>
            Reload saved decisions
          </button>
        </div>
      )}
      {buildError && <p role="alert">{buildError}</p>}
      {conflicts.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 space-y-2">
          <strong>Updated since this review was created</strong>
          <p>
            {conflicts.map(label).join(', ')}. The newer values are protected. Keeping them replaces any older
            selections for these fields only.
          </p>
          <button
            type="button"
            className="btn-secondary"
            disabled={failure === 'conflict'}
            onClick={() => decide(conflicts.map((item) => ({ item, decision: 'keep-current' })))}
          >
            Keep all newer values ({conflicts.length})
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        {unresolved.length > 0 && (
          <a
            className="underline font-semibold py-2"
            href={'#check-' + encodeURIComponent(unresolved[0].spec.target)}
          >
            Next undecided · {label(unresolved[0])}
          </a>
        )}
        <a className="ml-auto underline py-2" href="#review-actions">
          Review actions ↓
        </a>
      </div>
      {session.items.map((item) => {
        const field = item.spec.target,
          name = item.metadata.name;
        return (
          <Field
            key={name}
            item={item}
            label={label(item)}
            proposal={proposal}
            applied={appliedFields.has(field)}
            changed={newerFields.has(field)}
            newCamp={newCamp}
            decision={choice(item)}
            draftCorrection={field === 'description' && !!lastDescriptionRevision(events, name)}
            edited={replay.editedValuesByItemName?.[name]}
            initialNote={replay.notesByItemName[name] ?? ''}
            disabled={failure === 'conflict'}
            rewrite={inChat && !failure && proposal.canSuggestDescription
              ? { proposalId: proposal.id, reviewSessionId, expectedEventCount: events.length } : undefined}
            cardRevision={inChat && !failure ? reviewSessionId + ':' + events.length : undefined}
            choose={(change) => decide([change])}
          />
        );
      })}
      {unresolved[0] && (
        <a className="block underline py-3" href={'#check-' + encodeURIComponent(unresolved[0].spec.target)}>
          Review {unresolved.length} remaining · {label(unresolved[0])}
        </a>
      )}
    </div>
  );
}

// Mount only for the lifetime of one eligible field and journal revision.
// Switching back to the page or changing any decision discards an open request.
function ReviewCardOption({
  item, campName, label, current, proposed, record, children,
}: {
  item: ReviewItem;
  campName: string;
  label: string;
  current: unknown;
  proposed: unknown;
  record: (decision: Choice) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (open) return (
    <HostedReviewCard
      item={item}
      campName={campName}
      label={label}
      current={current}
      proposed={proposed}
      onClose={() => setOpen(false)}
      onDecision={(decision) => {
        setOpen(false);
        record(decision === 'accept' ? 'accept-proposed' : 'keep-current');
      }}
    />
  );
  return (
    <>
      <button type="button" className="min-h-11 underline" onClick={() => setOpen(true)}>
        Open Survey card
      </button>
      {children}
    </>
  );
}

function Field({
  item,
  label,
  proposal,
  applied,
  changed,
  newCamp,
  decision,
  edited,
  initialNote,
  disabled,
  cardRevision,
  draftCorrection,
  rewrite,
  choose,
}: {
  item: ReviewItem;
  label: string;
  proposal: CampChangeProposal;
  applied: boolean;
  changed: boolean;
  newCamp: boolean;
  decision?: keyof typeof statuses;
  edited: unknown;
  initialNote: string;
  disabled: boolean;
  cardRevision?: string;
  draftCorrection: boolean;
  rewrite?: { proposalId: string; reviewSessionId: string; expectedEventCount: number };
  choose: (change: Change) => void;
}) {
  const field = item.spec.target,
    diff = proposal.proposedChanges[field];
  const [raw, setRaw] = useState(String(edited ?? diff.new ?? ''));
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(() =>
    initialNote
      .split('\n')
      .filter((line) => line !== seasonCheck(raw))
      .join('\n'),
  );
  const [showNote, setShowNote] = useState(!!note);
  const [error, setError] = useState('');
  const [wrong, setWrong] = useState(false);
  const date = field === 'registrationOpenDate' || field === 'registrationCloseDate';
  const descriptor = date ? { type: 'date' as const } : item.spec.valueDescriptor;
  const options =
    descriptor?.type === 'enum'
      ? descriptor.enumValues
      : descriptor?.type === 'boolean'
        ? ['true', 'false']
        : undefined;
  const canEdit = !changed && !applied && !decision && (date || typeof diff.new !== 'object');
  const unavailable = proposal.unavailableFields?.includes(field);
  const draftButton = useRef<HTMLButtonElement>(null);
  const [draftSource, setDraftSource] = useState<string>();
  const revision = field === 'description' && canEdit && !unavailable && !editing && !wrong &&
    !note && !showNote && typeof diff.new === 'string' && diff.excerpt?.trim()
    ? proposal.descriptionRevision : undefined;
  const drafting = revision && draftSource === revision;
  const showInput = canEdit && (editing || date || !!options);
  const current = Object.hasOwn(proposal.campData ?? {}, field) ? proposal.campData?.[field] : diff.old;
  const source = safeExternalHref(diff.sourceUrl ?? proposal.sourceUrl);
  const caution = reviewCaution(field, diff);
  const related = relatedEdits(field, proposal.contextFields);
  const past = date && validRegistrationDay(raw) && raw < denverDate();
  const crawl = new Date(proposal.crawlStartedAt ?? proposal.createdAt);
  const observed = Number.isFinite(crawl.getTime()) ? denverDate(crawl) : null;
  const outdated = past && observed && raw < observed;
  const [confirmedDate, setConfirmedDate] = useState('');
  const conflict =
    (changed || (unavailable && edited === undefined)) && decision === 'accept-proposed' && !applied;
  const status = applied
    ? 'Applied'
    : conflict
      ? 'Choice blocked'
      : decision
        ? edited !== undefined
          ? 'Correction selected'
          : statuses[decision]
        : changed
          ? 'Newer edit'
          : 'Needs review';
  const modified = showInput && raw !== String(diff.new ?? '');
  // The compact two-choice card cannot collect corrections, attestations or notes.
  // Only show it when both displayed values still match the Survey candidates.
  const candidates = item.spec.candidates;
  const canUseCard =
    cardRevision && !decision && !changed && !applied && !unavailable && !caution &&
    !diff.contradictsRecentApproval && !related.length && !diff.rowCitations?.length &&
    !descriptor && !date && !editing && !wrong && !showNote && !note && edited === undefined &&
    typeof diff.new === 'string' && diff.new.trim() && (current == null || typeof current === 'string') &&
    candidates.length === 2 && candidates.some((c) => c.role === 'current' && (c.value ?? null) === (current ?? null)) &&
    candidates.some((c) => c.role === 'proposed' && c.value === diff.new);
  const record = (decision: Choice | null) => {
    setError('');
    if (decision === 'could-not-confirm' && !note.trim()) {
      setShowNote(true);
      setError('Add a reason before marking this unconfirmed.');
      return;
    }
    if (decision === 'accept-proposed' && past && confirmedDate !== raw) {
      setError('Confirm this past date with the provider or choose another date.');
      return;
    }
    if (decision === 'accept-proposed' && showInput) {
      const issue = validateProposedValue(descriptor, raw);
      if (issue || !raw.trim()) {
        setError(issue || 'Enter a value before using this correction.');
        return;
      }
    }
    choose({
      item,
      decision,
      note: [note.trim(), decision === 'accept-proposed' && past ? seasonCheck(raw) : '']
        .filter(Boolean)
        .join('\n'),
      edited:
        decision === 'accept-proposed' && modified
          ? (editedValueFromEditorText(descriptor, raw) ?? raw)
          : undefined,
    });
  };
  const input = {
    'aria-label': 'Proposed ' + label,
    'data-testid': 'edit-proposed-value',
    value: raw,
    onChange: (e: { target: { value: string } }) => {
      setRaw(e.target.value);
      setConfirmedDate('');
      setError('');
    },
    className: 'input-field mt-1 w-full min-w-0 text-base',
  };
  const state = applied ? 'applied' : decision === 'accept-proposed' ? 'accepted' : decision ? 'kept' : 'review';
  const evidence = (
    <>
      <div className="border-l-2 border-pine-400 pl-3">
        {drafting && <p className="text-xs font-bold text-pine-700 mb-1">Source quote</p>}
        {diff.excerpt && <blockquote className="mb-1">“{diff.excerpt}”</blockquote>}
        {source && (
          <a className="underline" href={source} target="_blank" rel="noopener noreferrer">
            {displayExternalUrl(source, 50)} ↗
          </a>
        )}
        {proposal.crawlRunId && typeof diff.confidence === 'number' && (
          <span className="text-xs"> · {Math.round(diff.confidence * 100)}% crawler confidence</span>
        )}
      </div>
      {diff.rowCitations?.length ? (
        <details>
          <summary className="cursor-pointer py-2">Check sources for each row</summary>
          <RowCitations proposedChanges={{ [field]: diff }} />
        </details>
      ) : null}
    </>
  );
  const controls = drafting && revision ? (
    <fieldset disabled={disabled} className="min-w-0">
      <DescriptionDraft key={revision} rewrite={rewrite && { ...rewrite, revision }} campName={proposal.campName ?? 'Camp'} current={current}
        diff={{ ...diff, new: String(diff.new) }} evidence={evidence}
        close={() => {
          setDraftSource(undefined);
          requestAnimationFrame(() => draftButton.current?.focus());
        }}
        choose={(text, reason) => {
          setDraftSource(undefined);
          setNote(reason);
          choose({ item, decision: 'accept-proposed', edited: text, note: reason, descriptionRevision: revision });
        }}
      />
    </fieldset>
  ) : (!decision || conflict) && !applied && (
    <fieldset disabled={disabled} className="space-y-2 min-w-0">
      {!changed && (
        <div className="flex flex-wrap gap-x-4">
          <button className="underline min-h-10" onClick={() => setShowNote(!showNote)}>
            {showNote ? 'Hide note' : 'Add a note'}
          </button>
          <label className="inline-flex items-center gap-2 min-h-10">
            <input type="checkbox" checked={wrong} onChange={(e) => setWrong(e.target.checked)} />
            Suggestion is incorrect
          </label>
        </div>
      )}
      {showNote && (
        <label className="block">
          Reviewer note
          <textarea
            className="input-field w-full"
            data-testid="reviewer-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      {past && !changed && (
        <label className="flex items-center gap-2 min-h-11">
          <input
            type="checkbox"
            checked={confirmedDate === raw}
            onChange={(e) => {
              setConfirmedDate(e.target.checked ? raw : '');
              setError('');
            }}
          />
          I checked that {formatCampDate(raw)} applies to this season
        </label>
      )}
      {error && (
        <p role="alert" data-testid="value-error">
          {error}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          data-testid="keep-current"
          className="btn-secondary"
          onClick={() => record(wrong ? 'reject-proposed' : 'keep-current')}
        >
          {wrong ? 'Keep and flag' : 'Keep current'}
        </button>
        {!changed && (
          <button
            data-testid="use-proposed"
            disabled={wrong || (past && confirmedDate !== raw) || (unavailable && !modified)}
            className="btn-primary disabled:opacity-50"
            onClick={() => record('accept-proposed')}
          >
            {modified ? 'Use correction' : past ? 'Use past date' : 'Use proposed'}
          </button>
        )}
      </div>
      {!changed && (
        <button className="underline py-2" onClick={() => record('could-not-confirm')}>
          Could not confirm
        </button>
      )}
    </fieldset>
  );
  return (
    <article
      className="admin-bleed scroll-mt-20 rounded-xl border border-cream-400 px-4 py-3 sm:p-4 space-y-3 admin-surface"
      data-field={field}
      data-testid="review-field"
      data-state={state}
      id={'check-' + field}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-base">{label}</h3>
        <span className="admin-chip rounded-full px-2 py-1 text-xs font-semibold" data-testid="field-chip">
          {status}
        </span>
      </div>
      {applied ? (
        <>
          <Value field={field} value={current} />
          <p>
            Already applied. Make further changes in{' '}
            <a className="underline" href={'/admin/camps/' + proposal.campId}>
              camp data
            </a>
            .
          </p>
        </>
      ) : (
        <>
          {unavailable && (
            <p className="text-sm font-semibold">
              The quoted text can’t be checked against the saved page. Keep the listing, enter a correction from
              the provider, or recrawl.
            </p>
          )}
          {changed && (
            <p className="text-sm font-semibold">
              Updated after this suggestion. Keep the newer value or edit it in{' '}
              <a className="underline" href={'/admin/camps/' + proposal.campId}>
                camp data
              </a>
              .
            </p>
          )}
          {!changed && related.length > 0 && (
            <p className="rounded-lg p-2 bg-amber-50 text-amber-950">
              Check this suggestion against newer changes to {related.map(humanizeFieldName).join(', ')}.
            </p>
          )}
          {decision === 'accept-proposed' && needsSeasonCheck(field, edited ?? diff.new, initialNote) && (
            <p role="alert">
              This saved date needs a season check. Choose Change decision to confirm or correct it.
            </p>
          )}
          {date && (
            <div className="rounded-lg p-3 bg-cream-100 space-y-1 admin-surface">
              {observed && <p>{proposal.crawlRunId ? 'Crawled' : 'Review created'} {formatCampDate(observed)}</p>}
              {typeof diff.seasonWarning === 'string' && <p className="font-semibold">{diff.seasonWarning}</p>}
              {proposal.nextSessionDate && <p>Next listed session · {formatCampDate(proposal.nextSessionDate)}</p>}
              {outdated && (
                <p className="font-semibold">{formatCampDate(raw)} was already past when {proposal.crawlRunId ? 'this crawl ran' : 'this review was created'}.</p>
              )}
              {past && (
                <p>This date has passed. A camp may open early. Check the season and year with the provider.</p>
              )}
              {(modified || edited !== undefined) && validRegistrationDay(raw) ? (
                <p>
                  Check {formatCampDate(raw)} on the provider’s site. The original quote won’t verify your
                  correction.
                </p>
              ) : past && !registrationDateInQuote(diff.excerpt ?? '', raw) ? (
                <p>The quote does not give this exact day, month and year.</p>
              ) : caution && caution !== diff.seasonWarning && !past && !modified && edited === undefined ? (
                <p>{caution}</p>
              ) : null}
            </div>
          )}
          {!date && caution && <p className="rounded-lg p-2 bg-amber-50 text-amber-950">{caution}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="font-bold mb-1">{newCamp && !changed ? 'New listing' : 'Current listing'}</p>
              <Value field={field} value={current} />
              <FieldTimelineNote timeline={proposal.fieldTimeline?.[field]} />
            </div>
            <div className="min-w-0">
              <p className="font-bold mb-1">
                {changed
                  ? 'Earlier suggestion'
                  : modified || edited !== undefined
                    ? 'Your correction'
                    : 'Proposed'}
              </p>
              {showInput ? (
                options ? (
                  <select {...input}>
                    {!options.includes(raw) && <option value="">Choose a value</option>}
                    {options.map((v) => (
                      <option key={v} value={v}>
                        {v === 'true' ? 'Yes' : v === 'false' ? 'No' : labelFor(field, v)}
                      </option>
                    ))}
                  </select>
                ) : date ? (
                  <input {...input} type="date" />
                ) : (
                  <textarea {...input} rows={Math.min(12, Math.max(3, Math.ceil(raw.length / 38)))} />
                )
              ) : (
                <Value field={field} value={edited ?? diff.new} />
              )}
              {canEdit && !date && !options && !drafting && (
                <button
                  className="underline py-2"
                  onClick={() => {
                    setEditing(!editing);
                    if (editing) setRaw(String(diff.new));
                  }}
                >
                  {editing ? 'Cancel edit' : 'Edit suggestion'}
                </button>
              )}
              {(modified || edited !== undefined || (date && !validRegistrationDay(String(diff.new)))) && (
                <div className="mt-1 text-xs">
                  Original suggestion <Value field={field} value={diff.new} />
                </div>
              )}
            </div>
          </div>
          {!drafting && evidence}
        </>
      )}
      {decision && !applied && initialNote && <p>Reviewer note · {initialNote}</p>}
      {decision && !applied ? (
        <div className="flex items-center gap-2 justify-between">
          <span data-testid="decided-chip"
            className={draftCorrection && !conflict ? 'rounded-lg bg-amber-50 text-amber-950 px-2 py-1 font-semibold' : undefined}>
            {conflict
              ? 'Previous choice blocked'
              : decision === 'accept-proposed'
                ? 'Pending application'
                : 'Listing stays unchanged'}
          </span>
          <button
            className="underline py-2"
            data-testid="undo-decision"
            disabled={disabled}
            onClick={() => {
              setEditing(edited !== undefined);
              setConfirmedDate('');
              setRaw(String(edited ?? diff.new ?? ''));
              record(null);
            }}
          >
            Change decision
          </button>
        </div>
      ) : null}
      {cardRevision && revision && !drafting && (
        <button ref={draftButton} type="button" className="btn-secondary w-full" disabled={disabled}
          onClick={() => setDraftSource(revision)}>Draft for families</button>
      )}
      {canUseCard && !drafting ? (
        <ReviewCardOption
          key={cardRevision}
          item={item}
          campName={proposal.campName || 'Unnamed camp'}
          label={label}
          current={current}
          proposed={diff.new}
          record={record}
        >
          {controls}
        </ReviewCardOption>
      ) : controls}
    </article>
  );
}
