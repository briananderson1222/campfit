/**
 * Family-facing confidence summary. Presentation only: it reads the public
 * fields a listing already ships (the dated staff-verification rollup, AI
 * date-check days, sessions, ages, prices and registration status) and says
 * what CampFit has checked and what a family should still confirm.
 *
 * Rules this helper must keep:
 * - Only `isCampVerified` (a dated VERIFIED rollup) is staff verification.
 *   An AI date check, a crawl or a predicted date never is.
 * - CampFit never knows live seat counts, so open spots are always something
 *   to confirm with the provider (unless registration is closed).
 * - Freshness thresholds are display guidance, not a verification policy.
 */
import { isCampVerified } from './trust';
import { formatCampDate } from './date-format';
import { denverDate, SUMMER_YEAR, type Camp } from './types';

/** An AI date check older than this is shown as needing a recheck. */
export const DATE_CHECK_STALE_DAYS = 30;
/** A staff verification older than this is shown as worth rechecking. */
export const VERIFICATION_STALE_DAYS = 180;

export type ConfidenceInput = Pick<Camp, 'dataConfidence' | 'lastVerifiedAt' | 'registrationStatus'>
  & Partial<Pick<Camp, 'pageReachedAt' | 'pageDownSince' | 'contactPhone'>> & {
  schedules: { id: string; startDate: string }[];
  dateChecks?: Record<string, string>;
  ageGroups?: readonly unknown[];
  pricing?: readonly unknown[];
};

export type CheckKey =
  | 'site-down'
  | 'dates-pending' | 'dates-unchecked' | 'dates-partial' | 'dates-stale'
  | 'verification-stale' | 'verification-expired'
  | 'ages' | 'price' | 'registration' | 'spots';

export interface ConfidenceItem {
  key: CheckKey;
  /** Compact noun for the card line, e.g. "price". */
  short: string;
  /** Full sentence for the detail page. */
  text: string;
}

export interface FamilyConfidence {
  verified: boolean;
  /** Sentences describing what has actually been checked, and by whom. */
  checked: string[];
  /** What a family should still confirm with the provider, most important first. */
  confirm: ConfidenceItem[];
}

const DAY_MS = 86_400_000;

/** Whole days from an ISO date or timestamp to a Denver calendar day. */
export function daysSince(value: string, today = denverDate()): number | null {
  const then = Date.parse(value.length === 10 ? value + 'T12:00:00Z' : value);
  const now = Date.parse(today + 'T12:00:00Z');
  if (!Number.isFinite(then) || !Number.isFinite(now)) return null;
  return Math.floor((now - then) / DAY_MS);
}

const monthYear = (value: string) => new Date(value).toLocaleDateString('en-US', {
  timeZone: 'UTC', month: 'short', year: 'numeric',
});
const shortDay = (day: string) => formatCampDate(day, { month: 'short', day: 'numeric' });

/** The AI date-check days for the displayed sessions, oldest first. */
export function checkDays(camp: Pick<ConfidenceInput, 'dateChecks'>, sessions: { id: string }[]) {
  return sessions
    .map((s) => camp.dateChecks?.[s.id])
    .filter((day): day is string => typeof day === 'string')
    .sort();
}

/** True when the oldest displayed AI date check is past the display threshold. */
export function dateCheckStale(days: string[], today = denverDate()) {
  const age = days[0] ? daysSince(days[0], today) : null;
  return age !== null && age > DATE_CHECK_STALE_DAYS;
}

export function familyConfidence(
  camp: ConfidenceInput,
  {
    sessions = camp.schedules,
    today = denverDate(),
    year = SUMMER_YEAR,
  }: { sessions?: { id: string; startDate: string }[]; today?: string; year?: number } = {},
): FamilyConfidence {
  const verified = isCampVerified(camp);
  const checked: string[] = [];
  const confirm: ConfidenceItem[] = [];
  const pending = !camp.schedules.some((s) => s.startDate.startsWith(year + '-'));

  // The camp's own website stopped loading, so nothing can be compared with it now.
  if (camp.pageDownSince) {
    confirm.push({
      key: 'site-down', short: 'website down',
      text: `The camp’s website hasn’t loaded since ${shortDay(denverDate(new Date(camp.pageDownSince)))}, so CampFit can’t tell whether anything changed. Call the camp to confirm.`,
    });
  } else if (camp.pageReachedAt) {
    checked.push(`CampFit last read the camp’s website on ${shortDay(denverDate(new Date(camp.pageReachedAt)))}.`);
  }

  if (pending) {
    confirm.push({ key: 'dates-pending', short: `${year} dates`, text: `${year} session dates aren’t posted yet.` });
  }

  if (verified && camp.lastVerifiedAt) {
    const since = monthYear(camp.lastVerifiedAt);
    checked.push(`Staff verified the listing and session details in ${since}.`);
    const age = daysSince(camp.lastVerifiedAt, today);
    if (age !== null && age > VERIFICATION_STALE_DAYS) {
      confirm.push({
        key: 'verification-stale', short: 'details',
        text: `Staff verification is from ${since}, over six months ago. Details may have changed.`,
      });
    }
  } else {
    if (camp.dataConfidence === 'STALE' && camp.lastVerifiedAt && Number.isFinite(Date.parse(camp.lastVerifiedAt))) {
      confirm.push({
        key: 'verification-expired', short: 'details',
        text: `An earlier staff verification from ${monthYear(camp.lastVerifiedAt)} is out of date.`,
      });
    }
    const days = checkDays(camp, sessions);
    if (days.length) {
      const first = days[0];
      const last = days.at(-1)!;
      const scope = days.length === sessions.length
        ? (sessions.length === 1 ? 'this session’s dates' : `all ${sessions.length} session dates`)
        : `${days.length} of ${sessions.length} session dates`;
      const when = first === last ? `on ${shortDay(first)}` : `between ${shortDay(first)} and ${shortDay(last)}`;
      checked.push(`We automatically matched ${scope} to the provider’s site ${when}. Staff haven’t verified them.`);
      if (days.length < sessions.length) {
        const missing = sessions.length - days.length;
        confirm.push({
          key: 'dates-partial', short: 'dates',
          text: `${missing} session ${missing === 1 ? 'date hasn’t' : 'dates haven’t'} been checked.`,
        });
      }
      if (dateCheckStale(days, today)) {
        confirm.push({
          key: 'dates-stale', short: 'dates',
          text: `Some dates were last checked on ${shortDay(first)}, over a month ago.`,
        });
      }
    } else if (sessions.length) {
      confirm.push({
        key: 'dates-unchecked', short: 'dates',
        text: 'Session dates haven’t been checked against the provider’s site.',
      });
    }
  }

  if (camp.ageGroups && !camp.ageGroups.length) {
    confirm.push({ key: 'ages', short: 'ages', text: 'Ages or grades aren’t listed.' });
  }
  if (camp.pricing && !camp.pricing.length) {
    confirm.push({ key: 'price', short: 'price', text: 'Price isn’t listed.' });
  }
  if (camp.registrationStatus === 'UNKNOWN') {
    confirm.push({ key: 'registration', short: 'registration', text: 'Registration status isn’t known.' });
  }
  if (camp.registrationStatus !== 'CLOSED') {
    confirm.push({
      key: 'spots', short: 'open spots',
      text: 'CampFit can’t see live openings. Confirm spots before you plan around a session.',
    });
  }
  return { verified, checked, confirm };
}

/** Distinct compact nouns for a one-line card cue, in priority order. */
export function confirmSummary(items: ConfidenceItem[], omit: CheckKey[] = []): string[] {
  return [...new Set(items.filter((item) => !omit.includes(item.key)).map((item) => item.short))];
}
