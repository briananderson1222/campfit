import { CheckLinksButton } from './check-links-button';
import { BackLink } from '@/components/admin/workspace';
import { getProviderReview } from '@/lib/admin/provider-review';
import { ProviderReviewPanel } from './provider-review';
import Link from 'next/link';
import { getDraftStatus } from '@/lib/admin/directory-repository';
import { DecisionForm } from '@/components/admin/decision-form';
import { notFound } from 'next/navigation';
import { areaName } from '@/lib/communities';
import { ExternalLink, Eye } from 'lucide-react';
import { previewProviderFor } from '@/lib/listing-access';
import { RecrawlButton } from '../recrawl-button';
import { CampEditor } from './camp-editor';
import { EntityOpsPanel } from '@/components/admin/entity-ops-panel';
import { CampInvestigation } from '@/components/admin/camp-investigation';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { getCampFieldTimeline } from '@/lib/admin/field-metadata';
import { coverageFromRollup, deriveCampVerification } from '@/lib/admin/verification-authority';
import { getAdminCampDetail, getAdminCampPendingProposals } from '@/lib/admin/camp-repository';
import { getAdminCampSiteHints } from '@/lib/admin/site-hint-repository';
import { loadMissingRequirements } from '@/lib/admin/missing-requirements';
import { MissingRequirementsPanel } from '@/components/admin/missing-requirements-panel';
import { CAMP_SECTIONS, RecordLinks, RecordNav, RecordOpenWork, RecordWorkList, recordSections } from '@/components/admin/record-sections';
import { campChangeItems, waitingItems } from '@/components/admin/record-work';
import { recordWaiting } from '@/lib/admin/record-work-repository';
import { getStaffPrep, registrationPrepRollout } from '@/lib/registration-prep-repository';
import { inRolloutScope } from '@/lib/rollout';
import { denverDate } from '@/lib/types';
import { RegistrationPrepPanel } from './registration-prep';
import { loadRegistrationEventsSection } from './registration-events-section';
import { loadCareQuotesSection } from './care-quotes-section';
import { staffingLead } from '@/lib/staffing';

export const dynamic = 'force-dynamic';

function domainOf(url: string | null): string {
  if (!url) return '';
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export default async function AdminCampDetailPage(props: { searchParams?: Promise<{from?:string}>; params: Promise<{ campId: string }> }) {
  const params = await props.params;
  const communitySlug = await getCampCommunitySlug(params.campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) notFound();
  const camp = await getAdminCampDetail(params.campId);
  if (!camp) notFound();

  const domain = domainOf(camp.websiteUrl);
  const [draft, pendingProposals, siteHints, coverage, review, waitingOn, previewProvider] = await Promise.all([
    getDraftStatus(camp.id),
    getAdminCampPendingProposals(params.campId),
    auth.access.isAdmin ? getAdminCampSiteHints(domain) : undefined,
    deriveCampVerification(params.campId)
      .then(rollup => coverageFromRollup(rollup, camp))
      .catch(err => { console.error('[admin/camps] deriveCampVerification failed:', err); return null; }),
    communitySlug && camp.dataConfidence !== 'VERIFIED'
      ? getProviderReview(camp.id, communitySlug, { loaded: camp }).catch(err => {
        console.error('[admin/camps] provider review unavailable', err);
        return null;
      }) : null,
    // Corrections and flags are extra rows under Open work. Without them the page still works.
    recordWaiting('CAMP', camp.id).catch(err => {
      console.error('[admin/camps] recordWaiting failed:', err);
      return { flags: 0, corrections: [] };
    }),
    // Site admins: the provider preview that can open this public camp. A shortcut, so it fails quietly.
    previewProviderFor(auth.access, camp.id).catch(err => {
      console.error('[admin/camps] previewProviderFor failed:', err);
      return null;
    }),
  ]);
  // After the parallel reads above, not among them: it derives the camp and
  // each session, and holds no connection between reads.
  const missingRequirements = await loadMissingRequirements(params.campId).catch((err) => {
    console.error('[admin/camps] loadMissingRequirements failed:', err);
    return 'unavailable' as const;
  });
  const fieldTimeline = await getCampFieldTimeline(params.campId).catch((err) => {
    console.error('[admin/camps] getCampFieldTimeline failed:', err);
    return {};
  });
  // Registration prep: nothing is read or shown while its switch is off.
  const prepRollout = registrationPrepRollout();
  const prepRecords = prepRollout.mode === 'off' ? null : await getStaffPrep(camp.id).catch((err) => {
    console.error('[admin/camps] getStaffPrep failed:', err instanceof Error ? err.message : err);
    return 'unavailable' as const;
  });
  const prepInScope = inRolloutScope(prepRollout, { id: camp.id, communitySlug: camp.communitySlug });
  // Pilot panels: each reads nothing and is null while its switch is off.
  const [registrationEvents, careQuotes] = await Promise.all([loadRegistrationEventsSection(camp), loadCareQuotesSection(camp)]);

  // Pending changes are reviewed first: a new crawl would replace what the reviewer is reading.
  const crawlable = !camp.archivedAt && Boolean(camp.websiteUrl) && !pendingProposals.length;
  const fromSourceCheck = (await props.searchParams)?.from === 'follow-up';
  const showDraft = Boolean(draft) && !camp.archivedAt;
  const showProviderReview = Boolean(review) && !draft && !pendingProposals.length;
  // Matches what MissingRequirementsPanel renders: a list, or an error line.
  const showRequirements =
    missingRequirements === 'unavailable' ||
    (missingRequirements !== null && missingRequirements.dataConfidence !== 'VERIFIED');
  const work = [...campChangeItems(camp.id, pendingProposals), ...waitingItems('camp', waitingOn)];
  const waiting =
    work.length + Number(showDraft) + Number(showProviderReview) + Number(showRequirements);

  return (
    <div className="space-y-6">
      <div>
        {fromSourceCheck ? (
          <BackLink href={'/admin/source-checks?campId=' + encodeURIComponent(camp.id)}>Return to source check</BackLink>
        ) : (
          <BackLink href={camp.archivedAt ? '/admin/camps?archived=1' : '/admin/camps'}>Back to camps</BackLink>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 basis-56 min-w-0 [overflow-wrap:anywhere]">
            <h1 className="font-display text-2xl font-extrabold text-bark-700 dark:text-cream-100 [overflow-wrap:anywhere] leading-tight">{camp.name}</h1>
            {camp.organizationName && (
              <p className="text-sm text-bark-400 dark:text-bark-300 mt-0.5">{camp.organizationName}</p>
            )}
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <span className="text-sm text-bark-500">{areaName(camp.communitySlug)}</span>
              <details className="text-xs text-bark-500 [overflow-wrap:anywhere]">
                <summary className="cursor-pointer py-2">Record ID</summary>
                <code>{camp.id}</code>
              </details>
              {camp.archivedAt && (
                <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                  Archived
                </span>
              )}
            </div>
          </div>
          {/* A crawl is the main way to confirm this record is current, so it leads the page. */}
          {!camp.archivedAt && !draft && <CheckLinksButton id={camp.id} />}
          {crawlable && <RecrawlButton prominent campId={camp.id} campName={camp.name} />}
          {!camp.archivedAt && !draft && <Link
            href={`/c/${camp.communitySlug}/camps/${camp.slug}`}
            target="_blank"
            className="btn-secondary min-h-11 gap-1.5 text-sm shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Public page
          </Link>}
          {previewProvider && <Link
            href={`/provider/preview/${encodeURIComponent(previewProvider)}?view=approved&camp=${encodeURIComponent(camp.id)}`}
            prefetch={false}
            aria-label={`View ${camp.name} as provider`}
            title="View as provider (read only)"
            className="btn-secondary min-h-11 min-w-11 px-0 justify-center shrink-0"
          >
            <Eye className="w-4 h-4" aria-hidden />
          </Link>}
        </div>
      </div>

      <RecordNav sections={recordSections(CAMP_SECTIONS, waiting)} />

      <RecordOpenWork kind="camp" waiting={waiting}>
        {draft && showDraft && <div className="glass-panel flex w-full flex-wrap gap-3 p-4 text-sm" key={draft.version}>
          <p className="w-full font-bold">Draft · Hidden from families</p>
          <p className="w-full">Check the source, city, program type and session dates below. Review any matches before publishing.</p>
          {draft.ready ? <DecisionForm id={camp.id} kind="camp" version={draft.version} action="publish"/> :
            !camp.city?.trim() ? <p><a className="underline" href="#camp-city">Add the missing city</a> before publishing.</p> :
            <p>Check the name, website and provider status before publishing.</p>}
          <DecisionForm id={camp.id} kind="camp" version={draft.version} action="decline"/>
        </div>}
        <RecordWorkList items={work} />
        {/* Other pages link here to check what still needs evidence. */}
        <div id="verification" className="scroll-mt-20">
          {review && showProviderReview && <ProviderReviewPanel key={review.version} review={review} campId={camp.id} />}
          <MissingRequirementsPanel guidance={missingRequirements} />
        </div>
      </RecordOpenWork>

      <CampInvestigation
        key={camp.id}
        campId={camp.id}
        campName={camp.name}
        draft={Boolean(draft)}
        canInvestigate={auth.access.isAdmin}
        viewer={auth.access.userId}
      />

      <CampEditor
        camp={{ ...camp, fieldTimeline }}
        pendingProposals={pendingProposals}
        siteHints={siteHints}
        provider={camp.provider}
        domain={domain}
        coverage={coverage}
        registrationEvents={registrationEvents}
        careQuotes={careQuotes}
        registrationPrep={prepRecords && (
          <RegistrationPrepPanel
            campId={camp.id}
            program={{ campType: camp.campType, campTypes: camp.campTypes ?? [] }}
            records={prepRecords}
            audience={prepRollout.mode === 'on' && prepInScope ? 'families'
              : prepRollout.mode === 'staff' && prepRollout.accounts.size > 0 && prepInScope ? 'pilot' : 'staff'}
            archived={Boolean(camp.archivedAt)}
            today={denverDate()}
          />
        )}
        history={
          <>
            <RecordLinks
              links={[
                { label: 'Decision history', href: `/admin/drafts?tab=history&entity=${camp.id}` },
                { label: 'Check duplicates', href: `/admin/drafts?tab=duplicates&q=${encodeURIComponent(camp.name)}` },
                ...(camp.mergedIntoId ? [{ label: 'Open primary camp', href: `/admin/camps/${camp.mergedIntoId}` }] : []),
                { label: 'Camp drafts', href: '/admin/drafts?tab=drafts' },
              ]}
            />
            <EntityOpsPanel entityType="CAMP" entityId={camp.id} allowAccreditation staffingLead={staffingLead(camp)} />
          </>
        }
      />
    </div>
  );
}
