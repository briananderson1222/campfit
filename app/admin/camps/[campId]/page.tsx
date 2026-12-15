import { getProviderReview } from '@/lib/admin/provider-review';
import { ProviderReviewPanel } from './provider-review';
import Link from 'next/link';
import { getDraftStatus } from '@/lib/admin/directory-repository';
import { DecisionForm } from '../../directory/decision';
import { notFound } from 'next/navigation';
import { ExternalLink, ArrowLeft } from 'lucide-react';
import { CampEditor } from './camp-editor';
import { EntityOpsPanel } from '@/components/admin/entity-ops-panel';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { getCampFieldTimeline } from '@/lib/admin/field-metadata';
import { coverageFromRollup, deriveCampVerification } from '@/lib/admin/verification-authority';
import { getAdminCampDetail, getAdminCampPendingProposals } from '@/lib/admin/camp-repository';
import { getAdminCampSiteHints } from '@/lib/admin/site-hint-repository';
import { loadMissingRequirements } from '@/lib/admin/missing-requirements';
import { MissingRequirementsPanel } from '@/components/admin/missing-requirements-panel';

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
  const [draft, pendingProposals, siteHints, coverage, review] = await Promise.all([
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

  return (
    <div>
      {(await props.searchParams)?.from === 'follow-up' && (
        <Link className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-pine-700 underline py-3"
          href={'/admin/crawl-failures?campId=' + encodeURIComponent(camp.id)}>
          <ArrowLeft size={16}/>Return to listing check
        </Link>
      )}
      <div className="flex items-center gap-3 mb-6">
        <Link href="/admin/camps" aria-label="Back to camps" className="text-bark-300 hover:text-bark-500 transition-colors">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="font-display text-2xl font-extrabold text-bark-700 dark:text-cream-100 truncate">{camp.name}</h1>
          {camp.organizationName && (
            <p className="text-sm text-bark-400 dark:text-bark-300 mt-0.5">{camp.organizationName}</p>
          )}
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <p className="text-xs text-bark-300">{camp.communitySlug} · {camp.id}</p>
            {camp.archivedAt && (
              <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                Archived
              </span>
            )}
          </div>
        </div>
        {!camp.archivedAt && !draft && <Link
          href={`/c/${camp.communitySlug}/camps/${camp.slug}`}
          target="_blank"
          className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-cream-300 text-bark-400 hover:text-pine-600 hover:border-pine-300 transition-colors shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" /> Public page
        </Link>}
      </div>

      <section className="mb-5 flex flex-wrap items-center gap-3 text-sm">
        <Link href="/admin/directory?tab=drafts" className="underline">Camp drafts</Link>
        <Link href={`/admin/directory?tab=history&entity=${camp.id}`} className="underline">Decision history</Link>
        <Link href={`/admin/directory?tab=duplicates&q=${encodeURIComponent(camp.name)}`} className="underline">Check duplicates</Link>
        {camp.mergedIntoId && <Link href={`/admin/camps/${camp.mergedIntoId}`} className="underline">Open primary camp</Link>}
        {draft && !camp.archivedAt && <div className="glass-panel flex w-full flex-wrap gap-3 p-4" key={draft.version}>
          <p className="w-full font-bold">Draft · Hidden from families</p>
          <p className="w-full">Check the source, city, program type and session dates below. Review any matches before publishing.</p>
          {draft.ready ? <DecisionForm id={camp.id} kind="camp" version={draft.version} action="publish"/> :
            !camp.city?.trim() ? <p><a className="underline" href="#camp-city">Add the missing city</a> before publishing.</p> :
            <p>Check the name, website and provider status before publishing.</p>}
          <DecisionForm id={camp.id} kind="camp" version={draft.version} action="decline"/>
        </div>}
      </section>

      <div id="verification" className="mb-5 scroll-mt-20">
        {review && !draft && !pendingProposals.length && <ProviderReviewPanel key={review.version} review={review} campId={camp.id} />}
        <MissingRequirementsPanel guidance={missingRequirements} />
      </div>

      <CampEditor
        camp={{ ...camp, fieldTimeline }}
        pendingProposals={pendingProposals}
        siteHints={siteHints}
        provider={camp.provider}
        domain={domain}
        coverage={coverage}
      />

      <EntityOpsPanel entityType="CAMP" entityId={camp.id} allowAccreditation />
    </div>
  );
}
