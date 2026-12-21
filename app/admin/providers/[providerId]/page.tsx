import { CareDrafts } from './care-drafts';
import { isProviderDomain } from '@/lib/admin/onboarding-validation';
import { BackLink } from '@/components/admin/workspace';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getProvider, getProviderCamps, getProviderPendingProposals, getPendingProviderChangeProposals, getVisibleProviderBranches } from '@/lib/admin/provider-repository';
import { ProviderBranches } from '@/components/admin/provider-branches';
import { cn } from '@/lib/utils';
import { ExternalLink, Building2, RefreshCw } from 'lucide-react';
import { CATEGORY_LABELS, STATUS_CONFIG } from '@/lib/types';
import type { CampCategory, RegistrationStatus, DataConfidence } from '@/lib/types';
import { ProviderCrawling, ProviderEditor } from './provider-editor';
import { availableCareDrafts } from '@/lib/admin/aftercare-drafts';
import { PROVIDER_SECTIONS, RecordLinks, RecordNav, RecordOpenWork, RecordSection, RecordWorkList, recordSections } from '@/components/admin/record-sections';
import { providerWorkItems, waitingItems } from '@/components/admin/record-work';
import { recordWaiting } from '@/lib/admin/record-work-repository';
import { EntityOpsPanel } from '@/components/admin/entity-ops-panel';
import { FirstCrawlOffer } from './first-crawl-offer';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProviderCommunitySlug } from '@/lib/admin/community-access';
import { getProviderFieldTimeline } from '@/lib/admin/field-metadata';
import { getProviderEditorSiteHints } from '@/lib/admin/site-hint-repository';

export const dynamic = 'force-dynamic';

// ── Helpers ───────────────────────────────────────────────────────────────────

function relativeDate(dateStr: string | null | undefined): string {
  if (!dateStr) return 'Never';
  const diff = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(diff / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}yr ago`;
}

function shortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function StatCard({
  label,
  value,
  highlight,
}: {
  label: string;
  value: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div className={cn(
      'glass-panel p-4',
      highlight && 'border-amber-300/60 bg-amber-50/30'
    )}>
      <p className="text-xs text-bark-300 uppercase tracking-wide mb-1">{label}</p>
      <p className="font-display text-2xl font-extrabold text-bark-700">{value}</p>
    </div>
  );
}

function DataConfidenceBadge({ value }: { value: DataConfidence }) {
  const colors: Record<DataConfidence, string> = {
    VERIFIED: 'bg-pine-100 text-pine-700',
    STALE: 'bg-amber-100 text-amber-700',
    PLACEHOLDER: 'bg-red-100 text-red-600',
  };
  return (
    <span className={cn(
      'inline-block px-2 py-0.5 rounded-full text-xs font-semibold',
      colors[value] ?? 'bg-cream-200 text-bark-400'
    )}>
      {value}
    </span>
  );
}

function StatusBadge({ value }: { value: RegistrationStatus }) {
  const cfg = STATUS_CONFIG[value];
  return (
    <span className={cn(
      'inline-block px-2 py-0.5 rounded-full text-xs font-semibold',
      cfg?.color ?? 'bg-cream-200 text-bark-400'
    )}>
      {cfg?.label ?? value}
    </span>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function ProviderDetailPage(
  props: {
    params: Promise<{ providerId: string }>;
    searchParams: Promise<{ archived?: string; created?: string; draft?:string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { providerId } = params;
  const communitySlug = await getProviderCommunitySlug(providerId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) notFound();
  const archived = searchParams.archived === '1' ? 'archived' : 'active';

  const [provider, camps, proposals] = await Promise.all([
    getProvider(providerId),
    getProviderCamps(providerId, archived),
    getProviderPendingProposals(providerId),
  ]);

  if (!provider) notFound();

  const canCrawl = !provider.archivedAt && !provider.requiresRender;
  const hasListing = !!(provider.crawlRootUrl || provider.websiteUrl);
  const shouldOfferFirstCrawl = canCrawl && hasListing && provider.crawlableCampCount === 0;

  // Fetch crawl site hints + provider proposals
  const [siteHints, providerChangeProposals, careDrafts, waitingOn, branches] = await Promise.all([
    auth.access.isAdmin ? getProviderEditorSiteHints(provider.domain) : undefined,
    getPendingProviderChangeProposals(providerId),
    // Only to know whether the prepared drafts are waiting. CareDrafts loads its own.
    auth.access.isAdmin && !provider.archivedAt ? availableCareDrafts(provider) : [],
    // Flags are an extra row under Open work. Without them the page still works.
    recordWaiting('PROVIDER', provider.id).catch(err => {
      console.error('[admin/providers] recordWaiting failed:', err);
      return { flags: 0, corrections: [] };
    }),
    // Other community branches on the same website, only in areas this viewer covers.
    getVisibleProviderBranches(provider, auth.access.isAdmin ? null : auth.access.communities),
  ]);
  const addBranchHref = auth.access.isAdmin && !provider.archivedAt && isProviderDomain(provider.domain)
    ? `/admin/providers/new?branchOf=${encodeURIComponent(provider.id)}`
    : null;
  const fieldTimeline = await getProviderFieldTimeline(providerId).catch(() => ({}));

  const avgConfPct = provider.avgConfidence != null
    ? `${Math.round(provider.avgConfidence * 100)}% of ${provider.avgConfidenceCount}`
    : 'Not reported';

  // Everything waiting on a person here, in one list: changes to this
  // provider's camps open in the camp review, changes to the provider record
  // in the provider review.
  const work = [...providerWorkItems(provider, proposals, providerChangeProposals), ...waitingItems('provider', waitingOn)];
  const waiting = work.length + Number(careDrafts.length > 0) + Number(shouldOfferFirstCrawl);
  const crawlableCamps = canCrawl ? provider.crawlableCampCount : 0;

  return (
    <div className="space-y-6">
      <div>
        <BackLink href={provider.archivedAt ? '/admin/providers?archived=1' : '/admin/providers'}>Back to providers</BackLink>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 basis-56 min-w-0 [overflow-wrap:anywhere]">
            <h1 className="font-display text-2xl font-extrabold text-bark-700 dark:text-cream-100 [overflow-wrap:anywhere] leading-tight">
              {provider.name}
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              {provider.domain && (
                <a
                  href={provider.websiteUrl ?? `https://${provider.domain}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-bark-500 hover:text-pine-500 transition-colors"
                >
                  {provider.domain}
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {provider.city && (
                <span className="text-sm text-bark-500">{provider.city}</span>
              )}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pine-100 text-pine-700 text-xs font-semibold">
                <Building2 className="w-3 h-3" />
                {provider.campCount ?? 0} camp{provider.campCount !== 1 ? 's' : ''}
              </span>
              {provider.archivedAt && (
                <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                  Archived
                </span>
              )}
            </div>
            <ProviderBranches communitySlug={provider.communitySlug} branches={branches} addBranchHref={addBranchHref} />
          </div>
          {/* The same place as a camp's crawl. A provider crawls several camps, with choices, so this opens that section. */}
          {crawlableCamps > 0 && (
            <a href="#crawling" className="btn-primary min-h-11 gap-1.5 text-sm shrink-0">
              <RefreshCw className="h-4 w-4" aria-hidden /> Crawl camps
            </a>
          )}
          {auth.access.isAdmin && !provider.archivedAt && (
            <Link href={`/provider/preview/${encodeURIComponent(provider.id)}`} prefetch={false} className="btn-secondary min-h-11 gap-1.5 text-sm shrink-0">
              View as provider
            </Link>
          )}
        </div>
      </div>

      {searchParams.draft==='conflict' && <p role="alert">Draft unavailable. Check for existing listings or a change to the provider source.</p>}

      <RecordNav sections={recordSections(PROVIDER_SECTIONS, waiting)} />

      <RecordOpenWork kind="provider" waiting={waiting}>
        <RecordWorkList items={work} />
        {shouldOfferFirstCrawl && <FirstCrawlOffer providerId={provider.id} />}
        {careDrafts.length > 0 && <CareDrafts provider={provider} />}
      </RecordOpenWork>

      <RecordSection id="details" title="Details">
        {/* ── Rollup stats ── */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Camps" value={provider.campCount ?? 0} />
          <StatCard
            label="Pending camp changes"
            value={provider.pendingProposals ?? 0}
            highlight={(provider.pendingProposals ?? 0) > 0}
          />
          <StatCard label="Last crawled" value={relativeDate(provider.lastCrawledAt)} />
          <StatCard label="Average confidence" value={avgConfPct} />
        </div>

        {/* ── Provider info (inline editable) ── */}
        <ProviderEditor provider={{ ...provider, fieldTimeline }} />
      </RecordSection>

      {/* ── Camps table ── */}
      <RecordSection
        id="camps"
        title={`${archived === 'archived' ? 'Archived camps' : 'Camps'} (${camps.length})`}
        actions={
          <div className="flex flex-wrap items-center gap-x-4 text-sm font-semibold text-pine-700">
            <Link
              href={archived === 'archived' ? `/admin/providers/${provider.id}#camps` : `/admin/providers/${provider.id}?archived=1#camps`}
              className="inline-flex min-h-11 items-center underline"
            >
              {archived === 'archived' ? 'View active camps' : 'View archived camps'}
            </Link>
            <Link href={`/admin/camps/new?providerId=${provider.id}`} className="inline-flex min-h-11 items-center underline">
              + Add camp
            </Link>
          </div>
        }
      >
        <div className="glass-panel overflow-hidden">
        {camps.length === 0 ? (
          <div className="px-5 py-10 text-center text-bark-500 text-sm">
            {archived === 'archived' ? 'No archived camps for this provider.' : 'No camps linked to this provider yet.'}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-cream-200/60 text-xs text-bark-300 uppercase tracking-wide">
                <th className="text-left px-4 py-3 font-semibold">Camp</th>
                <th className="text-left px-4 py-3 font-semibold hidden sm:table-cell">Category</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                <th className="text-left px-4 py-3 font-semibold hidden md:table-cell">Confidence</th>
                <th className="text-left px-4 py-3 font-semibold hidden lg:table-cell">Last verified</th>
                <th className="text-center px-4 py-3 font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody>
              {camps.map((camp: any, i: number) => (
                <tr
                  key={camp.id}
                  className={cn(
                    'border-b border-cream-200/50 hover:bg-cream-100/60 transition-colors',
                    i % 2 === 0 ? 'bg-white/20' : 'bg-cream-50/30'
                  )}
                >
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/admin/camps/${camp.id}`}
                      className="font-medium text-bark-700 hover:text-pine-600 transition-colors"
                    >
                      {camp.name}
                    </Link>
                    {camp.archivedAt && (
                      <div className="text-[11px] font-semibold text-red-600 mt-0.5">Archived</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 hidden sm:table-cell">
                    <span className="text-xs text-bark-400">
                      {CATEGORY_LABELS[camp.category as CampCategory] ?? camp.category ?? '—'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge value={camp.registrationStatus as RegistrationStatus} />
                  </td>
                  <td className="px-4 py-2.5 hidden md:table-cell">
                    <DataConfidenceBadge value={camp.dataConfidence as DataConfidence} />
                  </td>
                  <td className="px-4 py-2.5 text-xs text-bark-400 hidden lg:table-cell">
                    {camp.lastVerifiedAt
                      ? shortDate(camp.lastVerifiedAt)
                      : <span className="text-red-400">Never</span>}
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    {(camp.pendingCount ?? 0) > 0 ? (
                      <Link
                        href={`/admin/changes?campId=${camp.id}`}
                        className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-xs font-bold hover:bg-amber-200 transition-colors min-w-[1.75rem]"
                      >
                        {camp.pendingCount}
                      </Link>
                    ) : (
                      <span className="text-bark-200 text-xs">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        </div>
      </RecordSection>

      <RecordSection id="crawling" title="Crawling">
        <ProviderCrawling
          provider={provider}
          siteHints={siteHints}
          campCount={crawlableCamps}
          idle={
            provider.archivedAt
              ? 'Archived providers are not crawled.'
              : provider.requiresRender
                ? 'This provider always opens in a browser, so only scheduled crawls read it.'
                : shouldOfferFirstCrawl
                  ? 'No camps to crawl yet. Run the first crawl under Open work.'
                  : 'No camps to crawl yet. Add a website under Details, then add a camp.'
          }
        />
      </RecordSection>

      <RecordSection id="history" title="History">
        <RecordLinks
          links={[
            { label: 'Decision history', href: `/admin/drafts?tab=history&entity=${provider.id}` },
            { label: 'Check duplicates', href: `/admin/drafts?tab=duplicates&q=${encodeURIComponent(provider.name)}` },
          ]}
        />
        <EntityOpsPanel entityType="PROVIDER" entityId={provider.id} />
      </RecordSection>
    </div>
  );
}
