import Link from 'next/link';
import { QueueStatus } from '@/components/admin/queue-status';
import { areaName } from '@/lib/communities';
import type { DirectoryRecord } from '@/lib/admin/directory-repository';
import { parseDomain } from '@/lib/admin/onboarding-validation';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { cityPath } from '@/lib/places';
import { CAMP_TYPE_LABELS, type CampType } from '@/lib/types';
import { venueCity } from '@/lib/venue';
import { addressIssues, type AddressIssue } from '@/lib/venue-address';

// One camp or provider as staff see it in a list. Shared by the Camps views
// and by Drafts and leads, so a record reads the same wherever it appears.

export const problems = (row: DirectoryRecord) =>
  row.crawlHistory?.filter((a) => a.partial || a.status === 'error').length ?? 0;

export function impact(a: DirectoryRecord, b: DirectoryRecord) {
  return b.count - a.count || b.upcoming - a.upcoming || a.name.localeCompare(b.name);
}

export function editor(kind: string, id: string) {
  return '/admin/' + (kind === 'camp' ? 'camps' : 'providers') + '/' + encodeURIComponent(id);
}

export function Source({ url }: { url?: string | null }) {
  const href = safeExternalHref(url);
  return href ? (
    <a className="underline text-pine-700" href={href} target="_blank" rel="noopener noreferrer">
      Check source ↗
    </a>
  ) : null;
}

/** Every venue check for a camp: city first, then the address itself. */
export const venueIssues = (row: DirectoryRecord): AddressIssue[] => row.kind === 'camp' ? addressIssues(row) : [];

/** The venue city check, worded as staff have always seen it. */
export function venueReview(row: DirectoryRecord) {
  return venueIssues(row).find((issue) => issue.group === 'city')?.label;
}

export function Listing({ row, year, venue = false }: { row: DirectoryRecord; year: number; /** Show every address check, not only the city. */ venue?: boolean }) {
  const addressChecks = venue ? venueIssues(row).filter((issue) => issue.group !== 'city') : [];
  const city = row.city?.trim() || (row.kind === 'camp' ? 'City needed' : row.community);
  return (
    <div className="min-w-0 space-y-1">
      <Link className="text-base font-bold underline" href={editor(row.kind, row.id)}>
        {row.name || 'Unnamed camp'}
      </Link>
      {row.kind === 'camp' && row.visible && venueCity(row) && <p className="text-sm">
        Managed in {areaName(row.community)} · <Link prefetch={false} className="underline"
          href={cityPath(row.community, venueCity(row))}>See public camps in {venueCity(row)}</Link>
      </p>}
      {venueReview(row) && <p className="font-semibold">
        {venueReview(row)} · {areaName(row.community)} list{row.neighborhood && ' · ' + row.neighborhood}
      </p>}
      {addressChecks.length > 0 && <div className="flex flex-wrap gap-2 text-xs font-semibold">
        {addressChecks.map(({ group, label }) =>
          <QueueStatus key={label} state={group === 'conflict' ? 'blocked' : 'attention'}>{label}</QueueStatus>)}
      </div>}
      <p>
        {[row.provider, row.address, venue ? [city, row.state, row.zip].filter(Boolean).join(' ') : city, CAMP_TYPE_LABELS[row.type as CampType]]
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
            {/* Each gap is its own mark, so a row is read at a glance. */}
            {[
              row.missingHours ? row.missingHours + ' with incomplete hours' : '',
              row.ages ? '' : 'Check ages',
              row.missingRates ? row.missingRates + (row.missingRates === 1 ? ' session' : ' sessions') + ' without a fee' : row.prices ? '' : 'No price',
            ].filter(Boolean).map(gap => <QueueStatus key={gap} state="attention">{gap}</QueueStatus>)}
          </div>
          <p className="text-sm text-bark-500">
            {[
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
                ? '/admin/changes?campId=' + row.id
                : '/admin/provider-changes?providerId=' + row.id
            }
          >
            Review changes ({row.reviews})
          </Link>
        )}
      </div>
    </div>
  );
}

/** Camps grouped by the website they share in one community, for a deliberate
 * comparison. Separate programs often share a website. */
export function sharedSites(records: DirectoryRecord[]) {
  const key = (row: DirectoryRecord) => {
    const host = row.kind === 'camp' && parseDomain(row.url);
    return host ? JSON.stringify([row.community, host]) : null;
  };
  const sites = new Map<string, DirectoryRecord[]>();
  for (const row of records) {
    const site = key(row);
    if (!site) continue;
    const camps = sites.get(site) ?? [];
    camps.push(row);
    sites.set(site, camps);
  }
  return (row: DirectoryRecord) => sites.get(key(row) ?? '') ?? [];
}

export function ResultPages({
  page,
  pages,
  href,
}: {
  page: number;
  pages: number;
  href: (page: number) => string;
}) {
  return (
    <nav aria-label="Results pages" className="flex flex-wrap gap-3">
      {page > 1 && (
        <Link className="btn-secondary" href={href(page - 1)}>
          Previous
        </Link>
      )}
      {page < pages && (
        <Link className="btn-secondary" href={href(page + 1)}>
          Next
        </Link>
      )}
    </nav>
  );
}
