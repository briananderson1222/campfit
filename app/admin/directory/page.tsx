import { priorityLead } from '@/lib/admin/aftercare-drafts';
import { leadReview } from '@/lib/admin/provider-lead-review';
import { AdminHeading } from '@/components/admin/workspace';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { selectedScope } from '@kontourai/directory';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { staffAreas } from '@/lib/communities';
import { QueueFilters } from '@/components/admin/queue-filters';
import { requireAdminAccess } from '@/lib/admin/access';
import { getDirectory, getDirectoryHistory } from '@/lib/admin/directory-repository';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { summerYear } from '@/lib/types';
import { redirect } from 'next/navigation';
import { campViewHref, viewForFilter } from '../camps/views';
import { DecisionForm } from './decision';
import { editor, Listing, ResultPages, sharedSites, Source } from './listing';

export const dynamic = 'force-dynamic';

// New records waiting for a decision, and the record of past decisions.
// What is missing from public camps lives in the Camps views.
const tabs = {
  drafts: 'Camp drafts',
  providers: 'Provider leads',
  duplicates: 'Duplicates',
  history: 'Decision history',
};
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
type Params = { community?: string; tab?: string; q?: string; filter?: string; page?: string; year?: string; entity?: string };
export default async function DirectoryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  const params = await searchParams;
  const community = typeof params.community === 'string' ? params.community : '';
  const q = String(params.q ?? '')
    .trim()
    .slice(0, 160);
  if (params.tab === 'flags') {
    const flagParams = new URLSearchParams();
    if (community) flagParams.set('community', community);
    if (q) flagParams.set('q', q);
    redirect('/admin/trust?' + flagParams);
  }
  // Season readiness moved to the Camps views. Earlier links keep working.
  if (!params.tab || !Object.hasOwn(tabs, params.tab))
    redirect(campViewHref(viewForFilter(params.filter), {
      community,
      year: /^20\d\d$/.test(params.year ?? '') ? params.year : undefined,
      q,
      page: Number(params.page) > 1 ? params.page : undefined,
    }));
  const tab = params.tab as keyof typeof tabs;
  const options = auth.access.isAdmin
    ? staffAreas((await getCommunitySummaries(auth.access)).map(row => row.communitySlug))
    : auth.access.communities;
  if (community && !options.includes(community)) return <Link href={'/admin/directory?tab=' + tab}>Choose an assigned community</Link>;
  const scope = selectedScope(auth.access.isAdmin ? undefined : auth.access.communities, community);
  const year = /^20\d\d$/.test(params.year ?? '') ? Number(params.year) : summerYear(new Date());
  const page = Math.min(100000, Math.max(1, parseInt(params.page || '1') || 1));
  const entity = tab === 'history' || tab === 'duplicates' ? String(params.entity ?? '') : '';
  function href(next: string, changes: Record<string, string> = {}) {
    return '/admin/directory?' + new URLSearchParams({ tab: next, year: String(year), ...(community ? { community } : {}), ...changes });
  }
  const { records, candidates } =
    tab === 'history' ? { records: [], candidates: [] } : await getDirectory(scope, year);
  const history = tab === 'history' ? await getDirectoryHistory(scope, q, entity, page) : [];
  const matches = (...parts: (string | null)[]) => parts.join(' ').toLowerCase().includes(q.toLowerCase());
  const byId = new Map(records.map((row) => [row.kind + row.id, row]));
  const drafts = records.filter((r) => r.draft);
  const suggested = records.flatMap((r) =>
    r.matches.filter((id) => id > r.id).map((id) => [r, byId.get(r.kind + id)!]),
  );
  // Deliberate comparison is separate from suggested duplicates. A provider
  // often has several unrelated camps, including programs with similar names.
  const related = sharedSites(records);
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
            : drafts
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
                    <Link className="btn-secondary text-xs" href={editor('camp', r.id)}>
                      Review draft
                    </Link>
                  </article>
                ));
  const total = tab === 'history' ? history[0]?.total || 0 : items.length;
  const pages = Math.ceil(total / 30);
  const listed = tab === 'history' ? items : items.slice(start, start + 30);
  return (
    <div className="space-y-3">
      <AdminHeading title="Drafts and leads" description="Publish new camps, add providers and merge duplicates." />
      <div className="flex flex-wrap items-start justify-between gap-x-3 border-b border-current/15">
        <nav aria-label="Sections" className="flex min-w-0 flex-1 flex-wrap gap-x-5">
          {Object.entries(tabs).map(([key, label]) => (
            <Link key={key} prefetch={false} href={href(key)} aria-current={tab === key ? 'page' : undefined}
              className="inline-flex min-h-11 items-center gap-1.5 border-b-[3px] border-transparent text-sm font-semibold text-bark-600 hover:underline aria-[current=page]:border-current aria-[current=page]:text-pine-700">
              {label}
              {!!counts[key] && (
                <span className="rounded-full bg-pine-100 px-2 text-xs leading-5 tabular-nums text-pine-700">{counts[key]}</span>
              )}
            </Link>
          ))}
        </nav>
        <details className="group">
          <summary className="btn-secondary min-h-11 cursor-pointer list-none px-3 text-sm [&::-webkit-details-marker]:hidden">
            <Plus size={16} aria-hidden />Add
          </summary>
          <div className="flex flex-col text-sm font-semibold text-pine-700">
            <Link className="py-3 hover:underline" href={community ? "/admin/camps/new?community=" + encodeURIComponent(community) : "/admin/camps/new"}>Add camp</Link>
            <Link className="py-3 hover:underline" href={community ? "/admin/providers/new?community=" + encodeURIComponent(community) : "/admin/providers/new"}>Add provider</Link>
          </div>
        </details>
      </div>
      <div className="glass-panel p-3">
        <QueueFilters key={tab} action="/admin/directory" communities={options} community={community} admin={auth.access.isAdmin}
          query={q}
          label={tab === 'history' ? 'Search names, decisions, reviewers or notes' : 'Search ' + tabs[tab].toLowerCase()}
          placeholder={tab === 'history' ? 'Name, decision or note' : 'Search ' + tabs[tab].toLowerCase()}
          clearHref={q || community || (entity && tab === 'history') ? href(tab, { community: '', ...(anchor && q ? { entity } : {}) }) : undefined}>
          <input type="hidden" name="tab" value={tab} />
          {entity && <input type="hidden" name="entity" value={entity} />}
          <input type="hidden" name="year" value={year} />
        </QueueFilters>
      </div>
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
            <p>These records share a website and have matching names or provider domains, or the same page, address, ages and fees. For different camp names, choose “Compare camps on this site” from a Camps view or Camp drafts.</p>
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
      <ResultPages page={page} pages={pages} href={(next) => href(tab, { q, entity, page: String(next) })} />
    </div>
  );
}
