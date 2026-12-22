import { communityTimeZone } from '@/lib/communities';
import { zoneLabel } from '@/lib/date-format';
import { clockMinutes } from '@/lib/ingestion/session-time';
import { civilToday } from '@/lib/registration-events';
import { routes } from '@/lib/routes';
import type { RegistrationStatus } from '@/lib/types';

export const JANUARY_CHECKED_ON = '2026-12-21';
export const JANUARY_GUIDE_YEAR = 2027;

export interface JanuaryGuideEntry {
  slug: string;
  /** Context shown beside the live listing name (e.g. city or audience). */
  qualifier?: string;
  /** Hand-written note on member/early-access windows or staggered opening times. */
  note?: string;
}

export const JANUARY_GUIDE_ENTRIES: readonly JanuaryGuideEntry[] = [
  { slug: 'neighborhood-art-studio' },
  { slug: 'cu-science-discovery-grades-k-1', qualifier: 'Boulder', note: 'Same day for all grade groups' },
  { slug: 'denver-jewish-day-camp-f6a9310c' },
  { slug: 'barr-lake-raptor-camp', note: 'Same day for all Barr Lake bird camps' },
  { slug: 'kent-denver-summer' },
  { slug: 'colorado-mountain-club-mountain-explorers', note: 'Same day for all summer camps' },
  { slug: 'friend-assembly-studio' },
  { slug: 'bluff-lake-camp' },
  { slug: 'art-garage' },
  { slug: 'denver-center-for-the-performing-arts' },
  { slug: 'tada-gymnastics-central-park', note: 'Same day for all three studios' },
  {
    slug: 'young-americans-center-for-financial-education-young-ameritowne-internationaltow',
  },
  { slug: 'denver-zoo', note: 'Members Jan 12, 9 AM' },
  { slug: 'international-school-of-denver', note: 'ISDenver families Jan 6' },
  {
    slug: 'keystone-science',
    note: 'Rolling windows by program: day camps 10 AM, overnight noon',
  },
  { slug: 'tinker-art-studio-camps', qualifier: 'Boulder' },
  { slug: 'denver-audubon-full-day-nature-camp' },
  {
    slug: 'jcc-camp-shai',
    qualifier: 'new families',
    note: 'J Perks Pass Jan 11, 2026 families Jan 14 (10 AM)',
  },
  { slug: 'colorado-academy' },
  { slug: 'girl-scout-camps' },
  { slug: 'denver-botanic-gardens', note: 'Members Jan 27, 10 AM' },
];

export const JANUARY_GUIDE_SLUGS: readonly string[] = JANUARY_GUIDE_ENTRIES.map(
  (entry) => entry.slug,
);

export const JANUARY_ALREADY_OPEN: readonly {
  slug: string;
  communitySlug: string;
  label: string;
}[] = [
  { slug: 'dream-big', communitySlug: 'denver', label: 'Dream Big' },
  { slug: 'urban-farm', communitySlug: 'denver', label: 'The Urban Farm' },
  { slug: 'camp-galileo-lowry', communitySlug: 'denver', label: 'Camp Galileo' },
  {
    slug: 'avid-4-adventure-central-park',
    communitySlug: 'denver',
    label: 'Avid4',
  },
];

export interface GuideOpeningListing {
  slug: string;
  name: string;
  communitySlug: string;
  registrationOpenDate: string | null;
  registrationOpenTime: string | null;
  registrationStatus: RegistrationStatus;
}

export type OpeningPhase = 'upcoming' | 'today' | 'opened' | 'unknown';

export interface JanuaryOpeningRow {
  slug: string;
  href: string;
  name: string;
  qualifier?: string;
  note?: string;
  openDate: string | null;
  dateLabel: string;
  timeLabel: string;
  phase: OpeningPhase;
  /** Shown only once a date arrives. A future date speaks for itself. */
  statusLabel: 'Opens today' | 'Opened' | null;
}

function wallMinutes(now: Date, zone: string): number {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(now)
    .split(':')
    .map(Number);
  return hour * 60 + minute;
}

function formatGuideClock(totalMinutes: number): string {
  const hour24 = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  const half = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return minute === 0
    ? `${hour12} ${half}`
    : `${hour12}:${String(minute).padStart(2, '0')} ${half}`;
}

function formatOpeningDay(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(year !== JANUARY_GUIDE_YEAR ? { year: 'numeric' } : {}),
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function openingPhase(
  openDate: string | null,
  startMinutes: number | null,
  communitySlug: string,
  now: Date,
): OpeningPhase {
  if (!openDate) return 'unknown';
  const knownZone = communityTimeZone(communitySlug);
  const today = civilToday(knownZone ?? 'America/Denver', now);
  if (openDate < today) return 'opened';
  if (openDate > today) return 'upcoming';
  if (startMinutes !== null && knownZone && wallMinutes(now, knownZone) >= startMinutes) {
    return 'opened';
  }
  return 'today';
}

const PHASE_LABELS: Record<OpeningPhase, JanuaryOpeningRow['statusLabel']> = {
  upcoming: null,
  today: 'Opens today',
  opened: 'Opened',
  unknown: null,
};

/**
 * Combine the curated January guide entries with live published Camp rows.
 * Unpublished, archived or renamed-slug entries are omitted. A published camp
 * without a date still renders with "Check site". Past dates/times render as
 * "Opened", using each camp's community time zone.
 */
export function buildJanuaryOpeningRows(
  listings: readonly GuideOpeningListing[],
  now: Date = new Date(),
  entries: readonly JanuaryGuideEntry[] = JANUARY_GUIDE_ENTRIES,
): JanuaryOpeningRow[] {
  const bySlug = new Map(listings.map((listing) => [listing.slug, listing]));
  const rows: {
    row: JanuaryOpeningRow;
    startMinutes: number | null;
    order: number;
  }[] = [];

  entries.forEach((entry, order) => {
    const listing = bySlug.get(entry.slug);
    if (!listing) return;

    const openDate = listing.registrationOpenDate?.trim() || null;
    const startMinutes = openDate ? clockMinutes(listing.registrationOpenTime) : null;
    const zone = communityTimeZone(listing.communitySlug);
    const label = zoneLabel(zone);
    const phase = openingPhase(openDate, startMinutes, listing.communitySlug, now);
    const timeLabel =
      openDate && startMinutes !== null && label
        ? `${formatGuideClock(startMinutes)} ${label}`
        : 'Check site';

    rows.push({
      order,
      startMinutes,
      row: {
        slug: listing.slug,
        href: routes.campDetail(listing.communitySlug, listing.slug),
        name: listing.name,
        qualifier: entry.qualifier,
        note: entry.note,
        openDate,
        dateLabel: openDate ? formatOpeningDay(openDate) : 'Check site',
        timeLabel,
        phase,
        statusLabel: PHASE_LABELS[phase],
      },
    });
  });

  rows.sort((a, b) => {
    if (a.row.openDate && b.row.openDate) {
      return (
        a.row.openDate.localeCompare(b.row.openDate) ||
        (a.startMinutes ?? Infinity) - (b.startMinutes ?? Infinity) ||
        a.row.name.localeCompare(b.row.name, 'en')
      );
    }
    if (a.row.openDate) return -1;
    if (b.row.openDate) return 1;
    return a.order - b.order;
  });

  return rows.map((item) => item.row);
}
