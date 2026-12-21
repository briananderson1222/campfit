import { addressPlaceholder } from './venue';
import { denverDate, primaryCategory, primaryCampType, type Camp, type RegistrationStatus } from './types';
import { listingZone } from './date-format';
import { clockMinutes } from './ingestion/session-time';
import { registrationSeason } from './registration-season';
import { civilToday } from './registration-events';

/** `communitySlug` sets the zone of the listed dates and time; without it, Denver as before. */
type Registration = Pick<Camp, 'registrationStatus' | 'registrationOpenDate' | 'registrationCloseDate' | 'registrationOpenTime'>
  & { communitySlug?: string | null };

const zoneOf = (camp: Registration) => listingZone(camp);
/** Today where the listing is. An unknown zone keeps Denver's date, the directory's default day. */
const todayFor = (camp: Registration, now: Date) => civilToday(zoneOf(camp) ?? 'America/Denver', now);

function registrationStatus(camp: Registration, today: string, now: Date): RegistrationStatus {
  const { registrationStatus: status, registrationOpenDate: opening, registrationCloseDate: closing } = camp;
  if (closing && opening && closing < opening) return 'UNKNOWN';
  if (closing && closing < today) return 'CLOSED';
  if (!opening) return status;
  if (opening > today) return 'COMING_SOON';
  if (opening === today && (status === 'COMING_SOON' || status === 'OPEN' || status === 'UNKNOWN')) {
    // The listed time is a wall time in the listing's zone. With no known zone it cannot be placed.
    const start = clockMinutes(camp.registrationOpenTime);
    const zone = zoneOf(camp);
    if (start !== null && zone) {
      const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
        .format(now).split(':').map(Number);
      if (hour * 60 + minute < start) return 'COMING_SOON';
    }
  }
  // A scheduled opening is not a live inventory check.
  return status === 'COMING_SOON' ? 'UNKNOWN' : status;
}

/** The saved status and dates describe a season that is over, and state no coming date. */
export function registrationEnded(
  camp: Pick<Camp, 'registrationSeason' | 'registrationOpenDate' | 'registrationCloseDate' | 'campType' | 'campTypes'>,
  now = new Date(),
) {
  const today = denverDate(now);
  return camp.registrationSeason != null && camp.registrationSeason < registrationSeason(today, camp) &&
    !((camp.registrationOpenDate ?? '') >= today) && !((camp.registrationCloseDate ?? '') >= today);
}

// Resolve a future opening the same way on saved cards and in calendar exports.
// An earlier closing date means the registration window needs review.
export function upcomingOpening(camp: Registration, now: Date) {
  const today = todayFor(camp, now);
  const { registrationOpenDate: opening, registrationCloseDate: closing } = camp;
  if (!opening || opening < today || (closing && closing < opening)) return null;
  const status = registrationStatus(camp, today, now);
  return status === 'CLOSED' || status === 'FULL' || status === 'WAITLIST' ? null : opening;
}

export function currentSessions<T extends { startDate: string; endDate: string | null }>(
  schedules: T[], today = denverDate(),
): T[] {
  return schedules.filter(({ startDate, endDate }) =>
    startDate && startDate !== '1970-01-01' && (endDate || startDate) >= today &&
    (!endDate || endDate >= startDate));
}

// Imported directions such as "Various, see column T" belong in staff review.
export function publicAddress(address: string | null): string {
  const value = address?.trim() ?? '';
  if (/^(?:tbd|tba|n\/a|unknown|to be (?:announced|determined))\.?$/i.test(value)) return '';
  return /\bsee\s+(?:(?:the|this|that)\s+)?(?:row|cell|column|sheet|tab)\b/i.test(value) ? '' : value;
}

/** Project the recorded history into the information a family can use today.
 * Staff review and ingestion always work from the full original record. */
// Search, calendars and exports plan around sessions a family can book. A
// session the provider's calendar is not offering appears only on the camp's
// own page (`everySession`), marked as such.
export function publicAvailability(saved: Camp, now = new Date(), everySession = false): Camp {
  // Austin's day turns over on Central time.
  const today = todayFor(saved, now);
  // Last season's status says nothing about this one. The saved values stay
  // for staff; families see "check the website" until someone confirms them.
  const camp: Camp = registrationEnded(saved, now)
    ? { ...saved, registrationStatus: 'UNKNOWN', registrationOpenDate: null, registrationOpenTime: null,
        registrationCloseDate: null, registrationSeason: null }
    : saved;
  const schedules = currentSessions(camp.schedules, today).filter(
    (s) => everySession || s.booking?.bookable !== false,
  );
  const opening = camp.registrationOpenDate;
  const closing = camp.registrationCloseDate ?? null;
  let status = registrationStatus(camp, today, now);
  // A past opening date on its own cannot establish availability this season.
  const hasWindow = (opening && opening >= today) || (closing && closing >= today);
  // "Coming soon" recorded for this season is the provider's current word
  // even before it posts a date or a session. Untagged, it may be last year's.
  const announced = status === 'COMING_SOON' && !opening &&
    camp.registrationSeason != null && camp.registrationSeason >= registrationSeason(today, camp);
  if (!schedules.length && !hasWindow && status !== 'CLOSED' && !announced &&
      (camp.dataConfidence !== 'VERIFIED' || camp.schedules.length || opening)) {
    status = 'UNKNOWN';
  }
  if (!schedules.length && status === 'OPEN') status = 'UNKNOWN';
  // The provider's own calendar offers at least one coming session. That is
  // stronger than an unknown listing-wide status, and still no seat count.
  if (status === 'UNKNOWN' && schedules.some((s) => s.booking?.bookable)) status = 'OPEN';
  // A coming opening covers the sessions it opens. A day the calendar offers
  // now, starting before that opening, belongs to another season of the
  // same listing and can be booked today.
  if (status === 'COMING_SOON' && opening && schedules.some((s) => s.booking?.bookable && s.startDate < opening)) {
    status = 'OPEN';
  }
  const showOpening = upcomingOpening(camp, now);
  return {
    ...camp,
    // Imported rows can retain an older singular value. Use the same
    // primary selections as the cards on every public surface.
    category: primaryCategory(camp),
    campType: primaryCampType(camp),
    city: camp.city?.trim() ?? '',
    neighborhood: camp.neighborhood?.trim() ?? '',
    address: publicAddress(camp.address),
    // The provider keeps this location private, so its exact point stays private too.
    ...(addressPlaceholder(camp.address) === 'withheld' ? { latitude: null, longitude: null } : {}),
    // Old spreadsheet imports put bare flags in the family-facing notes.
    interestingDetails: /^(?:y|n|yes|no|tbd|n\/a)?$/i.test(camp.interestingDetails?.trim() ?? '')
      ? null : camp.interestingDetails,
    schedules,
    pricing: camp.pricing?.filter(p=>!p.scheduleId || schedules.some(s=>s.id===p.scheduleId)),
    registrationStatus: status,
    registrationOpenDate: showOpening ? opening : null,
    registrationOpenTime: showOpening ? camp.registrationOpenTime : null,
  };
}

// False is also the database default for an unanswered meal question.
// A listing-wide yes can still exclude half days or specific programs.
export function lunchSummary(camp: Pick<Camp, 'lunchIncluded' | 'schedules'>) {
  return camp.lunchIncluded && camp.schedules.length
    ? 'Listed as included. Confirm for your session.'
    : 'Check with the camp';
}

type Hours = Pick<Camp['schedules'][number], 'startTime' | 'endTime' | 'hoursGuide'>;

export function regularHours(session: Hours) {
  return {
    start: clockMinutes(session.startTime ?? session.hoursGuide?.start),
    end: clockMinutes(session.endTime ?? session.hoursGuide?.end),
  };
}

// Calendar feeds store a 24-hour clock. Families read "1:00 PM".
function clock(time: string | null) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time ?? '');
  if (!match) return time;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function sessionHours(session: Hours): string {
  if (session.hoursGuide) return session.hoursGuide.note;
  const startTime = clock(session.startTime), endTime = clock(session.endTime);
  if (!startTime) return endTime ? `Ends at ${endTime}` : '';
  return endTime ? `${startTime} – ${endTime}` : startTime;
}

// Imported rate labels may repeat the session title and date verbatim.
export function sessionRateLabel(session: Pick<Camp['schedules'][number], 'label' | 'startDate'>, label: string) {
  const generated = session.label?.replace(/ \(ends .*$/, '') + ' · ' + session.startDate;
  if (label === session.label || label === generated) return '';
  // "Session 1A · Standard" under Session 1A is its Standard rate.
  const own = session.label?.trim() + ' · ';
  return session.label?.trim() && label.startsWith(own) ? label.slice(own.length) : label;
}

export function scheduleSummary(schedules: Camp['schedules']) {
  const hours = new Set(schedules.map(sessionHours));
  const first = schedules[0];
  return {
    hours: hours.size > 1 ? 'Hours vary by session' : first ? sessionHours(first) : '',
    earlyDropOff: schedules.every(s => s.earlyDropOff === first.earlyDropOff) ? first?.earlyDropOff ?? null : null,
    latePickup: schedules.every(s => s.latePickup === first.latePickup) ? first?.latePickup ?? null : null,
  };
}
