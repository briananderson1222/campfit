import { priorityLead } from '@/lib/admin/aftercare-drafts';
import { leadReview } from '@/lib/admin/provider-lead-review';
import { QueueStatus } from '@/components/admin/queue-status';
import { AdminHeading } from '@/components/admin/workspace';
import { SlidersHorizontal, ChevronDown, Plus, Layers } from 'lucide-react';
import Link from 'next/link';
import { readiness, selectedScope } from '@kontourai/directory';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { placesPath } from '@/lib/places';
import { venueCity } from '@/lib/venue';
import { directory, areaName, staffAreas } from '@/lib/communities';
import { QueueFilters } from '@/components/admin/queue-filters';
import { requireAdminAccess } from '@/lib/admin/access';
import { getDirectory, getDirectoryHistory, missingPickupSessions, type DirectoryRecord } from '@/lib/admin/directory-repository';
import { pendingSessionSourceChecks, type SessionSourceCheck } from '@/lib/admin/session-source-checks';
import { parseDomain } from '@/lib/admin/onboarding-validation';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { CAMP_TYPE_LABELS, type CampType, summerYear } from '@/lib/types';
import { redirect } from 'next/navigation';
import { DecisionForm } from './decision';

export const dynamic = 'force-dynamic';

const tabs = {
  season: 'Season readiness',
  drafts: 'Camp drafts',
  providers: 'Provider leads',
  duplicates: 'Duplicates',
  history: 'Decision history',
};
const filters = {
  all: 'Public camps',
  verification: 'Needs verification',
  verified: 'Verified',
  dates: 'Missing dates',
  hours: 'Missing hours',
  care: 'Check aftercare',
  ages: 'Missing ages or grades',
  stale: 'No crawl in 30 days',
  retries: 'Repeated crawl problems',
  prices: 'Missing prices',
  status: 'Unknown registration',
  venues: 'Check venue city',
  unlinked: 'No provider',
  openings: 'Opening dates',
};
const problems=(row:DirectoryRecord)=>row.crawlHistory?.filter(a=>a.partial||a.status==='error').length??0;
function impact(a:DirectoryRecord,b:DirectoryRecord) {
  return b.count-a.count || b.upcoming-a.upcoming || a.name.localeCompare(b.name);
}
function editor(kind: string, id: string) {
  return '/admin/' + (kind === 'camp' ? 'camps' : 'providers') + '/' + encodeURIComponent(id);
}
function Source({ url }: { url?: string | null }) {
  const href = safeExternalHref(url);
  return href ? (
    <a className="underline text-pine-700" href={href} target="_blank" rel="noopener noreferrer">
      Check source ↗
    </a>
  ) : null;
}
function LeadNotes({lead}:{lead:Parameters<typeof leadReview>[0]}) {
  const review = leadReview(lead);
  if (!review) return null;
  return <div className="space-y-2 rounded-xl border border-pine-500/30 p-4">
    <p className="text-sm">AI source review · December 16, 2026</p>
    <h3 className="font-semibold">{review.title}</h3>
    <p>{review.note}</p>
    <div className="flex flex-wrap gap-3">{review.links.map(link=><a key={link.url} href={safeExternalHref(link.url)} className="underline" target="_blank" rel="noopener noreferrer">{link.label} ↗</a>)}</div>
  </div>;
}
function DecisionDetails({ details }: { details: string }) {
  let values;
  try {
    values = JSON.parse(details);
  } catch {
    return <p className="whitespace-pre-wrap">{details}</p>;
  }
  if (!values || typeof values !== 'object' || !('before' in values && 'after' in values)) {
    return <p className="whitespace-pre-wrap">{details}</p>;
  }
  function readable(value: string | null) {
    if (value == null) return 'Empty';
    try {
      const item = JSON.parse(value);
      if (typeof item === 'string') return item;
      if (item?.reason) return [item.action, item.name, item.reason].filter(Boolean).join(' · ');
      return JSON.stringify(item, null, 2);
    } catch {
      return String(value);
    }
  }
  const before = readable(values.before);
  const after = readable(values.after);
  const change = (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <strong>Before</strong>
        <p className="whitespace-pre-wrap">{before}</p>
      </div>
      <div>
        <strong>After</strong>
        <p className="whitespace-pre-wrap">{after}</p>
      </div>
    </div>
  );
  return before.length + after.length > 300 ? (
    <details>
      <summary className="cursor-pointer underline">Show changed values</summary>
      {change}
    </details>
  ) : (
    change
  );
}
function SourceChecks({ checks }: { checks: SessionSourceCheck[] }) {
  return (
    <details className="w-full">
      <summary className="cursor-pointer font-semibold underline">
        Review {checks.length} {checks.length === 1 ? 'session source' : 'session sources'}
      </summary>
      <ul className="mt-2 divide-y divide-cream-300">
        {checks.map((check) => (
          <li key={check.id} className="space-y-1 py-3">
            <p className="font-semibold">{check.label} · {check.startDate} to {check.endDate}</p>
            <p>{check.summary}</p>
            <p>AI check on {check.observed} · <Source url={check.source} /></p>
          </li>
        ))}
      </ul>
    </details>
  );
}

function venueReview(row: DirectoryRecord) {
  if (row.kind !== 'camp') return;
  if (!row.city?.trim()) return 'City missing';
  if (!venueCity(row) || /multiple|,|\//i.test(row.neighborhood || '')) return 'Check for multiple locations';
  if (!directory.includes(row.community,row.city)) return 'Outside the usual area';
}

function Listing({ row, year }: { row: DirectoryRecord; year: number }) {
  const city = row.city?.trim() || (row.kind === 'camp' ? 'City needed' : row.community);
  return (
    <div className="min-w-0 space-y-1">
      <Link className="text-base font-bold underline" href={editor(row.kind, row.id)}>
        {row.name || 'Unnamed camp'}
      </Link>
      {row.kind === 'camp' && row.visible && venueCity(row) && <p className="text-sm">
        Managed in {areaName(row.community)} · <Link prefetch={false} className="underline"
          href={placesPath({cities:[venueCity(row)]})}>See public camps in {venueCity(row)}</Link>
      </p>}
      {venueReview(row) && <p className="font-semibold">
        {venueReview(row)} · {areaName(row.community)} list{row.neighborhood && ' · ' + row.neighborhood}
      </p>}
      <p>
        {[row.provider, row.address, city, CAMP_TYPE_LABELS[row.type as CampType]]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {row.kind === 'camp' ? (
        <>
          <div className="flex flex-wrap items-center gap-2 py-1 text-xs font-semibold">
            {!row.visible && <QueueStatus state="review">{row.draft ? 'Draft' : 'Hidden'}</QueueStatus>}
            <QueueStatus state={row.upcoming ? 'dates' : 'attention'}>
              {row.upcoming ? row.upcoming + (row.upcoming === 1 ? ' session in ' : ' sessions in ') + year : 'No dates in ' + year}
            </QueueStatus>
            <QueueStatus state={row.verified ? 'done' : 'attention'}>
              {row.verified ? 'Verified' : 'Needs verification'}
            </QueueStatus>
          </div>
          <p className="text-sm text-bark-500">
            {[
              row.missingHours ? row.missingHours + ' with incomplete hours' : '',
              row.ages ? '' : 'Check ages',
              row.missingRates ? row.missingRates + (row.missingRates === 1 ? ' session' : ' sessions') + ' without a fee' : row.prices ? '' : 'No price',
              row.registration ? 'Registration ' + row.registration.toLowerCase().replaceAll('_', ' ') : '',
              row.opens ? 'Opens ' + row.opens : '',
              row.count ? row.count + (row.count === 1 ? ' save' : ' saves') : '',
            ].filter(Boolean).join(' · ')}
          </p>
        </>
      ) : <p>{row.count} related camps</p>}
      <div className="flex flex-wrap gap-3">
        <Source url={row.url} />
        {!!row.crawlHistory?.length && <details className="w-full text-sm">
          <summary className="cursor-pointer underline">{problems(row)} problems in {row.crawlHistory.length} recent attempts</summary>
          <p>Up to five attempts over 45 days. Changes are proposed fields. Check the review before publishing.</p>
          {row.crawlHistory.map((a,i)=><p key={i}>{i===0?'Latest':i===1?'Previous':'Earlier'} · {a.day} · {a.partial?'Incomplete':a.status==='error'?'Failed':a.status==='no_changes'?'No proposed changes':'Processed'} {a.changed?.join(', ')}</p>)}
        </details>}
        {row.kind === 'camp' && !row.verified && (
          <Link className="underline" prefetch={false} href={editor('camp', row.id) + '#verification'}>
            Check requirements
          </Link>
        )}
        {row.reviews > 0 && (
          <Link
            className="underline"
            href={
              row.kind === 'camp'
                ? '/admin/review?campId=' + row.id
                : '/admin/provider-review?providerId=' + row.id
            }
          >
            Review changes ({row.reviews})
          </Link>
        )}
      </div>
    </div>
  );
}
type Params = { community?: string; tab?: string; q?: string; filter?: string; page?: string; year?: string; entity?: string };
export default async function DirectoryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const params = await searchParams;
  const options = auth.access.isAdmin
    ? staffAreas((await getCommunitySummaries(auth.access)).map(row => row.communitySlug))
    : auth.access.communities;
  const community = typeof params.community === 'string' ? params.community : '';
  if (community && !options.includes(community)) return <Link href="/admin/directory">Choose an assigned community</Link>;
  const scope = selectedScope(auth.access.isAdmin ? undefined : auth.access.communities, community);
  const tab = params.tab && Object.hasOwn(tabs, params.tab) ? (params.tab as keyof typeof tabs) : 'season';
  const year = /^20\d\d$/.test(params.year ?? '') ? Number(params.year) : summerYear(new Date());
  const page = Math.min(100000, Math.max(1, parseInt(params.page || '1') || 1));
  const q = String(params.q ?? '')
    .trim()
    .slice(0, 160);
  const entity = tab === 'history' || tab === 'duplicates' ? String(params.entity ?? '') : '';
  const filter =
    tab === 'season' && params.filter && (params.filter === 'sources' || Object.hasOwn(filters, params.filter))
      ? (params.filter as keyof typeof filters | 'sources')
      : 'all';
  function href(next: string, changes: Record<string, string> = {}) {
    return '/admin/directory?' + new URLSearchParams({ tab: next, year: String(year), ...(community ? { community } : {}), ...changes });
  }
  const flagParams = new URLSearchParams();
  if (community) flagParams.set('community', community);
  if (params.tab === 'flags') {
    if (q) flagParams.set('q', q);
    redirect('/admin/trust?' + flagParams);
  }
  const { records, candidates } =
    tab === 'history' ? { records: [], candidates: [] } : await getDirectory(scope, year);
  const history = tab === 'history' ? await getDirectoryHistory(scope, q, entity, page) : [];
  const matches = (...parts: (string | null)[]) => parts.join(' ').toLowerCase().includes(q.toLowerCase());
  const byId = new Map(records.map((row) => [row.kind + row.id, row]));
  const live = records.filter((r) => r.visible);
  const sourceChecks = tab === 'season' && filter === 'sources'
    ? await pendingSessionSourceChecks(scope, year)
    : new Map<string, SessionSourceCheck[]>();
  const care = tab==='season' ? await missingPickupSessions(scope,year) : new Map<string,string[]>();
  const groups = {
    sources: live.filter(r => !r.verified && sourceChecks.has(r.id)).sort((a, b) =>
      Number(!!a.reviews) - Number(!!b.reviews) || impact(a,b)),
    all: live,
    verified: live.filter(r => r.verified),
    verification: live.filter(r => !r.verified).sort((a, b) =>
      Number(!!b.upcoming) - Number(!!a.upcoming) || impact(a,b)),
    dates: live.filter((r) => !r.upcoming),
    care: live.filter(r=>care.has(r.id)).sort(impact),
    hours: live.filter(r => r.missingHours > 0).sort((a,b) =>
      b.missingHours - a.missingHours || impact(a,b)),
    ages: live.filter(r=>!r.ages),
    stale: live.filter(r=>!r.recent),
    retries: live.filter(r=>problems(r)>=2).sort((a,b)=>problems(b)-problems(a)||b.count-a.count),
    prices: live.filter((r) => !r.prices || r.missingRates>0).sort((a,b)=>b.missingRates-a.missingRates || impact(a,b)),
    status: live.filter((r) => r.registration === 'UNKNOWN'),
    venues: live.filter(venueReview).sort((a,b) => Number(a.type === 'SLEEPAWAY') - Number(b.type === 'SLEEPAWAY') || impact(a,b)),
    unlinked: live.filter((r) => !r.provider),
    openings: live
      .filter((r) => r.opens?.startsWith(String(year)) || r.opens?.startsWith(String(year - 1) + '-12'))
      .sort((a, b) => a.opens!.localeCompare(b.opens!)),
  };
  const missingHours = groups.hours.reduce((sum, row) => sum + row.missingHours, 0);
  const drafts = records.filter((r) => r.draft);
  const suggested = records.flatMap((r) =>
    r.matches.filter((id) => id > r.id).map((id) => [r, byId.get(r.kind + id)!]),
  );
  // Deliberate comparison is separate from suggested duplicates. A provider
  // often has several unrelated camps, including programs with similar names.
  const siteKey = (r: DirectoryRecord) => {
    const host = r.kind === 'camp' && parseDomain(r.url);
    return host ? JSON.stringify([r.community, host]) : null;
  };
  const sites = new Map<string, DirectoryRecord[]>();
  for (const row of records) {
    const key = siteKey(row);
    if (!key) continue;
    const camps = sites.get(key) ?? [];
    camps.push(row);
    sites.set(key, camps);
  }
  const related = (row: DirectoryRecord) => sites.get(siteKey(row) ?? '') ?? [];
  const anchor = tab === 'duplicates' && entity ? byId.get('camp' + entity) : undefined;
  const pairs = tab === 'duplicates' && entity
    ? anchor ? related(anchor).filter(other => other.id !== anchor.id).map(other => [anchor, other]) : []
    : suggested;
  const counts: Record<string, number> = {
    drafts: drafts.length,
    providers: candidates.length,
    duplicates: suggested.length,
  };
  const start = (page - 1) * 30;
  const items =
    tab === 'history'
      ? history.map((h) => (
          <article key={h.kind + h.id} className="space-y-2">
            <p className="text-xs">
              {h.happened
                ? new Date(h.happened).toLocaleString('en-US', { timeZone: 'America/Denver' }) + ' MT'
                : 'Date unavailable'}{' '}
              · {h.actor || 'System'}
            </p>
            <p className="font-semibold">
              {h.entity ? (
                <Link className="underline" href={editor(h.kind, h.entity)}>
                  {h.name}
                </Link>
              ) : (
                h.name
              )}{' '}
              · {h.action}
            </p>
            {h.details && <DecisionDetails details={h.details} />}
            <div className="flex flex-wrap gap-3">
              {h.proposal && (
                <Link
                  className="underline"
                  href={'/admin/' + (h.kind === 'camp' ? 'review' : 'provider-review') + '/' + h.proposal}
                >
                  View decision
                </Link>
              )}
              <Source url={h.source} />
            </div>
          </article>
        ))
        : tab === 'providers'
          ? candidates
              .filter((c) => matches(c.name, c.city, c.websiteUrl, c.sourceLabel))
              .sort((a,b)=>Number(priorityLead(b))-Number(priorityLead(a)))
              .map((c) => (
                <article key={c.id} className="space-y-2">
                  <p className="font-bold">
                    {c.name} · {c.city || c.communitySlug}
                  </p>
                  <p>
                    {c.sourceLabel} · <Source url={c.websiteUrl} />
                  </p>
                  {c.provenanceExcerpt && <p>{c.provenanceExcerpt}</p>}
                  {priorityLead(c) && <p className="font-semibold">Aftercare until 5 PM · Two location drafts prepared for staff review after onboarding.</p>}
                  <LeadNotes lead={c} />
                  {c.possibleDuplicateOfName && (
                    <p className="text-amber-800">Possible duplicate of {c.possibleDuplicateOfName}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {c.aggregatorSourceId ? (
                      <Link href={'/admin/aggregators/' + c.aggregatorSourceId} className="btn-secondary">
                        Review source
                      </Link>
                    ) : c.sourceKey.startsWith('aggregator:') ? (
                      <Link href="/admin/aggregators" className="btn-secondary">Check discovery source</Link>
                    ) : c.websiteUrl && safeExternalHref(c.websiteUrl) ? (
                      <DecisionForm id={c.id} action="onboard" kind="candidate" />
                    ) : (
                      <p>Website missing. Check the source before adding this provider.</p>
                    )}
                    <DecisionForm id={c.id} action="reject" kind="candidate" />
                  </div>
                </article>
              ))
          : tab === 'duplicates'
            ? pairs
                .filter((pair) => pair.some((r) => r !== anchor && matches(r.name, r.url, r.city, r.provider)))
                .map((pair) => (
                  <article key={pair.map((r) => r.id).join('/')} className="grid gap-4 md:grid-cols-2">
                    {pair[0].split.includes(pair[1].id) && (
                      <p className="md:col-span-2 font-semibold">
                        Same page, address, ages and fees. These may be one camp listed twice.
                      </p>
                    )}
                    {pair.map((r, i) => {
                      const other = pair[1 - i];
                      return (
                        <div key={r.id} className="space-y-3">
                          <Listing row={r} year={year} />
                          {r.reviews > 0 ? (
                            <p>Resolve pending changes before merging this record.</p>
                          ) : r.hasCurrentSessions && !other.hasCurrentSessions ? (
                            <p>Keep this listing while it has current or upcoming sessions.</p>
                          ) : other.reviews > 0 ? (
                            <p>Resolve pending changes on the other record first.</p>
                          ) : other.visible || r.kind === 'provider' ? (
                            <DecisionForm
                              kind={r.kind}
                              id={r.id}
                              version={r.version}
                              target={other.id}
                              targetVersion={other.version}
                              action="merge"
                              effect={`Keep ${other.name}. Move ${r.count} ${r.kind === 'camp' ? 'saves' : 'camps'}${
                                r.hasCurrentSessions ? ' and all current sessions' : ''
                              } from ${r.name}. ${r.name} is archived and its link redirects.`}
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </article>
                ))
            : (tab === 'drafts' ? drafts : groups[filter])
                .filter((r) => matches(r.name, r.provider, r.city, r.neighborhood, r.url, r.address))
                .map((r) => (
                  <article key={r.id} className="flex flex-wrap items-center justify-between gap-3">
                    <Listing row={r} year={year} />
                    {related(r).length > 1 && (
                      <Link className="btn-secondary text-xs" prefetch={false}
                        href={href('duplicates', { entity: r.id })}>
                        Compare camps on this site
                      </Link>
                    )}
                    {!r.draft && <DecisionForm id={r.id} kind="camp" version={r.version} action="hold" />}
                    {filter==='care' && care.has(r.id) && <a className="btn-secondary text-xs" href={editor('camp',r.id)+'#schedule-'+encodeURIComponent(care.get(r.id)![0])}>
                      Check pickup times ({care.get(r.id)!.length})
                    </a>}
                    {filter === 'hours' && r.firstMissingHours ? (
                      <a className="btn-secondary text-xs"
                        href={editor('camp', r.id) + '#schedule-' + encodeURIComponent(r.firstMissingHours)}>
                        Review missing hours
                      </a>
                    ) : (
                      <Link className="btn-secondary text-xs" href={editor('camp', r.id)}>
                        {r.draft ? 'Review draft' : 'Edit camp'}
                      </Link>
                    )}
                    {sourceChecks.has(r.id) && <SourceChecks checks={sourceChecks.get(r.id)!} />}
                  </article>
                ));
  const total = tab === 'history' ? history[0]?.total || 0 : items.length;
  const pages = Math.ceil(total / 30);
  const listed = tab === 'history' ? items : items.slice(start, start + 30);
  const context = { q, entity, filter };
  return (
    <div className="space-y-3">
      <AdminHeading title="Directory review" description="Find missing details and check what families can see." />
      <div className="glass-panel p-3 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-x-2">
          <details name="directory-menu" key={tab} className="group min-w-0 flex-1">
            <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 list-none font-display font-bold [&::-webkit-details-marker]:hidden">
              <Layers size={16} aria-hidden className="shrink-0 text-pine-700"/>
              {tabs[tab]} <ChevronDown size={16} className="shrink-0 group-open:rotate-180" aria-hidden/>
              <span className="sr-only">Change section</span>
            </summary>
            <nav aria-label="Directory sections" className="grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
              {Object.entries(tabs).map(([key, label]) => (
                <Link key={key} prefetch={false} href={href(key)} aria-current={tab === key ? 'page' : undefined}
                  className={tab === key ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>
                  {label}{counts[key] ? ' (' + counts[key] + ')' : ''}
                </Link>
              ))}
              <Link className="btn-secondary text-sm" href={community ? '/admin/trust?' + flagParams : '/admin/trust'}>Staff flags</Link>
              <Link className="btn-secondary text-sm" href={community ? "/admin/review?tab=reports&community=" + encodeURIComponent(community) : "/admin/review?tab=reports"}>Parent reports</Link>
            </nav>
          </details>
          <details name="directory-menu" className="group">
            <summary className="btn-secondary min-h-11 cursor-pointer list-none px-3 text-sm [&::-webkit-details-marker]:hidden">
              <Plus size={16} aria-hidden />Add
            </summary>
            <div className="flex flex-col text-sm font-semibold text-pine-700">
              <Link className="py-3 hover:underline" href={community ? "/admin/camps/new?community=" + encodeURIComponent(community) : "/admin/camps/new"}>Add camp</Link>
              <Link className="py-3 hover:underline" href={community ? "/admin/providers/new?community=" + encodeURIComponent(community) : "/admin/providers/new"}>Add provider</Link>
            </div>
          </details>
        </div>
        <QueueFilters key={tab} action="/admin/directory" communities={options} community={community} admin={auth.access.isAdmin}
          query={q} year={tab === 'season' ? year : undefined}
          label={tab === 'history' ? 'Search names, decisions, reviewers or notes' : 'Search ' + tabs[tab].toLowerCase()}
          placeholder={tab === 'history' ? 'Name, decision or note' : 'Search ' + tabs[tab].toLowerCase()}
          clearHref={q || community || (entity && tab === 'history') ? href(tab, { community: '', ...(tab === 'season' ? { filter } : anchor && q ? { entity } : {}) }) : undefined}>
          <input type="hidden" name="tab" value={tab} />
          <input type="hidden" name="filter" value={filter} />
          {entity && <input type="hidden" name="entity" value={entity} />}
          {tab !== 'season' && <input type="hidden" name="year" value={year} />}
        </QueueFilters>
      </div>
      {tab === 'season' && (
        <section className="space-y-3">
          <h2 className="font-display text-xl font-bold">
            {live.length - groups.dates.length} of {live.length} public camps have {year} dates
          </h2>
          {filter === 'venues' && <p className="text-sm">
            Check the program address and drop-off city against the provider page. An overnight camp can serve
            families from another area. Keep the venue city accurate even when the directory area differs.
          </p>}
          {filter==='care' && <p className="text-sm">Only day programs with sessions missing a usable late pickup time are shown. Check the source for each track. Leave the time blank if care is unavailable or uncertain.</p>}
          {filter === 'hours' && <p className="text-sm">
            {missingHours} {missingHours === 1 ? 'session has' : 'sessions have'} no start or end time.
            Camps marked Sleepaway are excluded. Sessions with several tracks or overnight guidance may still need review. Check regular hours with the provider.
            Keep optional care separate. If hours vary by day or track, leave the fields blank until
            you can represent the schedule accurately.
          </p>}
          {!community && options.length > 1 && (
            <details className="text-sm">
              <summary className="min-h-11 py-3 cursor-pointer font-semibold">Compare community coverage</summary>
              <p className="my-3 text-sm">Counts cover public camps across the full area. Planning details require dates, day camp hours, an age or grade, a price for each session and a known registration status. Review verification and crawl recency separately.</p>
              <div className="grid md:grid-cols-2 gap-3">
                {options.map(area => {
                  const summary = readiness(live.filter(row=>row.community===area), {
                    dated:r=>r.upcoming>0, times:r=>!r.missingHours, eligible:r=>r.ages,
                    rates:r=>r.prices>0 && !r.missingRates, status:r=>r.registration!=='UNKNOWN',
                  });
                  const total=summary.total;
                  const gaps = (['dates','hours','prices','ages','status','verification','stale','retries'] as const).map(key => ({
                    key, count: groups[key].filter(row => row.community === area).length,
                  }));
                  return <section key={area} aria-label={areaName(area) + ' coverage'} className="border-t border-cream-300 pt-3 text-sm">
                    <h3 className="font-bold">{areaName(area)} · {total - gaps[0].count} of {total} dated</h3>
                    {total>0 && <p>{summary.complete} of {total} ({summary.percent}%) have planning details</p>}
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {total ? gaps.map(({key,count}) => count > 0 ? (
                        <Link key={key} prefetch={false} className="underline py-2"
                          href={href('season', {community: area, filter: key})}>{filters[key]} ({count})</Link>
                      ) : null) : (
                        <Link prefetch={false} className="underline py-2" href={href('providers', {community: area})}>Review provider leads</Link>
                      )}
                    </div>
                  </section>;
                })}
              </div>
            </details>
          )}
          {filter === 'verification' && (
            <p className="text-sm">Start with camps that have {year} dates, then the most saved camps. Check each provider page and open the requirements to see which fields and sessions need review.</p>
          )}
          <Link className="inline-flex items-center min-h-11 font-semibold text-sm underline" aria-current={filter === 'sources' ? 'true' : undefined}
            href={href(tab, { filter: 'sources', q })} prefetch={false}>
            Review AI source checks
          </Link>
          {filter === 'sources' && (
            <div className="space-y-1 text-sm">
              <p className="font-semibold">
                {groups.sources.length} listings · {groups.sources.reduce((count, r) => count + sourceChecks.get(r.id)!.length, 0)} session dates checked by AI in the {year} season
              </p>
              <p>These checks cover saved sessions. Review pending changes separately. Check the program, dates, hours and availability with the provider, then choose Check requirements to record your decision.</p>
            </div>
          )}
          <details className="group" key={filter}>
            <summary className="btn-secondary inline-flex min-h-11 max-w-full cursor-pointer list-none px-3 [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal size={16} aria-hidden /> Filter camps
              <span className="text-pine-700">{filter === 'sources' ? 'AI source checks' : filters[filter]} ({groups[filter].length})</span>
              <ChevronDown size={16} aria-hidden className="shrink-0 group-open:rotate-180"/>
            </summary>
            <nav aria-label="Season filters" className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {Object.entries(filters).map(([key, label]) => (
                <Link key={key} prefetch={false} href={href(tab, { filter: key, q })}
                  aria-current={filter === key ? 'page' : undefined}
                  className={'flex items-center justify-between min-h-11 px-3 gap-3 rounded-xl text-sm hover:underline ' +
                    (filter === key ? 'bg-pine-100 text-pine-700 font-bold underline' : 'bg-cream-50 text-bark-600')}>
                  {label}
                  <span className="font-bold tabular-nums">{groups[key as keyof typeof filters].length}</span>
                </Link>
              ))}
            </nav>
          </details>
        </section>
      )}
      {tab === 'drafts' && (
        <p>
          Drafts are hidden from families. Open a camp to check the provider, location, type and dates before
          publishing.
        </p>
      )}
      {tab === 'duplicates' && (
        <div className="space-y-2">
          {entity ? (
            <h2 className="font-semibold">
              {anchor ? `Compare ${anchor.name} with other camps on this website` : 'Camp unavailable for comparison'}
            </h2>
          ) : (
            <p>These records share a website and have matching names or provider domains, or the same page, address, ages and fees. For different camp names, choose “Compare camps on this site” from Season readiness or Camp drafts.</p>
          )}
          <p>Check the program, location and dates. Separate programs often share a website. Merging archives one record, moves its current sessions and saves, and keeps the other record’s details. Restore the archived record to undo.</p>
          {entity && <Link className="underline" href={href('duplicates')}>Back to suggested duplicates</Link>}
        </div>
      )}
      {tab === 'providers' && (
        <Link className="inline-block underline" href="/admin/aggregators">
          Manage discovery sources
        </Link>
      )}
      <p role="status" className="text-sm">
        {total} results{pages > 1 && ' · Page ' + page + ' of ' + pages}
      </p>
      <div className="glass-panel divide-y divide-current/15 text-sm [overflow-wrap:anywhere] [&>article]:p-5">
        {listed.length ? (
          listed
        ) : (
          <p className="p-6">{q || page > 1 ? 'No matches on this page.' : 'Nothing to review here.'}</p>
        )}
      </div>
      <nav aria-label="Results pages" className="flex flex-wrap gap-3">
        {page > 1 && (
          <Link className="btn-secondary" href={href(tab, { ...context, page: String(page - 1) })}>
            Previous
          </Link>
        )}
        {page < pages && (
          <Link className="btn-secondary" href={href(tab, { ...context, page: String(page + 1) })}>
            Next
          </Link>
        )}
      </nav>
    </div>
  );
}
