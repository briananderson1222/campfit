'use client';

import Link from 'next/link';
import { RecordFilters } from '@/components/admin/record-filters';
import { areaName } from '@/lib/communities';
import { useListHistory } from '@/lib/use-list-history';
import { useId, useMemo, useState } from 'react';
import {
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ClipboardCheck,
  ExternalLink,
  Pencil,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { RecrawlButton } from './recrawl-button';
import { UrlEditor } from './url-editor';
import { STATUS_CONFIG, type RegistrationStatus } from '@/lib/types';
import type { AdminCampRow as CampRow } from '@/lib/admin/camp-repository';

// Match the document identity used by SHARED_PAGE_SQL in the crawler.
function pageKey(camp: CampRow) {
  return (camp.websiteUrl ?? '').split('#', 1)[0];
}

const fieldTargets: Record<string, string> = {
  'upcoming dates': 'schedules',
  price: 'pricing',
  registration: 'camp-registrationStatus',
  website: 'camp-websiteUrl',
  neighborhood: 'camp-neighborhood',
  description: 'camp-description',
};

function nextEdit(camp: CampRow): [string, string, typeof Pencil] {
  if (!camp.hasName) return ['camp-name', 'Add name', Pencil];
  if (!camp.upcomingCount) return ['schedules', 'Add dates', CalendarPlus];
  if (camp.missingFields.includes('registration'))
    return ['camp-registrationStatus', 'Set registration', Pencil];
  if (camp.missingFields.includes('price')) return ['pricing', 'Add price', Pencil];
  if (camp.dataConfidence !== 'VERIFIED') return ['verification', 'Check listing', ShieldCheck];
  const gap = camp.missingFields[0];
  return gap ? [fieldTargets[gap], 'Add ' + gap, Pencil] : ['schedules', 'View sessions', CalendarDays];
}

function CampAction({ camp, archived, repair }: { camp: CampRow; archived: boolean; repair: boolean }) {
  const href = '/admin/camps/' + camp.id;
  const action =
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold';
  if (archived)
    return (
      <Link href={href} prefetch={false} className={action + ' text-pine-700'}>
        View record
      </Link>
    );
  if (repair) return <UrlEditor campId={camp.id} initialUrl={camp.websiteUrl} />;
  if (camp.pendingProposals)
    return (
      <Link
        prefetch={false}
        className={action + ' bg-amber-100 text-amber-800 hover:underline'}
        href={
          '/admin/review' +
          (camp.singleProposalId ? '/' + encodeURIComponent(camp.singleProposalId) : '') +
          '?campId=' +
          encodeURIComponent(camp.id)
        }
      >
        <ClipboardCheck size={16} aria-hidden />
        {camp.singleProposalId ? 'Review proposal' : 'Review ' + camp.pendingProposals + ' proposals'}
        <span className="sr-only"> for {camp.name}</span>
      </Link>
    );
  if (!camp.hasWebsite) return <UrlEditor campId={camp.id} initialUrl={camp.websiteUrl} />;
  const [section, label, Icon] = nextEdit(camp);
  return (
    <Link
      prefetch={false}
      className={action + ' bg-pine-100 text-pine-700 hover:underline'}
      href={href + '#' + section}
    >
      <Icon size={16} aria-hidden />
      {label}
      <span className="sr-only"> for {camp.name}</span>
    </Link>
  );
}

function CampRecord({
  camp,
  shared,
  archived,
  repair,
}: {
  camp: CampRow;
  shared?: number;
  archived: boolean;
  repair: boolean;
}) {
  // Mount details on first use, then keep any running crawl connected while collapsed.
  const [expanded, setExpanded] = useState<boolean>();
  const id = useId();
  const name = camp.name.trim() || camp.slug;
  const href = '/admin/camps/' + camp.id;
  const registration =
    camp.registrationStatus === 'UNKNOWN'
      ? 'Unknown'
      : (STATUS_CONFIG[camp.registrationStatus as RegistrationStatus]?.label ?? camp.registrationStatus);
  const verified =
    camp.lastVerifiedAt &&
    new Date(camp.lastVerifiedAt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'America/Denver',
    });
  const confidence =
    { VERIFIED: 'Verified', STALE: 'Out of date', PLACEHOLDER: 'Unverified' }[camp.dataConfidence] ??
    camp.dataConfidence;
  return (
    <li className="px-3 py-3 sm:px-5 [overflow-wrap:anywhere]">
      <div className="grid items-center gap-2 md:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_12rem_19rem]">
        <div className="min-w-0">
          <Link
            href={href}
            prefetch={false}
            className="flex items-start justify-between gap-3 font-bold leading-snug text-bark-700 hover:underline md:justify-start"
          >
            <span>
              {name}
              {!camp.hasName && <span className="text-amber-800"> · Hidden until named</span>}
            </span>
            <Pencil size={15} aria-hidden className="mt-1 shrink-0 text-pine-700" />
          </Link>
          <p className="mt-1 text-sm text-bark-500">
            {areaName(camp.communitySlug)} ·{' '}
            {camp.upcomingCount ? (
              <>
                {camp.upcomingCount} <span className="sr-only">current or upcoming </span>
                {camp.upcomingCount === 1 ? 'session' : 'sessions'}
              </>
            ) : (
              'No upcoming dates'
            )}
            {camp.directoryStatus === 'DRAFT' && (
              <span className="font-semibold text-amber-800"> · Draft</span>
            )}
          </p>
          {shared && (
            <p className="mt-1 text-xs text-bark-500">
              {shared} camps · {camp.websiteUrl}
            </p>
          )}
        </div>
        <div className="hidden xl:block text-sm text-bark-500">
          <p>Registration · {registration}</p>
          <p>{confidence}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 md:gap-3 md:w-[18rem]">
          <button
            type="button"
            aria-expanded={!!expanded}
            aria-controls={id}
            onClick={() => setExpanded(!expanded)}
            className="inline-flex min-h-11 items-center gap-1 px-1 text-sm font-semibold text-bark-600 hover:underline"
          >
            Details<span className="sr-only"> for {name}</span>
            <ChevronDown size={16} aria-hidden className={expanded ? 'rotate-180' : ''} />
          </button>
          <CampAction camp={camp} archived={archived} repair={repair} />
        </div>
      </div>
      <div id={id} hidden={!expanded} className="mt-2 border-t border-current/10 pt-3 text-sm">
        {expanded !== undefined && (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-bark-500">
              <span className="xl:hidden">Registration · {registration}</span>
              <span className="xl:hidden">{confidence}</span>
              {verified && <span>Last verified {verified}</span>}
            </div>
            {!archived && camp.missingFields.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4">
                <p className="basis-full font-semibold">Missing fields</p>
                {camp.missingFields.map((field) => (
                  <Link
                    key={field}
                    href={href + '#' + fieldTargets[field]}
                    prefetch={false}
                    className="inline-flex min-h-11 items-center font-semibold text-pine-700 underline underline-offset-4"
                  >
                    {field[0].toUpperCase() + field.slice(1)}
                  </Link>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4">
              {camp.hasWebsite && camp.websiteUrl && (
                <a
                  aria-label={'Open website for ' + name}
                  href={camp.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-pine-700 hover:underline"
                >
                  <ExternalLink size={15} aria-hidden />
                  Website
                </a>
              )}
              {!archived && camp.hasWebsite && !camp.pendingProposals && (
                <RecrawlButton campId={camp.id} campName={name} />
              )}
              {!archived && repair && camp.pendingProposals > 0 && (
                <CampAction camp={camp} archived={false} repair={false} />
              )}
              {!archived && !repair && !camp.hasWebsite && camp.pendingProposals > 0 && (
                <UrlEditor campId={camp.id} initialUrl={camp.websiteUrl} />
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

export function CampsTable({
  camps,
  focus,
  archived,
}: {
  camps: CampRow[];
  focus?: string;
  archived: 'active' | 'archived';
}) {
  const [search, setSearch] = useState('');
  const [communityFilter, setCommunityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [qualityFilter, setQualityFilter] = useState<
    'ALL' | 'PENDING' | 'MISSING' | 'NEVER_VERIFIED' | 'WEBSITE' | 'NAME' | 'SHARED' | 'DATES'
  >(focus === 'shared' ? 'SHARED' : focus === 'website' ? 'WEBSITE' : focus === 'name' ? 'NAME' : 'ALL');

  useListHistory(
    `admin:camps:${archived}:${focus ?? ''}`,
    { query: search, communityFilter, statusFilter, qualityFilter },
    (saved) => {
      setSearch(saved.query);
      setCommunityFilter(saved.communityFilter);
      setStatusFilter(saved.statusFilter);
      setQualityFilter(saved.qualityFilter);
    },
  );
  const activeFilters = [communityFilter, statusFilter, qualityFilter].filter(
    (value) => value !== 'ALL',
  ).length;
  const communityOptions = useMemo(
    () => ['ALL', ...Array.from(new Set(camps.map((camp) => camp.communitySlug).filter(Boolean)))],
    [camps],
  );

  // Count only the rows the current moderator can see, before applying search.
  const pageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const camp of camps) {
      const key = pageKey(camp);
      if (camp.hasWebsite && key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [camps]);

  const filteredCamps = useMemo(() => {
    const query = search.trim().toLowerCase();
    const result = camps.filter((camp) => {
      const matchesSearch =
        !query ||
        camp.name.toLowerCase().includes(query) ||
        camp.websiteUrl?.toLowerCase().includes(query) ||
        camp.slug.toLowerCase().includes(query) ||
        camp.communitySlug.toLowerCase().includes(query) ||
        areaName(camp.communitySlug).toLowerCase().includes(query);
      const matchesCommunity = communityFilter === 'ALL' || camp.communitySlug === communityFilter;
      const matchesStatus = statusFilter === 'ALL' || camp.registrationStatus === statusFilter;
      const matchesQuality =
        qualityFilter === 'ALL' ||
        (qualityFilter === 'SHARED' && (pageCounts.get(pageKey(camp)) ?? 0) > 1) ||
        (qualityFilter === 'DATES' && !camp.upcomingCount) ||
        (qualityFilter === 'NAME' && !camp.hasName) ||
        (qualityFilter === 'WEBSITE' && !camp.hasWebsite) ||
        (qualityFilter === 'PENDING' && camp.pendingProposals > 0) ||
        (qualityFilter === 'MISSING' && camp.missingFieldCount > 0) ||
        (qualityFilter === 'NEVER_VERIFIED' && !camp.lastVerifiedAt);
      return matchesSearch && matchesCommunity && matchesStatus && matchesQuality;
    });
    if (qualityFilter === 'SHARED') {
      result.sort((a, b) => {
        const left = pageKey(a);
        const right = pageKey(b);
        return (
          (pageCounts.get(right) ?? 0) - (pageCounts.get(left) ?? 0) ||
          left.localeCompare(right) ||
          a.name.localeCompare(b.name)
        );
      });
    }
    return result;
  }, [camps, communityFilter, pageCounts, qualityFilter, search, statusFilter]);

  return (
    <div className="space-y-4">
      <RecordFilters
        active={activeFilters}
        reset={() => {
          setCommunityFilter('ALL');
          setStatusFilter('ALL');
          setQualityFilter('ALL');
        }}
        summary={
          search || activeFilters ? (
            <>
              Showing {filteredCamps.length} of {camps.length} {archived} camps
            </>
          ) : null
        }
        search={
          <div className="relative">
            <label
              htmlFor="camps-search"
              className="sr-only xl:not-sr-only xl:mb-1 xl:block xl:text-sm xl:font-semibold text-bark-500"
            >
              Search
            </label>
            <Search
              size={16}
              aria-hidden
              className="absolute left-3 bottom-3.5 text-bark-500 pointer-events-none"
            />
            <input
              id="camps-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Camp or URL"
              className="input-field min-h-11 min-w-0 pl-9 pr-2 py-2 text-base sm:text-sm"
            />
          </div>
        }
      >
        <div className="min-w-0">
          <label htmlFor="camps-community" className="mb-1 block text-sm font-semibold text-bark-500">
            Community
          </label>
          <select
            id="camps-community"
            value={communityFilter}
            onChange={(event) => setCommunityFilter(event.target.value)}
            className="input-field min-h-11 min-w-0 px-3 py-2 text-base sm:text-sm"
          >
            {communityOptions.map((community) => (
              <option key={community} value={community}>
                {community === 'ALL' ? 'All communities' : areaName(community)}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="camps-status" className="mb-1 block text-sm font-semibold text-bark-500">
            Status
          </label>
          <select
            id="camps-status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="input-field min-h-11 min-w-0 px-3 py-2 text-base sm:text-sm"
          >
            <option value="ALL">All statuses</option>
            {Object.entries(STATUS_CONFIG).map(([key, status]) => (
              <option key={key} value={key}>
                {key === 'UNKNOWN' ? 'Unknown' : status.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="camps-focus" className="mb-1 block text-sm font-semibold text-bark-500">
            Focus
          </label>
          <select
            id="camps-focus"
            value={qualityFilter}
            onChange={(event) => setQualityFilter(event.target.value as typeof qualityFilter)}
            className="input-field min-h-11 min-w-0 px-3 py-2 text-base sm:text-sm"
          >
            <option value="ALL">All camps</option>
            <option value="PENDING">Pending proposals</option>
            <option value="NAME">Needs name (hidden)</option>
            <option value="WEBSITE">Needs website fix</option>
            <option value="SHARED">Shared program pages</option>
            <option value="DATES">No current or upcoming dates</option>
            <option value="MISSING">Missing fields</option>
            <option value="NEVER_VERIFIED">Never verified</option>
          </select>
        </div>
      </RecordFilters>
      {qualityFilter === 'SHARED' && (
        <p className="text-sm text-bark-600">
          These camps share a website address. Check each program and location before using dates or prices
          from that page.
        </p>
      )}

      {filteredCamps.length === 0 ? (
        <p className="py-8 text-center text-sm text-bark-500">No camps match the current filters</p>
      ) : (
        <ul aria-label="Camp records" className="glass-panel divide-y divide-current/15">
          {filteredCamps.map((camp) => (
            <CampRecord
              key={camp.id}
              camp={camp}
              archived={archived === 'archived'}
              repair={qualityFilter === 'WEBSITE' && !camp.hasWebsite}
              shared={qualityFilter === 'SHARED' ? pageCounts.get(pageKey(camp)) : undefined}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
