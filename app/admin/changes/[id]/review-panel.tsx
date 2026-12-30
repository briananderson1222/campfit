'use client';

import { useCallback, useMemo, useState, useTransition, useEffect } from 'react';
import { useHydrated } from '@/lib/use-hydrated';
import { ReviewRecrawl } from '@/components/admin/chat-recrawl';
import { useCrawl } from '../../use-crawl';
import { approveOutcome } from './approve-outcome';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, X, Loader2, ChevronDown, ChevronUp, ExternalLink, GitBranch, Link2, Pencil, BookmarkCheck, ShieldCheck, ShieldAlert, RefreshCw, AlertCircle, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CampChangeProposal, FieldDiff } from '@/lib/admin/types';
import type { CampReviewQueueSession } from '@/lib/admin/survey-review-items';
import type { ReviewSessionEvent } from '@kontourai/survey';
import {
  type ReviewSessionPersistenceStatus,
  deriveReviewSessionApplyResultForSnapshot,
} from '@kontourai/survey/review-workbench';
import { SiteHints } from '@/components/admin/site-hints';
import { lastDescriptionRevision } from '@/lib/admin/review-journal';
import { ProposalFields } from '@/components/admin/proposal-fields';
import { humanizeFieldName } from '@/lib/admin/survey-presentation';
import { SurveyReviewTrail } from '@/components/admin/survey-review-trail';
import { adminTheme } from '@/components/admin/theme';
import {
  CampFieldInput,
  CampFieldValue,
} from '@/components/admin/camp-field-controls';
import { FieldTimelineNote } from '@/components/admin/field-timeline';
import { SnapshotDrilldown } from '@/components/admin/snapshot-drilldown';
import { formatCampDate, formatCampDateTime } from '@/lib/date-format';
import { displayExternalUrl, safeExternalHref } from '@/lib/admin/safe-url';
import { TrustBadge } from '@/components/trust-badge';
import type { TrustDisplay } from '@/lib/admin/trust-display';
import { isFreshDiscoveryProposal, needsSeasonCheck } from '@/lib/admin/proposal-classification';
import { ChatReviewHost } from '@/components/admin/chat-review';

const FIELD_LABELS: Record<string, string> = {
  name: 'Camp Name', organizationName: 'Organization', description: 'Description', campType: 'Camp Type',
  category: 'Category', registrationStatus: 'Registration Status',
  registrationOpenDate: 'Registration Opens', registrationCloseDate: 'Registration Closes', lunchIncluded: 'Lunch Included',
  address: 'Address', neighborhood: 'Neighborhood', city: 'City',
  state: 'State', zip: 'ZIP', websiteUrl: 'Website URL', applicationUrl: 'Application URL',
  contactEmail: 'Contact Email', contactPhone: 'Contact Phone', socialLinks: 'Social Links',
  interestingDetails: 'Interesting Details', paymentTerms: 'Payment Terms',
  ageGroups: 'Age Groups', schedules: 'Schedules', pricing: 'Pricing',
  notes: 'Notes', sourceType: 'Source Type', dataConfidence: 'Data Confidence',
  lastVerifiedAt: 'Last Verified', communitySlug: 'Community', region: 'Region',
  registrationOpenTime: 'Registration Opens (Time)',
};

const CAMP_META_FIELDS = [
  'registrationStatus', 'campType', 'category', 'city', 'neighborhood',
  'address', 'lunchIncluded', 'dataConfidence', 'lastVerifiedAt', 'websiteUrl',
  'description', 'interestingDetails', 'paymentTerms', 'notes',
];

// Fields that are safe to inline-edit as plain text
const INLINE_EDITABLE = new Set([
  'name', 'description', 'city', 'neighborhood', 'address',
  'websiteUrl', 'interestingDetails', 'paymentTerms', 'notes',
  'registrationStatus', 'campType', 'category',
]);

const FIELD_PRIORITY: Record<string, number> = {
  name: 0,
  registrationStatus: 1,
  description: 2,
  websiteUrl: 3,
  city: 4,
  neighborhood: 5,
  address: 6,
  ageGroups: 7,
  schedules: 8,
  pricing: 9,
};

const EMPTY_EVENTS: readonly ReviewSessionEvent[] = [];

type ReviewPanelProps = {
  canManageHints?: boolean;
  proposal: CampChangeProposal;
  trustDisplays: Record<string, TrustDisplay>;
  surveyReviewSession?: CampReviewQueueSession;
  surveyReviewSessionId?: string;
  surveyReviewEvents?: readonly ReviewSessionEvent[];
  queueContext?: {
    backHref: string;
    campHref: string;
    providerHref?: string | null;
    nextHref: string | null;
    previousHref: string | null;
  };
};

// A delayed save belongs to the panel that issued it, even after navigation.
export function ReviewPanel(props: ReviewPanelProps) {
  return <SessionPanel key={JSON.stringify([props.proposal.id, props.surveyReviewSessionId])} {...props} />;
}

function SessionPanel({
  canManageHints = false,
  proposal,
  trustDisplays,
  surveyReviewSession,
  surveyReviewSessionId,
  surveyReviewEvents = EMPTY_EVENTS,
  queueContext,
}: ReviewPanelProps) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const hydrated = useHydrated();
  useEffect(() => {
    const refresh = (event: PageTransitionEvent) => {
      if (event.persisted) startRefresh(() => router.refresh());
    };
    window.addEventListener('pageshow', refresh);
    return () => window.removeEventListener('pageshow', refresh);
  }, [router]);
  const hasSurveyReviewSession = Boolean(surveyReviewSession && surveyReviewSessionId);
  const isNewCamp = isFreshDiscoveryProposal(proposal.proposedChanges);
  const proposedChanges = proposal.proposedChanges;
  // Fields already applied in previous partial-approval rounds
  const alreadyApplied = useMemo(() => new Set<string>(proposal.appliedFields ?? []), [proposal.appliedFields]);
  // Only show unapplied fields as selectable
  const fields = (Object.entries(proposedChanges) as [string, FieldDiff][])
    .filter(([k]) => !alreadyApplied.has(k))
    .sort(([fieldA], [fieldB]) => compareFieldPriority(fieldA, fieldB));
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState<'approve' | 'keep' | 'reject' | null>(null);
  const crawl = useCrawl();
  const [saveStatus, setSaveStatus] = useState<ReviewSessionPersistenceStatus>('idle');
  const busy = refreshing || !!loading || crawl.state === 'running';
  const [resolved, setResolved] = useState(false);
  const replaced = crawl.state === 'done' && !!crawl.progress?.proposals;
  const blocked = !hydrated || replaced || resolved || busy || saveStatus === 'saving' || saveStatus === 'error';
  const [surveyCollapsed, setSurveyCollapsed] = useState(false);
  const [snapshotCollapsed, setSnapshotCollapsed] = useState(true);
  const [showAllMeta, setShowAllMeta] = useState(false);
  // direct camp field edits (bypassing proposal)
  const [campEdits, setCampEdits] = useState<Record<string, string>>({});
  const [campEditFields, setCampEditFields] = useState<Record<string, boolean>>({});
  const [savingCampField, setSavingCampField] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [keptSessions, setKeptSessions] = useState<string[]>([]);
  const [persistedSurveyEvents, setPersistedSurveyEvents] = useState<readonly ReviewSessionEvent[]>(surveyReviewEvents);
  const [initialEvents, setInitialEvents] = useState(surveyReviewEvents);
  // Browser journals are append-only within a session. A refresh may return
  // an older prefix, or arrive between two queued saves. Only remount the
  // editor for a longer server journal after our own queue has settled.
  if (saveStatus !== 'saving' && saveStatus !== 'error' &&
      surveyReviewEvents.length > persistedSurveyEvents.length) {
    setInitialEvents(surveyReviewEvents);
    setPersistedSurveyEvents(surveyReviewEvents);
    setSaveStatus('idle');
  }
  const newerFields = new Set(proposal.newerFields ?? []);
  const description = surveyReviewSession?.items.find(item => item.spec.target === 'description');
  const savedSource = description && lastDescriptionRevision(persistedSurveyEvents, description.metadata.name);
  if (savedSource && savedSource !== proposal.descriptionRevision) newerFields.add('description');
  const hasReviewWork = persistedSurveyEvents.length>0 || alreadyApplied.size>0 || !!notes.trim();
  const sourceChanged = proposal.contextFields?.some(field=>field==='websiteUrl'||field==='providerId');
  const handlePersistedSurveyEventsChange = useCallback((events: readonly ReviewSessionEvent[]) => {
    setPersistedSurveyEvents(events);
    setErrorMessage(null);
  }, []);
  const surveyReplaySummary = useMemo(
    () => deriveSurveyReplaySummary(surveyReviewSession, persistedSurveyEvents, alreadyApplied),
    [alreadyApplied, persistedSurveyEvents, surveyReviewSession],
  );
  const savedSurveyDecisionCount = surveyReplaySummary.resolvedCount;
  const surveyItemCount = surveyReviewSession?.items.length ?? 0;
  const blockedChoices = surveyReplaySummary.selected.filter(field=>newerFields.has(field));
  const blockedCitations = surveyReplaySummary.uncorrected.filter(field=>proposal.unavailableFields?.includes(field));
  const datesToCheck = surveyReplaySummary.datesToCheck;
  const canApplySurveyPartial = !datesToCheck.length && surveyReplaySummary.newlyApplicableCount > 0 && !blockedChoices.length && !blockedCitations.length;
  const canApplySurveyFull = !datesToCheck.length && !blockedChoices.length && !blockedCitations.length && surveyItemCount > 0 && surveyReplaySummary.isValid && savedSurveyDecisionCount >= surveyItemCount;

  const [savedFields, setSavedFields] = useState<Record<string, string>>({});
  const campData: Record<string, unknown> = { ...proposal.campData, ...savedFields };
  const campDomain = (() => {
    try { return new URL(proposal.sourceUrl).hostname.replace(/^www\./, ''); } catch { return ''; }
  })();
  const changedFieldNames = new Set(fields.map(([k]) => k));

  // Save a direct camp field edit (not via proposal)
  const saveCampField = async (field: string) => {
    const val = campEdits[field];
    if (val === undefined) return;
    setSavingCampField(field);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/admin/camps/${proposal.campId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: val }),
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, 'Failed to save field'));
      setCampEditFields(prev => { const n = { ...prev }; delete n[field]; return n; });
      setSavedFields(prev => ({ ...prev, [field]: val }));
      startRefresh(() => router.refresh());
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save field');
    } finally {
      setSavingCampField(null);
    }
  };

  const callApprove = async (keepPending: boolean, moveToNext = false) => {
    setLoading(keepPending ? 'keep' : 'approve');
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/admin/review/${proposal.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewerNotes: notes,
          keepPending,
          reviewSessionId: surveyReviewSessionId,
          expectedEventCount: persistedSurveyEvents.length,
        }),
      });
      if (res.status===409) {
        const conflict=await res.json().catch(()=>null);
        startRefresh(()=>router.refresh());
        setSurveyCollapsed(false);
        if (conflict?.newerFields?.length) {
          document.getElementById('review-choices')?.scrollIntoView({block:'start'});
          throw new Error('The listing changed while this review was open. Keep the newer values above, then apply the remaining choices.');
        }
        throw new Error(conflict?.error || 'This review changed. Check the refreshed choices.');
      }
      if (!res.ok) throw new Error(await readErrorMessage(res, 'Failed to apply proposal'));
      const result = await res.json().catch(() => null);
      if (result?.success !== true) throw new Error('Could not confirm the approval. Refresh before trying again.');
      const outcome = approveOutcome(result);
      if (keepPending && !outcome.stay) setNotes('');
      if (outcome.stay) {
        setErrorMessage(outcome.message);
        setKeptSessions(outcome.kept);
        setLoading(null);
        if (keepPending) router.refresh();
        else setResolved(true);
        return;
      }
      if (keepPending) {
        setLoading(null);
        startRefresh(() => router.refresh());
      } else if (moveToNext && queueContext?.nextHref) {
        router.push(queueContext.nextHref);
        router.refresh();
      } else {
        router.push(queueContext?.backHref ?? '/admin/changes');
        router.refresh();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to apply proposal');
      setLoading(null);
    }
  };

  const handleApprove = () => callApprove(false);
  const handleKeep = () => callApprove(true);
  const handleApproveAndNext = () => callApprove(false, true);

  const recrawl = (confirmed = false) => {
    if (blocked || !surveyReviewSessionId) return;
    if (!confirmed && hasReviewWork && !window.confirm('Recrawl this listing? A complete new proposal will replace the remaining choices. Applied changes stay on the listing. If the crawl fails or finds nothing new, this review stays open.')) return;
    setErrorMessage(null);
    return crawl.start(`/api/admin/camps/${proposal.campId}/crawl`, {
      replaceReview: { id: proposal.id, reviewSessionId: surveyReviewSessionId,
        expectedEventCount: persistedSurveyEvents.length, appliedFields: [...alreadyApplied] },
    });
  };

  const handleReject = async () => {
    if (!window.confirm(alreadyApplied.size
      ? 'Reject the remaining changes? Already applied changes will stay on the camp.'
      : 'Reject all proposed changes and close this review?')) return;
    setLoading('reject');
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/admin/review/${proposal.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewerNotes: notes, reviewSessionId: surveyReviewSessionId,
          expectedEventCount: persistedSurveyEvents.length, appliedFields: [...alreadyApplied],
        }),
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, 'Failed to reject proposal'));
      const result = await res.json().catch(() => null);
      if (result?.success !== true) throw new Error('Could not confirm the rejection. Refresh before trying again.');
      router.push(queueContext?.backHref ?? '/admin/changes');
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to reject proposal');
      setLoading(null);
    }
  };

  const fieldTimeline = (proposal.fieldTimeline ?? {}) as Record<string, { lastUpdatedAt: string | null; lastAttestedAt: string | null }>;
  const [proofOpen, setProofOpen] = useState<Set<string>>(new Set());
  const toggleProof = (f: string) => setProofOpen(prev => { const n = new Set(prev); n.has(f) ? n.delete(f) : n.add(f); return n; });

  const campSnapshot = (
      <div className="glass-panel p-5 admin-surface-raised">
        <div className="flex items-center justify-between mb-3">
          <h2 className={cn('font-semibold text-bark-600 text-sm uppercase tracking-wide', adminTheme.textStrong)}>Current Camp Data</h2>
          <button
            onClick={() => setShowAllMeta(v => !v)}
            className="text-xs text-bark-400 hover:text-pine-500 flex items-center gap-1 admin-text-muted"
          >
            {showAllMeta ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showAllMeta ? 'Show less' : 'Show all fields'}
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
          {(showAllMeta ? Object.keys(campData) : CAMP_META_FIELDS)
            .filter(f => !['id', 'slug', 'createdAt', 'updatedAt', 'savedBy', 'notifications', 'dataSourceCamps', 'fieldSources', 'fieldTimeline'].includes(f))
            .map(field => {
              const val = campData[field];
              const isChanged = changedFieldNames.has(field);
              const isEditingCamp = campEditFields[field];
              if (!showAllMeta && (val === null || val === undefined || val === '' || val === false)) return null;
              const proof = trustDisplays[field];
              const isProofOpen = proofOpen.has(field);

              return (
                <div key={field} className={cn(
                  'group py-1.5 px-1 rounded border-b border-cream-200/50',
                  isChanged && 'bg-amber-50/40',
                )}>
                  <p className="text-xs text-bark-300 uppercase tracking-wide flex items-center gap-1">
                    <span className={adminTheme.textMuted}>{FIELD_LABELS[field] ?? humanizeFieldName(field)}</span>
                    {/* Proof status icon */}
                    {proof ? (
                      <button
                        onClick={() => toggleProof(field)}
                        title={`${proof.accessibleName} — click to ${isProofOpen ? 'hide' : 'show'} detail`}
                        className="ml-1"
                      >
                        <TrustBadge camp={campData as never} display={proof} variant="dot" />
                      </button>
                    ) : (val !== null && val !== undefined && val !== '') ? (
                      <span title="No proof citation yet"><ShieldAlert className="w-3 h-3 ml-1 text-amber-400" /></span>
                    ) : null}
                    {INLINE_EDITABLE.has(field) && !isEditingCamp && (
                      <button
                        onClick={() => { setCampEditFields(p => ({ ...p, [field]: true })); setCampEdits(p => ({ ...p, [field]: String(val ?? '') })); }}
                        aria-label={`Edit ${FIELD_LABELS[field] ?? humanizeFieldName(field)}`}
                        className="sm:opacity-0 focus:opacity-100 group-hover:opacity-100 ml-1 text-bark-300 hover:text-pine-500 transition-opacity"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                  </p>
                  <FieldTimelineNote timeline={fieldTimeline[field]} className={cn('mt-0.5 text-[11px] text-bark-300', adminTheme.textMuted)} />
                  {isEditingCamp ? (
                    <div className="flex items-center gap-1 mt-1">
                      <CampFieldInput
                        field={field}
                        value={campEdits[field] ?? ''}
                        onChange={v => setCampEdits(p => ({ ...p, [field]: String(v ?? '') }))}
                        onCommit={() => saveCampField(field)}
                        onCancel={() => setCampEditFields(p => { const n = { ...p }; delete n[field]; return n; })}
                        className="border-pine-300 focus:border-pine-500"
                      />
                      <button onClick={() => saveCampField(field)} disabled={savingCampField === field} className="text-pine-500 hover:text-pine-700 p-1 shrink-0">
                        {savingCampField === field ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      </button>
                      <button onClick={() => setCampEditFields(p => { const n = { ...p }; delete n[field]; return n; })} className="text-bark-300 hover:text-red-400 p-1 shrink-0">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className={cn('text-bark-600 text-sm', adminTheme.text)}><CampFieldValue value={val} field={field} /></div>
                  )}
                  {/* Inline proof */}
                  {proof && isProofOpen && (
                    <div className="mt-1.5 rounded-lg bg-pine-50/60 border border-pine-200/50 px-2.5 py-2 space-y-1 admin-surface">
                      <TrustBadge camp={campData as never} display={proof} />
                      <p className={cn('text-xs text-bark-400', adminTheme.textMuted)}>
                        {[proof.actor, proof.at ? formatCampDate(proof.at) : null, proof.reason].filter(Boolean).join(' · ')}
                      </p>
                      {proof.excerpt && (
                        <p className={cn('text-xs text-bark-500 italic leading-relaxed break-words', adminTheme.text)}>&quot;{proof.excerpt}&quot;</p>
                      )}
                      {!proof.excerpt && (
                        <p className={cn('text-xs text-bark-400 italic', adminTheme.textMuted)}>Admin attestation — no excerpt</p>
                      )}
                      {proof.sourceRef && <p className="text-[11px] text-bark-400 break-all">Source: {proof.sourceRef}</p>}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>
  );

  return (
    <div className="space-y-6">
      <ReviewRecrawl
        proposalId={proposal.id}
        name={proposal.campName || 'this listing'}
        crawl={crawl}
        blocked={blocked || !surveyReviewSessionId}
        revision={JSON.stringify([surveyReviewSessionId, persistedSurveyEvents.length, [...alreadyApplied]])}
        start={() => void recrawl(true)}
      />
      {/* The decision card. Ask CampFit can show this same card (never a copy)
          in its panel; see ChatReviewHost. */}
      <ChatReviewHost
        proposalId={proposal.id}
        campName={proposal.campName}
        status={surveyItemCount ? `${savedSurveyDecisionCount} of ${surveyItemCount} decisions saved` : undefined}
      >
      {surveyReviewSession && surveyReviewSessionId && (
        <section id="review-choices" className="scroll-mt-20 sm:glass-panel sm:p-5 space-y-3" data-testid="real-proposal-survey-workbench">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-pine-500 admin-link" />
                <h2 className={cn('font-semibold text-bark-600 text-sm uppercase tracking-wide', adminTheme.textStrong)}>Review proposed changes</h2>
                <span className="rounded-full bg-pine-100 px-2 py-0.5 text-[11px] font-semibold text-pine-700 admin-chip">
                  {savedSurveyDecisionCount} of {surveyItemCount} decisions saved
                </span>
              </div>
              <p className={cn('mt-1 max-w-3xl text-xs text-bark-400', adminTheme.textMuted)}>
                Choices save automatically. Apply to update the listing. Corrections need separate verification.
              </p>
            </div>
            <button
              aria-expanded={!surveyCollapsed}
              onClick={() => setSurveyCollapsed((value) => !value)}
              className="flex items-center gap-1.5 text-xs text-bark-400 hover:text-pine-600 admin-text-muted"
            >
              {surveyCollapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
              {surveyCollapsed ? 'Show Survey' : 'Hide Survey'}
            </button>
          </div>

          {!!proposal.contextFields?.length && <p className="text-sm rounded-xl p-3 admin-surface">
            {sourceChanged ? 'The source website or provider changed. Keep the current listing and recrawl from the new source.' :
              'Listing edits since this crawl may affect related suggestions. Check the provider before applying them.'}
            {' '}Changed fields · {proposal.contextFields.map(humanizeFieldName).join(', ')}.
          </p>}
          {saveStatus === 'saving' && <p role="status">Saving decisions…</p>}
          <div hidden={surveyCollapsed} inert={busy || resolved || replaced} className="space-y-4">
            <ProposalFields
              key={initialEvents.length}
              session={surveyReviewSession} proposal={proposal}
              reviewSessionId={surveyReviewSessionId} initialEvents={initialEvents}
              appliedFields={alreadyApplied} newerFields={newerFields} newCamp={isNewCamp}
              onStatusChange={setSaveStatus} onPersistedEventsChange={handlePersistedSurveyEventsChange}
              fieldLabels={FIELD_LABELS}
            />
            <details>
              <summary className="cursor-pointer text-sm font-medium">Decision history</summary>
              <SurveyReviewTrail session={surveyReviewSession} events={persistedSurveyEvents} fieldLabels={FIELD_LABELS} />
            </details>
          </div>
        </section>
      )}

      {/* ── Review actions header (always visible) ── */}
      <div id="review-actions" className="scroll-mt-20 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-bark-600 text-sm uppercase tracking-wide admin-text-strong">
          Review actions
        </span>
        <span className="text-bark-300 ml-auto text-xs">
          {alreadyApplied.size > 0 && <span className="text-pine-500 mr-2">{alreadyApplied.size} applied</span>}
        </span>
        <button
          disabled={blocked}
          onClick={() => recrawl()}
          className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-cream-300 disabled:opacity-40 admin-chip"
        >
          {crawl.state === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {crawl.state === 'running' ? 'Checking provider…' : hasReviewWork ? 'Recrawl and replace if successful' : 'Recrawl'}
        </button>
        {crawl.logHref && <Link className="text-xs underline" href={crawl.logHref}>View log</Link>}
      </div>
      {!resolved && <div className="space-y-2 text-sm">
        {datesToCheck.length>0 && <p role="alert"><a href={'#check-'+datesToCheck[0]} onClick={()=>setSurveyCollapsed(false)} className="underline">Confirm the season for the saved date</a></p>}
        {blockedCitations.length>0 && <p role="alert"><a href="#review-choices" onClick={()=>setSurveyCollapsed(false)} className="underline">Change the selection for missing evidence</a> · {blockedCitations.map(humanizeFieldName).join(', ')}</p>}
        {blockedChoices.length>0 && <p role="alert"><a href="#review-choices" onClick={()=>setSurveyCollapsed(false)} className="underline">Keep newer values first</a> · {blockedChoices.map(humanizeFieldName).join(', ')}</p>}
        {saveStatus==='error' && <a href="#review-choices" className="underline" onClick={()=>setSurveyCollapsed(false)}>Review unsaved decisions</a>}
        <p>{surveyReplaySummary.newlyApplicableCount} selected for the listing · {surveyItemCount-savedSurveyDecisionCount} undecided · {alreadyApplied.size} already applied</p>
        {surveyItemCount>savedSurveyDecisionCount && <a href="#review-choices" className="underline" onClick={()=>setSurveyCollapsed(false)}>Finish the remaining fields to resolve this review</a>}
      </div>}
      {crawl.note && crawl.state === 'running' && <p role="status">{crawl.note}</p>}
      {crawl.error && <p role="alert">{crawl.error}</p>}
      {crawl.state === 'done' && <p role="status">
        {replaced ? 'A new proposal replaced this review.' : crawl.progress?.preserved
          ? 'The listing, evidence or saved decisions changed. Reload before continuing.'
          : 'This crawl produced no replacement.'} {crawl.progress?.proposals} proposals · {crawl.progress?.errors} errors.{' '}
        {!!crawl.progress?.preserved && <button className="underline" onClick={()=>window.location.reload()}>Reload review</button>}
        {replaced && <Link className="underline" href={crawl.reviewHref ?? queueContext?.backHref ?? '/admin/changes'}>Open new suggestions</Link>}
      </p>}
      {resolved && <Link href={queueContext?.backHref ?? '/admin/changes'} className="underline">Review closed. Return to queue</Link>}
      {keptSessions.length > 0 && (
        <div data-testid="kept-session-times" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-semibold">Applied. These session times were kept on purpose, not replaced:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {keptSessions.map((sentence, index) => <li key={`kept-${index}`}>{sentence}</li>)}
          </ul>
        </div>
      )}
      {errorMessage && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* ── Decision actions ──────────────────────────────────── */}
        <div className="glass-panel p-5 admin-surface-raised">
          <h3 className={cn('font-semibold text-bark-600 mb-3', adminTheme.textStrong)}>Reviewer Notes</h3>
          <textarea
            aria-label="Reviewer notes"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Optional. Saved when you apply or reject changes."
            rows={2}
            className="w-full text-sm border border-cream-400/60 rounded-xl p-3 focus:outline-none focus:border-pine-400 resize-none bg-cream-50 admin-surface"
          />

          <div className="grid @md:grid-cols-2 gap-2 mt-3">
            <button
              onClick={handleApprove}
              disabled={blocked || !hasSurveyReviewSession || !canApplySurveyFull}
              className="btn-primary w-full gap-2 disabled:opacity-50"
              title="Apply all saved decisions and close this proposal"
            >
              {loading === 'approve' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Apply & Resolve
            </button>
            <button
              onClick={handleApproveAndNext}
              disabled={blocked || !hasSurveyReviewSession || !canApplySurveyFull || !queueContext?.nextHref}
              className="btn-secondary w-full gap-2 disabled:opacity-50"
              title="Apply all saved decisions and move straight to the next proposal in this queue"
            >
              {loading === 'approve' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
              Apply & Next
            </button>
            <button
              onClick={handleKeep}
              disabled={blocked || !hasSurveyReviewSession || !canApplySurveyPartial}
              className="btn-secondary w-full gap-2 disabled:opacity-50"
              title="Apply saved decisions but keep this proposal in queue for future review"
            >
              {loading === 'keep' ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookmarkCheck className="w-4 h-4" />}
              Apply & Keep Reviewing
            </button>
            <button
              onClick={()=>handleReject()}
              disabled={blocked}
              className="btn-secondary w-full gap-2 text-red-500 hover:bg-red-50 disabled:opacity-50"
            >
              {loading === 'reject' ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
              {alreadyApplied.size ? 'Reject remaining changes' : 'Reject All'}
            </button>
          </div>
        </div>
      </ChatReviewHost>

      {/* ── Source and hints ──────────────────────────────────── */}
      <div className="space-y-4">
        <div className="glass-panel p-5 space-y-3 admin-surface-raised">
          <h3 className={cn('font-semibold text-bark-600 mb-1 text-sm', adminTheme.textStrong)}>Source</h3>
          <AdminSourceLink
            url={proposal.sourceUrl}
            icon="external"
            className="flex items-start gap-1.5 text-xs leading-relaxed"
          />

          {proposal.crawlRunId && (
            <a
              href={`/admin/crawls?runId=${proposal.crawlRunId}`}
              className="flex items-center gap-1.5 text-xs text-pine-500 hover:text-pine-700"
            >
              <GitBranch className="w-3.5 h-3.5 shrink-0" />
              View crawl run logs
              {proposal.crawlStartedAt && (
                <span className="text-bark-300 ml-1">
                  · {formatCampDateTime(proposal.crawlStartedAt, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                </span>
              )}
            </a>
          )}

          <div className={cn('border-t border-cream-300 pt-3 space-y-1 text-xs text-bark-400 dark:border-[var(--admin-border)]', adminTheme.textMuted)}>
            <p>Model: <span className="font-mono">{proposal.extractionModel}</span></p>
            <p>Proposed: {formatCampDateTime(proposal.createdAt)}</p>
            {proposal.crawlTriggeredBy && <p>Triggered by: {proposal.crawlTriggeredBy}</p>}
            <p>{fields.length + alreadyApplied.size} field{(fields.length + alreadyApplied.size) !== 1 ? 's' : ''} in proposal</p>
          </div>

          <SnapshotDrilldown proposalId={proposal.id} snapshotRef={proposal.snapshotRef} />
        </div>

        {canManageHints && campDomain && <SiteHints domain={campDomain} proposalId={proposal.id} />}
      </div>

      {/* ── Current Camp Data (collapsed by default) ─── */}
      <div>
        <button
          onClick={() => setSnapshotCollapsed(v => !v)}
          className="flex items-center gap-1.5 font-semibold text-bark-600 text-sm uppercase tracking-wide hover:text-bark-700 mb-3 admin-text-strong"
        >
          {snapshotCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          Current Camp Data
        </button>
        {!snapshotCollapsed && campSnapshot}
      </div>
    </div>
  );
}

function compareFieldPriority(fieldA: string, fieldB: string) {
  const priorityA = FIELD_PRIORITY[fieldA] ?? 100;
  const priorityB = FIELD_PRIORITY[fieldB] ?? 100;
  if (priorityA !== priorityB) return priorityA - priorityB;
  return fieldA.localeCompare(fieldB);
}

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'object') return JSON.stringify(val);
  if (typeof val === 'string' && val.match(/^\d{4}-\d{2}-\d{2}/)) {
    return formatCampDate(val);
  }
  return String(val);
}

function AdminSourceLink({
  url,
  maxLength,
  icon = 'link',
  className,
}: {
  url: string;
  maxLength?: number;
  icon?: 'link' | 'external';
  className?: string;
}) {
  const safeHref = safeExternalHref(url);
  const content = (
    <>
      {icon === 'external' ? (
        <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5" />
      ) : (
        <Link2 className="w-3 h-3 shrink-0" />
      )}
      {displayExternalUrl(url, maxLength)}
    </>
  );

  if (!safeHref) {
    return (
      <span className={cn('inline-flex items-center gap-1 break-all text-bark-400', className)}>
        {content}
      </span>
    );
  }

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className={cn('inline-flex items-center gap-1 break-all text-pine-500 hover:text-pine-700', className)}
    >
      {content}
    </a>
  );
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null);
  if (body && typeof body.error === 'string' && body.error.trim()) {
    return body.error;
  }
  return fallback;
}

function deriveSurveyReplaySummary(
  session: CampReviewQueueSession | undefined,
  events: readonly ReviewSessionEvent[],
  alreadyApplied: ReadonlySet<string>,
) {
  if (!session) {
    return { isValid: false, resolvedCount: 0, datesToCheck: [] as string[], selected: [] as string[], uncorrected: [] as string[], newlyApplicableCount: 0 };
  }

  const applyResult = deriveReviewSessionApplyResultForSnapshot({
    snapshot: session,
    events,
    requiredResolvedItems: 'none',
  });
  if (!applyResult.ok) {
    return { isValid: false, resolvedCount: 0, datesToCheck: [] as string[], selected: [] as string[], uncorrected: [] as string[], newlyApplicableCount: 0 };
  }

  const itemByName = new Map(session.items.map((item) => [item.metadata.name, item]));
  const selected = applyResult.results.filter((result) => {
    const target = itemByName.get(result.reviewItemName)?.spec.target;
    return Boolean(
      target &&
      !alreadyApplied.has(target) &&
      result.decision === 'accept-proposed' &&
      result.selectedCandidateRole === 'proposed',
    );
  }).map(result=>itemByName.get(result.reviewItemName)!.spec.target);

  return {
    selected,
    datesToCheck: applyResult.results.flatMap(result => {
      const target = itemByName.get(result.reviewItemName)!.spec.target;
      return selected.includes(target) && needsSeasonCheck(target, result.effectiveValue,
        applyResult.replayedSession.notesByItemName[result.reviewItemName]) ? [target] : [];
    }),
    uncorrected: applyResult.results.filter(result=>result.editedValue===undefined)
      .map(result=>itemByName.get(result.reviewItemName)!.spec.target).filter(field=>selected.includes(field)),
    isValid: true,
    resolvedCount: session.items.filter(item =>
      alreadyApplied.has(item.spec.target) ||
      applyResult.results.some(result => result.reviewItemName === item.metadata.name),
    ).length,
    newlyApplicableCount: selected.length,
  };
}
