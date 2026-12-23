import Link from 'next/link';
import { CircleHelp, Plus } from 'lucide-react';
import { readiness, selectedScope } from '@kontourai/directory';
import { QueueFilters } from '@/components/admin/queue-filters';
import { RecordsHeading } from '@/components/admin/workspace';
import type { AdminAccess } from '@/lib/admin/access';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { getDirectory, missingPickupSessions } from '@/lib/admin/directory-repository';
import { pendingSessionSourceChecks, type SessionSourceCheck } from '@/lib/admin/session-source-checks';
import { areaName, staffAreas } from '@/lib/communities';
import { summerYear } from '@/lib/types';
import { DecisionForm } from '@/components/admin/decision-form';
import { editor, impact, Listing, problems, ResultPages, sharedSites, Source, venueIssues } from '@/components/admin/listing';
import { addressGroup, addressGroups, addressRank, type AddressGroup, type AddressIssue } from '@/lib/venue-address';
import { ViewPicker } from './view-picker';
import { campViewHref, campViews, type CampView } from './views';

export type SeasonParams = { community?: string; q?: string; page?: string; year?: string; issue?: string };

const PER_PAGE = 30;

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

/**
 * One view of the Camps list: public camps in a season that share a gap.
 * Staff reach it from the View picker, alongside the full record table.
 */
// Steps for the views that need a judgement call. Shown on request, so the
// list itself stays in view.
const howTo: Partial<Record<CampView, string[]>> = {
  verification: [
    'Start with camps that have dates this season, then the most saved.',
    'Check the provider page, then open Check requirements to see what still needs review.',
  ],
  hours: [
    'Sleepaway camps are excluded. Sessions with several tracks or overnight guidance may still need review.',
    'Check regular hours with the provider and keep optional care separate.',
    'If hours vary by day or track, leave them blank until the schedule can be shown accurately.',
  ],
  care: [
    'Only day programs with sessions missing a usable late pickup time are shown.',
    'Check the source for each track. Leave the time blank if care is unavailable or uncertain.',
  ],
  venues: [
    'Check the program address and drop-off city against the provider page.',
    'Check the venue against the provider’s page. Leave the street blank if only an office or city is listed.',
    'When the venue is still to be announced, leave the address blank until the provider names it.',
    'An overnight camp can serve families from another area. Keep the venue city accurate even when the directory area differs.',
  ],
  sources: [
    'These checks cover saved sessions. Review pending changes separately.',
    'Check the program, dates, hours and availability with the provider, then choose Check requirements to record your decision.',
  ],
};

export async function SeasonView({
  access,
  view,
  params,
}: {
  access: AdminAccess;
  view: CampView;
  params: SeasonParams;
}) {
  const options = access.isAdmin
    ? staffAreas((await getCommunitySummaries(access)).map((row) => row.communitySlug))
    : access.communities;
  const community = typeof params.community === 'string' ? params.community : '';
  if (community && !options.includes(community))
    return <Link href={campViewHref(view)}>Choose an assigned community</Link>;
  const scope = selectedScope(access.isAdmin ? undefined : access.communities, community);
  const year = /^20\d\d$/.test(params.year ?? '') ? Number(params.year) : summerYear(new Date());
  const page = Math.min(100000, Math.max(1, parseInt(params.page || '1') || 1));
  const q = String(params.q ?? '').trim().slice(0, 160);
  // One kind of venue check, within Check venue city.
  const issue = view === 'venues' ? addressGroup(params.issue) : undefined;
  const href = (next: CampView, changes: Record<string, string | number | undefined> = {}) =>
    campViewHref(next, { year, community, ...changes });

  const [{ records }, sourceChecks, care] = await Promise.all([
    getDirectory(scope, year),
    view === 'sources' ? pendingSessionSourceChecks(scope, year) : new Map<string, SessionSourceCheck[]>(),
    missingPickupSessions(scope, year),
  ]);
  const matches = (...parts: (string | null)[]) => parts.join(' ').toLowerCase().includes(q.toLowerCase());
  const camps = records.filter((r) => r.kind === 'camp');
  const live = records.filter((r) => r.visible);
  const checks = new Map<string, AddressIssue[]>(live.map((r) => [r.id, venueIssues(r)]));
  const venueOrder = (a: (typeof live)[number], b: (typeof live)[number]) =>
    addressRank(checks.get(a.id)!) - addressRank(checks.get(b.id)!) ||
    Number(a.type === 'SLEEPAWAY') - Number(b.type === 'SLEEPAWAY') || impact(a, b);
  const venueGroup = (group: AddressGroup) => live.filter((r) => checks.get(r.id)!.some((c) => c.group === group));
  const groups = {
    public: live,
    sources: live.filter((r) => !r.verified && sourceChecks.has(r.id)).sort((a, b) =>
      Number(!!a.reviews) - Number(!!b.reviews) || impact(a, b)),
    verified: live.filter((r) => r.verified),
    verification: live.filter((r) => !r.verified).sort((a, b) =>
      Number(!!b.upcoming) - Number(!!a.upcoming) || impact(a, b)),
    dates: live.filter((r) => !r.upcoming),
    care: live.filter((r) => care.has(r.id)).sort(impact),
    hours: live.filter((r) => r.missingHours > 0).sort((a, b) =>
      b.missingHours - a.missingHours || impact(a, b)),
    ages: live.filter((r) => !r.ages),
    stale: live.filter((r) => !r.recent),
    retries: live.filter((r) => problems(r) >= 2).sort((a, b) => problems(b) - problems(a) || b.count - a.count),
    prices: live.filter((r) => !r.prices || r.missingRates > 0).sort((a, b) => b.missingRates - a.missingRates || impact(a, b)),
    status: live.filter((r) => r.registration === 'UNKNOWN'),
    // A listing with no address at all is common, so it has its own filter
    // rather than burying the checks that can be fixed from the record.
    venues: live.filter((r) => checks.get(r.id)!.some((c) => c.group !== 'missing')).sort(venueOrder),
    unlinked: live.filter((r) => !r.provider),
    openings: live
      .filter((r) => r.opens?.startsWith(String(year)) || r.opens?.startsWith(String(year - 1) + '-12'))
      .sort((a, b) => a.opens!.localeCompare(b.opens!)),
  } satisfies Record<CampView, typeof live>;
  const missingHours = groups.hours.reduce((sum, row) => sum + row.missingHours, 0);
  const related = sharedSites(records);
  // Source checks are loaded only for their own view, so they have no count elsewhere.
  const counts = Object.fromEntries(
    (Object.keys(campViews) as CampView[])
      .filter((key) => key !== 'sources' || view === 'sources')
      .map((key) => [key, groups[key].length]),
  );

  const items = (issue ? venueGroup(issue).sort(venueOrder) : groups[view])
    .filter((r) => matches(r.name, r.provider, r.city, r.neighborhood, r.url, r.address))
    .map((r) => (
      <article key={r.id} className="flex flex-wrap items-center justify-between gap-3">
        <Listing row={r} year={year} venue={view === 'venues'} />
        {/* One block of actions per row, in the same place on every row. An open form takes the full width. */}
        <div className="flex flex-wrap items-center gap-2 sm:justify-end has-[form]:basis-full">
        {related(r).length > 1 && (
          <Link className="btn-secondary text-xs" prefetch={false}
            href={'/admin/drafts?' + new URLSearchParams({ tab: 'duplicates', year: String(year), ...(community ? { community } : {}), entity: r.id })}>
            Compare camps on this site
          </Link>
        )}
        <DecisionForm id={r.id} kind="camp" version={r.version} action="hold" />
        {view === 'care' && care.has(r.id) && <a className="btn-secondary text-xs" href={editor('camp', r.id) + '#schedule-' + encodeURIComponent(care.get(r.id)![0])}>
          Check pickup times ({care.get(r.id)!.length})
        </a>}
        {view === 'hours' && r.firstMissingHours ? (
          <a className="btn-secondary text-xs"
            href={editor('camp', r.id) + '#schedule-' + encodeURIComponent(r.firstMissingHours)}>
            Review missing hours
          </a>
        ) : (
          <Link className="btn-secondary text-xs" href={editor('camp', r.id)}>
            Edit camp
          </Link>
        )}
        </div>
        {sourceChecks.has(r.id) && <SourceChecks checks={sourceChecks.get(r.id)!} />}
      </article>
    ));
  const total = items.length;
  const pages = Math.ceil(total / PER_PAGE);
  const listed = items.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  return (
    <div>
      <RecordsHeading kind="Camp" count={camps.length} archived={false} />
      <div className="space-y-3">
        <div className="glass-panel p-3 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <ViewPicker current={view} counts={counts} href={(next) => href(next, { q })} />
            </div>
            <details className="group">
              <summary className="btn-secondary min-h-11 cursor-pointer list-none px-3 text-sm [&::-webkit-details-marker]:hidden">
                <Plus size={16} aria-hidden />Add
              </summary>
              <div className="flex flex-col text-sm font-semibold text-pine-700">
                <Link className="py-3 hover:underline" href={community ? '/admin/camps/new?community=' + encodeURIComponent(community) : '/admin/camps/new'}>Add camp</Link>
                <Link className="py-3 hover:underline" href={community ? '/admin/providers/new?community=' + encodeURIComponent(community) : '/admin/providers/new'}>Add provider</Link>
              </div>
            </details>
          </div>
          <QueueFilters key={view} action="/admin/camps" communities={options} community={community} admin={access.isAdmin}
            query={q} year={year} label={'Search ' + campViews[view].toLowerCase()} placeholder="Camp, provider, city or URL"
            clearHref={q || community ? campViewHref(view, { year, issue }) : undefined}>
            <input type="hidden" name="view" value={view} />
            {issue && <input type="hidden" name="issue" value={issue} />}
          </QueueFilters>
        </div>
        <section className="space-y-3">
          <h2 className="font-display text-xl font-bold">
            {live.length - groups.dates.length} of {live.length} public camps have {year} dates
          </h2>
          {view === 'hours' && <p className="text-sm font-semibold">
            {missingHours} {missingHours === 1 ? 'session has' : 'sessions have'} no start or end time.
          </p>}
          {view === 'sources' && <p className="text-sm font-semibold">
            {groups.sources.length} listings · {groups.sources.reduce((count, r) => count + sourceChecks.get(r.id)!.length, 0)} session dates checked automatically in the {year} season
          </p>}
          {view === 'venues' && (
            <nav aria-label="Venue checks" className="flex flex-wrap gap-2 text-xs font-semibold">
              {([undefined, ...Object.keys(addressGroups)] as (AddressGroup | undefined)[]).map((group) => {
                const count = group ? venueGroup(group).length : groups.venues.length;
                return (group && !count) ? null : (
                  <Link key={group ?? 'all'} prefetch={false} aria-current={issue === group ? 'page' : undefined}
                    className={'rounded-lg px-2 py-1 ' + (issue === group ? 'bg-pine-100 text-pine-700 underline' : 'bg-cream-50 text-bark-600 hover:underline')}
                    href={href('venues', { q, issue: group })}>
                    {group ? addressGroups[group] : 'To check'} ({count})
                  </Link>
                );
              })}
            </nav>
          )}
          {/* One short line per view. The how-to stays one click away. */}
          {howTo[view] && (
            <details className="text-sm">
              <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold text-pine-700">
                <CircleHelp size={16} aria-hidden /> How to check
              </summary>
              <ul className="list-disc space-y-1 pl-5">
                {howTo[view]!.map((step) => <li key={step}>{step}</li>)}
              </ul>
            </details>
          )}
          {!community && options.length > 1 && (
            <details className="text-sm">
              <summary className="min-h-11 py-3 cursor-pointer font-semibold">Compare community coverage</summary>
              <p className="my-3 text-sm">Counts cover public camps across the full area. Planning details require dates, day camp hours, an age or grade, a price for each session and a known registration status. Review verification and crawl recency separately.</p>
              <div className="grid md:grid-cols-2 gap-3">
                {options.map((area) => {
                  const summary = readiness(live.filter((row) => row.community === area), {
                    dated: (r) => r.upcoming > 0, times: (r) => !r.missingHours, eligible: (r) => r.ages,
                    rates: (r) => r.prices > 0 && !r.missingRates, status: (r) => r.registration !== 'UNKNOWN',
                  });
                  const count = summary.total;
                  const gaps = (['dates', 'hours', 'prices', 'ages', 'status', 'verification', 'stale', 'retries'] as const).map((key) => ({
                    key, count: groups[key].filter((row) => row.community === area).length,
                  }));
                  return <section key={area} aria-label={areaName(area) + ' coverage'} className="border-t border-cream-300 pt-3 text-sm">
                    <h3 className="font-bold">{areaName(area)} · {count - gaps[0].count} of {count} dated</h3>
                    {count > 0 && <p>{summary.complete} of {count} ({summary.percent}%) have planning details</p>}
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {count ? gaps.map(({ key, count: gap }) => gap > 0 ? (
                        <Link key={key} prefetch={false} className="underline py-2"
                          href={href(key, { community: area })}>{campViews[key]} ({gap})</Link>
                      ) : null) : (
                        <Link prefetch={false} className="underline py-2"
                          href={'/admin/drafts?' + new URLSearchParams({ tab: 'leads', community: area })}>Review provider leads</Link>
                      )}
                    </div>
                  </section>;
                })}
              </div>
            </details>
          )}
        </section>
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
        <ResultPages page={page} pages={pages} href={(next) => href(view, { q, issue, page: next })} />
      </div>
    </div>
  );
}
