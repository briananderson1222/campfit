import { selectedScope } from '@kontourai/directory';
import { CheckCircle2, ChevronDown, ExternalLink, Flag, History, Pencil } from 'lucide-react';
import { QueueFilters } from '@/components/admin/queue-filters';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminHeading } from '@/components/admin/workspace';
import { ReviewFlagActions } from '@/components/admin/review-flag-actions';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { entityHref, flagsPerPage, getStaffFlag, getStaffFlags } from '@/lib/admin/flag-repository';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { areaName, staffAreas } from '@/lib/communities';
import { formatCampDateTime } from '@/lib/date-format';
import { TrustHistory } from './history';

export const dynamic = 'force-dynamic';

type Params = { page?: string; q?: string; community?: string; view?: string; flag?: string };

export default async function AdminTrustPage({ searchParams }: { searchParams: Promise<Params> }) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) redirect('/admin');
  const params = await searchParams;
  if (params.view === 'history') {
    if (!auth.access.isAdmin) redirect('/admin/trust');
    return <TrustHistory />;
  }

  const communities = auth.access.isAdmin
    ? staffAreas((await getCommunitySummaries(auth.access)).map((row) => row.communitySlug))
    : auth.access.communities;
  const community = typeof params.community === 'string' ? params.community : '';
  if (community && !communities.includes(community)) redirect('/admin/trust');
  const scope = selectedScope(auth.access.isAdmin ? undefined : auth.access.communities, community);
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 160) : '';
  const requested = Number(params.page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested : 1;
  // A direct link to one flag, from Work. It leads page one of whichever
  // list holds it. Unknown and out-of-scope links fall back to the list.
  const flagId = typeof params.flag === 'string' && params.flag.length <= 100 ? params.flag : '';
  const linked = flagId
    ? await getStaffFlag(flagId, auth.access.isAdmin ? undefined : auth.access.communities)
    : null;
  const closed = linked ? linked.status !== 'OPEN' : params.view === 'closed';
  function href(showClosed = closed, target = 1, reset = false) {
    const qs = new URLSearchParams();
    if (showClosed) qs.set('view', 'closed');
    if (community && !reset) qs.set('community', community);
    if (query && !reset) qs.set('q', query);
    if (target > 1) qs.set('page', String(target));
    return '/admin/trust' + (qs.size ? '?' + qs : '');
  }

  const result = await getStaffFlags({ scope, query, closed, page });
  const pages = Math.max(1, Math.ceil((closed ? result.closed : result.open) / flagsPerPage));
  if (page > pages) redirect(href(closed, pages));
  const flags = linked
    ? [...(page === 1 ? [linked] : []), ...result.flags.filter((flag) => flag.id !== linked.id)]
    : result.flags;
  return (
    <div>
      <AdminHeading
        title="Staff flags"
        description="Check the staff note against the source. Edit if needed, then close the flag."
      />
      <section aria-label="Review flags">
        <nav className="flex flex-wrap items-center gap-2 mb-4" aria-label="Flag status">
          {[false, true].map((done) => {
            const Icon = done ? CheckCircle2 : Flag;
            return (
              <Link
                key={String(done)}
                href={href(done)}
                aria-current={done === closed ? 'page' : undefined}
                className={`min-h-11 gap-2 px-3 text-sm ${done === closed ? 'btn-primary' : 'btn-secondary'}`}
              >
                <Icon size={16} aria-hidden />
                {done ? 'Closed' : 'Open'} · {done ? result.closed : result.open}
              </Link>
            );
          })}
          {auth.access.isAdmin && (
            <Link
              href="/admin/trust?view=history"
              aria-label="Verification history"
              title="Verification history"
              className="inline-flex min-h-11 ml-auto justify-center min-w-11 items-center gap-1.5 text-sm font-semibold text-pine-700 hover:underline"
            >
              <History size={16} aria-hidden />
              <span className="hidden sm:inline">Verification history</span>
            </Link>
          )}
        </nav>
        <div className="glass-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-current/15">
            <QueueFilters
              key={String(closed)}
              action="/admin/trust"
              label="Search staff flags"
              placeholder="Name or note"
              communities={communities}
              community={community}
              query={query}
              admin={auth.access.isAdmin}
              clearHref={query || community ? href(closed, 1, true) : undefined}
            >
              {closed && <input type="hidden" name="view" value="closed" />}
            </QueueFilters>
          </div>
          {flagId && !linked && (
            <p className="px-4 pt-4 text-sm sm:px-5" role="status">
              The linked flag is unavailable. Showing {closed ? 'closed' : 'open'} flags.
            </p>
          )}
          {!flags.length && (
            <p className="p-6 text-sm" role="status">
              {query || community ? 'No matching flags.' : closed ? 'No closed flags.' : 'No open flags.'}
            </p>
          )}
          <div className="divide-y divide-current/15">
            {flags.map((flag) => {
              const editor = flag.name && entityHref(flag.entityType, flag.entityId);
              const source = safeExternalHref(flag.url);
              const kind = flag.entityType === 'PERSON' ? 'staff' : flag.entityType.toLowerCase();
              return (
                <article
                  key={flag.id}
                  id={'flag-' + flag.id}
                  aria-current={flag.id === linked?.id ? 'true' : undefined}
                  className={
                    'grid gap-3 px-4 py-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center text-sm [overflow-wrap:anywhere] scroll-mt-24' +
                    (flag.id === linked?.id ? ' ring-2 ring-inset ring-pine-500' : '')
                  }
                >
                  <div>
                    {flag.id === linked?.id && <p className="text-xs font-bold text-pine-700">Linked flag</p>}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-bark-500">
                      <span className="capitalize font-semibold">{kind}</span>
                      {flag.community && <span>· {areaName(flag.community)}</span>}
                      <time dateTime={flag.createdAt.toISOString()}>
                        · {formatCampDateTime(flag.createdAt)} MT
                      </time>
                      {closed && (
                        <span className="font-semibold text-pine-700">
                          {flag.status === 'RESOLVED' ? 'Fixed' : 'No change needed'}
                        </span>
                      )}
                    </div>
                    <h2 className="my-1 text-base font-bold text-bark-700">
                      {flag.name ?? 'Record unavailable'}
                    </h2>
                    <p className="max-w-3xl whitespace-pre-wrap leading-relaxed text-bark-600">
                      {flag.comment}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 lg:justify-end lg:max-w-72">
                    {source && (
                      <a
                        className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-pine-700 hover:underline"
                        href={source}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Check site
                        <ExternalLink size={15} aria-hidden />
                      </a>
                    )}
                    {editor && (
                      <Link
                        className="btn-secondary min-h-11 px-3 gap-1.5 text-sm"
                        href={editor}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Pencil size={15} aria-hidden />
                        Edit {kind}
                        <span className="sr-only"> · {flag.name} (new tab)</span>
                      </Link>
                    )}
                    {closed ? (
                      <ReviewFlagActions flagId={flag.id} status={flag.status} />
                    ) : (
                      <details className="group basis-full">
                        <summary className="flex items-center lg:justify-end gap-1.5 min-h-11 cursor-pointer font-semibold list-none [&::-webkit-details-marker]:hidden">
                          Close flag
                          <ChevronDown size={16} className="group-open:rotate-180" aria-hidden />
                        </summary>
                        <p className="mb-2 text-xs text-bark-500">
                          Closing only updates this note. You can reopen it under Closed.
                        </p>
                        <ReviewFlagActions flagId={flag.id} status={flag.status} />
                      </details>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
        {pages > 1 && (
          <nav
            aria-label="Review flag pages"
            className="mt-4 flex flex-wrap justify-center items-center gap-3 text-sm"
          >
            {page > 1 && (
              <Link className="btn-secondary px-3" href={href(closed, page - 1)}>
                Previous
              </Link>
            )}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages && (
              <Link className="btn-secondary px-3" href={href(closed, page + 1)}>
                Next
              </Link>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}
