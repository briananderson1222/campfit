/**
 * Registration events: the dated steps of a listing's season (openings for
 * everyone or a priority group, closings, aid deadlines, lottery dates), as
 * staff read them on the provider's own page. Roadmap package C.
 *
 * No server imports: the staff form, the family timeline and the calendar
 * export run the same rules.
 *
 * Dates are civil dates in the provider's own IANA time zone, never the
 * family's browser zone. A date without a time stays date-only everywhere,
 * including calendar files. A wall time that a daylight-saving change makes
 * ambiguous or nonexistent cannot be published: staff review it.
 *
 * The listing's own opening and closing fields still show, as a general
 * event, until a reviewed event of the same kind replaces them. A passed
 * opening only says the date has arrived; whether enrollment is open comes
 * from the listing's registration status, never from a date.
 */
import { clockMinutes } from './ingestion/session-time';
import { communityTimeZone } from './communities';
import { addDays, currentPrepSeason, isCivilDate, prepLink } from './registration-prep';
import { inRolloutScope, rolloutShows, type Rollout } from './rollout';
import type { Camp } from './types';

export const EVENT_KINDS = ['OPENING', 'CLOSING', 'AID_DEADLINE', 'LOTTERY_APPLICATION', 'LOTTERY_RESULT'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type EventStatus = 'DRAFT' | 'PUBLISHED' | 'DISPUTED' | 'WITHDRAWN';
export type ReviewNote = 'time-ambiguous' | 'time-nonexistent' | 'conflict';
export const EVENT_AUDIENCE_MAX = 60;
export const EVENT_MAX_SESSIONS = 60;

/** Zones staff pick from first. Any valid region zone is accepted. */
export const COMMON_ZONES = ['America/Denver', 'America/Chicago', 'America/Phoenix', 'America/Los_Angeles', 'America/New_York'] as const;

/** A stored event, as staff see it. */
export type EventRecord = {
  id: string;
  campId: string;
  season: number;
  kind: EventKind;
  /** Who it is for, in the provider's words ("Members", "Austin residents"). Empty means everyone. */
  audience: string;
  localDate: string;
  /** 'HH:MM', 24-hour, in timeZone. Null: date only. */
  localTime: string | null;
  timeZone: string;
  /** UTC instant of localDate + localTime in timeZone. Null when date-only or not yet resolvable. */
  startsAt: string | null;
  allSessions: boolean;
  /** Linked sessions when not allSessions. */
  sessionIds: string[];
  status: EventStatus;
  reviewNote: ReviewNote | null;
  sourceUrl: string;
  officialUrl: string | null;
  revision: number;
  reviewedOn: string;
  reviewedBy: string;
  version: number;
};

export type EventListing = Pick<Camp, 'id' | 'communitySlug' | 'campType' | 'campTypes' | 'registrationSeason'>;

/** What a family's browser receives for one event. */
export type TimelineEvent = {
  /** Event ID, or legacy-open-<camp> / legacy-close-<camp> for the listing's own fields. */
  id: string;
  campId: string;
  kind: EventKind;
  audience: string;
  localDate: string;
  localTime: string | null;
  timeZone: string | null;
  startsAt: string | null;
  /** False while staff dispute it: show as unconfirmed, never send a timed reminder. */
  confirmed: boolean;
  /** From the listing's own registration fields, not a reviewed event. */
  legacy: boolean;
  /** The sessions it applies to, by label. Null: all sessions. */
  sessions: { id: string; label: string }[] | null;
  officialUrl: string | null;
  revision: number;
  /** Shown only because the viewer is staff. */
  preview: boolean;
  /** The viewer's reminder for this event, when they can ask for one. */
  remind?: boolean;
};

// ---- Time zones ----

export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The zone a listing's own opening time is in: its community's (Mountain for
 * Colorado and Albuquerque, Central for Austin). Unknown communities get
 * none, so their listed dates stay date-only.
 */
export function legacyTimeZone(communitySlug: string | null | undefined): string | null {
  return communityTimeZone(communitySlug);
}

const wallFormatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(ms: number, zone: string): string {
  let formatter = wallFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    wallFormatters.set(zone, formatter);
  }
  const part = Object.fromEntries(formatter.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

/** The civil date in this zone at this instant. */
export function civilToday(zone: string, now: Date = new Date()): string {
  return wallClock(now.getTime(), zone).slice(0, 10);
}

export type Instant = { ok: true; iso: string } | { ok: false; reason: 'time-ambiguous' | 'time-nonexistent' };

/**
 * The UTC instant of a wall time on a civil date in a zone. A time that
 * occurs twice (clocks go back) or never (clocks go forward) is not an
 * instant: staff must review it.
 */
export function zonedInstant(date: string, time: string, zone: string): Instant {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, h, mi);
  const target = `${date}T${time}`;
  const offsets = new Set<number>();
  for (const hours of [-36, -12, 0, 12, 36]) {
    const probe = naive + hours * 3600000;
    const [py, pm, pd, ph, pmi] = wallClock(probe, zone).split(/[-T:]/).map(Number);
    offsets.add(Date.UTC(py, pm - 1, pd, ph, pmi) - Math.floor(probe / 60000) * 60000);
  }
  const matches = [...new Set([...offsets].map((offset) => naive - offset))].filter((ms) => wallClock(ms, zone) === target);
  if (matches.length === 1) return { ok: true, iso: new Date(matches[0]).toISOString() };
  return { ok: false, reason: matches.length ? 'time-ambiguous' : 'time-nonexistent' };
}

/** A free-text listing time ("6:00 AM", "noon") as 'HH:MM', or null. */
export function clockText(value: string | null | undefined): string | null {
  const minutes = clockMinutes(value);
  return minutes === null ? null : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

// ---- Revisions and state ----

/** The schedule a family is told. A change here is a new revision; anything else is a copy edit. */
export function scheduleKey(e: Pick<EventRecord, 'kind' | 'audience' | 'localDate' | 'localTime' | 'timeZone' | 'allSessions' | 'sessionIds'>) {
  return JSON.stringify([e.kind, e.audience, e.localDate, e.localTime ?? '', e.timeZone, e.allSessions,
    e.allSessions ? [] : [...e.sessionIds].sort()]);
}

export type EventState = 'live' | 'disputed' | 'draft' | 'withdrawn' | 'scope' | 'ended' | 'later';

export const EVENT_STATE_LABELS: Record<EventState, string> = {
  live: 'Live',
  disputed: 'Unconfirmed',
  draft: 'Draft',
  withdrawn: 'Withdrawn',
  scope: 'Recheck · no current session',
  ended: 'Season ended',
  later: 'Later season',
};

export const EVENT_STATE_NOTES: Record<EventState, string> = {
  live: 'Shown wherever registration dates are switched on.',
  disputed: 'Shown as unconfirmed. No timed reminder is sent.',
  draft: 'Hidden until you publish it.',
  withdrawn: 'Hidden. Pending reminders were cancelled.',
  scope: 'Hidden. None of its sessions is current. It never moves to another session on its own.',
  ended: 'Hidden. The listing has moved on to a later season.',
  later: 'Hidden until this season is the listing’s current one.',
};

export const REVIEW_NOTES: Record<ReviewNote, string> = {
  'time-ambiguous': 'This time happens twice that day (clocks go back). Check the provider’s page and choose another time or leave it blank.',
  'time-nonexistent': 'This time does not exist that day (clocks go forward). Check the provider’s page and choose another time or leave it blank.',
  conflict: 'A reviewed session date differs from this camp-wide date. Check whether it still applies to every session.',
};

/** Why a stored event is or is not shown to families today. `liveSessions`: the listing's current, unarchived session IDs. */
export function eventState(
  record: Pick<EventRecord, 'status' | 'season' | 'allSessions' | 'sessionIds'>,
  listing: EventListing,
  liveSessions: ReadonlySet<string>,
  today: string,
): EventState {
  if (record.status === 'WITHDRAWN') return 'withdrawn';
  if (record.status === 'DRAFT') return 'draft';
  const season = currentPrepSeason({ ...listing, websiteUrl: '' }, today);
  if (record.season < season) return 'ended';
  if (record.season > season) return 'later';
  if (!record.allSessions && !record.sessionIds.some((id) => liveSessions.has(id))) return 'scope';
  return record.status === 'DISPUTED' ? 'disputed' : 'live';
}

// ---- The family timeline ----

type LegacyCamp = EventListing & Pick<Camp, 'registrationOpenDate' | 'registrationOpenTime'> & {
  registrationCloseDate?: string | null;
  schedules: { id: string; label: string }[];
};

/**
 * Every event a family should see for one listing, date order. Reviewed
 * events in state live or disputed, plus the listing's own opening and
 * closing fields as general events unless a reviewed event replaces them.
 * `camp` is the public projection, so its fields and sessions are already
 * what a family may see.
 */
export function buildTimeline(
  camp: LegacyCamp,
  events: EventRecord[],
  today: string,
  opts: { preview?: boolean; reminders?: ReadonlySet<string> | null } = {},
): TimelineEvent[] {
  const live = new Set(camp.schedules.map((s) => s.id));
  const labels = new Map(camp.schedules.map((s) => [s.id, s.label]));
  const shown = events.filter((e) => ['live', 'disputed'].includes(eventState(e, camp, live, today)));
  const out: TimelineEvent[] = shown.map((e) => ({
    id: e.id, campId: camp.id, kind: e.kind, audience: e.audience, localDate: e.localDate,
    localTime: e.localTime, timeZone: e.timeZone, startsAt: e.startsAt, confirmed: e.status === 'PUBLISHED',
    legacy: false,
    sessions: e.allSessions ? null : e.sessionIds.filter((id) => live.has(id)).map((id) => ({ id, label: labels.get(id) ?? '' })),
    officialUrl: e.officialUrl, revision: e.revision, preview: Boolean(opts.preview),
    ...(opts.reminders ? { remind: opts.reminders.has(e.id) } : {}),
  }));
  const zone = legacyTimeZone(camp.communitySlug);
  // Only a reviewed general, all-sessions event of the same kind replaces the
  // listing's field. A priority-group or single-session event sits beside it.
  const replaced = (kind: EventKind) => shown.some((e) => e.kind === kind && e.audience === '' && e.allSessions);
  const legacy = (kind: EventKind, date: string | null | undefined, clock: string | null) => {
    if (!date || date < today || replaced(kind)) return;
    const time = zone ? clock : null;
    const instant = time && zone ? zonedInstant(date, time, zone) : null;
    out.push({
      id: `legacy-${kind === 'OPENING' ? 'open' : 'close'}-${camp.id}`, campId: camp.id, kind, audience: '', localDate: date,
      localTime: instant?.ok ? time : null, timeZone: zone, startsAt: instant?.ok ? instant.iso : null,
      confirmed: true, legacy: true, sessions: null, officialUrl: null, revision: 0, preview: Boolean(opts.preview),
    });
  };
  legacy('OPENING', camp.registrationOpenDate, clockText(camp.registrationOpenTime));
  legacy('CLOSING', camp.registrationCloseDate, null);
  return out.sort(compareEvents);
}

export function compareEvents(a: Pick<TimelineEvent, 'localDate' | 'startsAt' | 'kind' | 'audience'>, b: typeof a) {
  return a.localDate.localeCompare(b.localDate)
    || (a.startsAt ?? '\uffff').localeCompare(b.startsAt ?? '\uffff')
    || EVENT_KINDS.indexOf(a.kind) - EVENT_KINDS.indexOf(b.kind)
    || a.audience.localeCompare(b.audience);
}

export type EventPhase = 'upcoming' | 'today' | 'passed';

/** Where an event stands now, in its own zone (the listing's zone for legacy, else Denver). */
export function eventPhase(e: Pick<TimelineEvent, 'localDate' | 'startsAt' | 'timeZone'>, now: Date = new Date()): EventPhase {
  if (e.startsAt) return Date.parse(e.startsAt) <= now.getTime() ? 'passed' : e.localDate === civilToday(e.timeZone ?? 'America/Denver', now) ? 'today' : 'upcoming';
  const today = civilToday(e.timeZone ?? 'America/Denver', now);
  return e.localDate < today ? 'passed' : e.localDate === today ? 'today' : 'upcoming';
}

/** The first event still ahead: the family's next action. */
export function nextEvent<T extends Pick<TimelineEvent, 'localDate' | 'startsAt' | 'timeZone'>>(events: T[], now: Date = new Date()): T | null {
  return events.find((e) => eventPhase(e, now) !== 'passed') ?? null;
}

/**
 * The listing's opening fields to show beside a timeline, so a status pill
 * or summary never contradicts it. Without a timeline: the listing's own
 * fields. With one: its general, all-sessions opening (the listing's field
 * when that is what it shows), or none when that opening is unconfirmed,
 * passed or absent. A time is kept only in the listing's own community
 * zone, the one its MT or CT label names.
 */
/**
 * The nearest dates to list, and the rest for a disclosure: up to `limit`
 * dates still ahead, or the latest passed one when none is ahead. Date order
 * is kept in both parts.
 */
export function splitTimeline<T extends Pick<TimelineEvent, 'localDate' | 'startsAt' | 'timeZone'>>(
  events: T[], limit = 3, now: Date = new Date(),
): { shown: T[]; more: T[] } {
  const ahead = events.filter((e) => eventPhase(e, now) !== 'passed');
  const shown = ahead.length ? ahead.slice(0, limit) : events.slice(-1);
  return { shown, more: events.filter((e) => !shown.includes(e)) };
}

export function shownOpening<T extends { registrationOpenDate: string | null; registrationOpenTime: string | null; communitySlug?: string | null }>(
  camp: T,
  events: TimelineEvent[] | undefined,
  now: Date = new Date(),
): Pick<T, 'registrationOpenDate' | 'registrationOpenTime'> {
  if (!events) return { registrationOpenDate: camp.registrationOpenDate, registrationOpenTime: camp.registrationOpenTime };
  const general = events.find((e) => e.kind === 'OPENING' && !e.audience && e.sessions === null);
  if (general?.legacy) return { registrationOpenDate: camp.registrationOpenDate, registrationOpenTime: camp.registrationOpenTime };
  if (!general || !general.confirmed || eventPhase(general, now) === 'passed') return { registrationOpenDate: null, registrationOpenTime: null };
  const [h, m] = (general.localTime ?? '').split(':').map(Number);
  // The pill labels a time with the listing's zone (formatRegistrationDate), so keep one only in that zone.
  const zone = 'communitySlug' in camp ? legacyTimeZone(camp.communitySlug) : 'America/Denver';
  const time = general.localTime && general.startsAt && zone && general.timeZone === zone
    ? `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : null;
  return { registrationOpenDate: general.localDate, registrationOpenTime: time };
}

// ---- Staff input ----

export type EventInput = {
  season: number;
  kind: EventKind;
  audience: string;
  localDate: string;
  localTime: string | null;
  timeZone: string;
  allSessions: boolean;
  sessionIds: string[];
  sourceUrl: string;
  officialUrl: string | null;
};

/** The instant an input resolves to, or why it cannot be published yet. */
export function inputInstant(input: Pick<EventInput, 'localDate' | 'localTime' | 'timeZone'>): { startsAt: string | null; note: ReviewNote | null } {
  if (!input.localTime) return { startsAt: null, note: null };
  const instant = zonedInstant(input.localDate, input.localTime, input.timeZone);
  return instant.ok ? { startsAt: instant.iso, note: null } : { startsAt: null, note: instant.reason };
}

/** What staff entered, checked. Returns a message naming the first problem. */
export function parseEventInput(
  body: unknown,
  opts: { seasons: number[]; sessionIds: ReadonlySet<string> },
): { value: EventInput } | { error: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const season = typeof input.season === 'string' && /^\d{4}$/.test(input.season) ? Number(input.season) : input.season;
  if (typeof season !== 'number' || !opts.seasons.includes(season)) return { error: 'Choose last, this or next season.' };
  if (!EVENT_KINDS.includes(input.kind as EventKind)) return { error: 'Choose what kind of date this is.' };
  const audience = typeof input.audience === 'string' ? input.audience.replace(/\s+/g, ' ').trim() : input.audience == null ? '' : null;
  if (audience === null || audience.length > EVENT_AUDIENCE_MAX) return { error: `Name the group in ${EVENT_AUDIENCE_MAX} characters or fewer, or leave it blank for everyone.` };
  if (!isCivilDate(input.localDate)) return { error: 'Choose the date.' };
  if (input.localDate < `${season - 1}-01-01` || input.localDate > `${season}-12-31`) return { error: 'The date must fall in or just before that season.' };
  const localTime = input.localTime == null || input.localTime === '' ? null : input.localTime;
  if (localTime !== null && (typeof localTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime)))
    return { error: 'Enter the time as hours and minutes, or leave it blank when the page gives none.' };
  if (!isTimeZone(input.timeZone)) return { error: 'Choose the provider’s time zone.' };
  const allSessions = input.allSessions === true;
  const raw = Array.isArray(input.sessionIds) ? input.sessionIds : [];
  const sessionIds = [...new Set(raw.filter((id): id is string => typeof id === 'string'))];
  if (!allSessions) {
    if (!sessionIds.length) return { error: 'Choose the sessions this date applies to, or All sessions.' };
    if (sessionIds.length > EVENT_MAX_SESSIONS || sessionIds.some((id) => !opts.sessionIds.has(id)))
      return { error: 'Choose current sessions of this listing only.' };
  }
  const sourceUrl = prepLink(input.sourceUrl);
  if (!sourceUrl) return { error: 'Add the provider page you checked, as a full http or https address.' };
  const officialUrl = prepLink(input.officialUrl);
  if (officialUrl === undefined) return { error: 'The registration link must be a full http or https address.' };
  return {
    value: {
      season, kind: input.kind as EventKind, audience, localDate: input.localDate, localTime: localTime as string | null,
      timeZone: input.timeZone, allSessions, sessionIds: allSessions ? [] : sessionIds, sourceUrl, officialUrl,
    },
  };
}

// ---- Reminders ----

/**
 * Whether the reminder sender may email this account about this listing.
 * Unlike the display switch, staff get nothing automatically: in `staff`
 * mode only the accounts in CAMPFIT_REGISTRATION_REMINDERS_ACCOUNTS do, so a
 * pilot never emails anyone who was not named.
 */
export function remindersReach(rollout: Rollout, userId: string | null, listing: { id: string; communitySlug: string }): boolean {
  if (rollout.mode === 'off' || !userId) return false;
  if (rollout.mode === 'staff' && !rollout.accounts.has(userId)) return false;
  return inRolloutScope(rollout, listing);
}

/**
 * Whether reminders may reach this account on this listing: both switches
 * must include them. The date must be one this account would see as a
 * family (staff preview does not count), and the reminder switch must name
 * them. Used when offering, planning, rechecking and assigning a sender.
 */
export function reminderAudience(
  events: Rollout, reminders: Rollout, userId: string | null, listing: { id: string; communitySlug: string },
): boolean {
  return Boolean(userId) && remindersReach(reminders, userId, listing) && rolloutShows(events, { staff: false, userId }, listing);
}


export type Lead = 'WEEK' | 'DAY';
export const LEADS: Lead[] = ['WEEK', 'DAY'];

/**
 * Whether a reminder at this lead time is due on `today` (the event's own
 * civil date). The job runs once a day, so it promises advance notice only:
 * a week reminder any day from seven to two days before, a day reminder the
 * day before. Nothing is ever sent on or after the date.
 */
export function reminderDue(lead: Lead, localDate: string, today: string): boolean {
  if (lead === 'DAY') return today === addDays(localDate, -1);
  return today >= addDays(localDate, -7) && today <= addDays(localDate, -2);
}

/** Whether a batched reminder is still worth sending on a retry: before its date, and a week reminder not later than the day before. */
export function reminderStillUseful(lead: Lead | 'FIX', localDate: string, today: string): boolean {
  if (lead === 'WEEK') return today <= addDays(localDate, -1);
  return today <= localDate;
}

// ---- Calendar files ----

function icsText(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n');
}

const ICS_KIND: Record<EventKind, string> = {
  OPENING: 'Registration opens',
  CLOSING: 'Registration closes',
  AID_DEADLINE: 'Financial aid deadline',
  LOTTERY_APPLICATION: 'Lottery application due',
  LOTTERY_RESULT: 'Lottery results',
};

/**
 * One calendar entry. The UID is the event's own ID, so a rescheduled event
 * replaces the earlier entry on re-import; the listing's opening field keeps
 * the UID the export always used. Date-only events are all-day; timed ones
 * are UTC instants. The description says the file is a snapshot.
 */
export function eventIcsLines(
  e: TimelineEvent,
  opts: { campName: string; detailsUrl: string; stamp: Date; snapshotDay: string },
): string[] {
  const uid = e.legacy
    ? (e.kind === 'OPENING' ? `registration-${e.campId}@camp.fit` : `registration-close-${e.campId}@camp.fit`)
    : `registration-event-${e.id}@camp.fit`;
  const day = e.localDate.replaceAll('-', '');
  const start = e.startsAt
    ? [`DTSTART:${e.startsAt.replace(/[-:]/g, '').slice(0, 15)}Z`]
    : [`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${addDays(e.localDate, 1).replaceAll('-', '')}`];
  const title = [e.confirmed ? null : 'Unconfirmed', ICS_KIND[e.kind] + (e.audience ? ` (${e.audience})` : ''), opts.campName]
    .filter(Boolean).join(' · ');
  const scope = e.sessions ? `Sessions: ${e.sessions.map((s) => s.label).join(', ')}` : null;
  const description = [
    scope,
    e.confirmed ? null : 'This date is being rechecked. Confirm it with the provider.',
    `Snapshot from ${opts.snapshotDay}. This file does not update; download it again after changes.`,
    'Confirm dates and availability with the provider.',
    e.officialUrl ? `Provider: ${e.officialUrl}` : null,
    `Details: ${opts.detailsUrl}`,
  ].filter(Boolean).join('\n');
  return [
    'BEGIN:VEVENT', `UID:${icsText(uid)}`, `SEQUENCE:${Math.max(0, e.revision)}`,
    `DTSTAMP:${opts.stamp.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`, ...start,
    `SUMMARY:${icsText(title)}`, `DESCRIPTION:${icsText(description)}`, 'TRANSP:TRANSPARENT',
    ...(e.confirmed ? ['BEGIN:VALARM', 'ACTION:DISPLAY', e.startsAt ? 'TRIGGER:-PT30M' : 'TRIGGER:-PT12H',
      `DESCRIPTION:${icsText(ICS_KIND[e.kind])}`, 'END:VALARM'] : []),
    'END:VEVENT',
  ];
}

// ---- Words, English and Spanish ----

export type EventLang = 'en' | 'es';

export const EVENT_COPY = {
  en: {
    heading: 'Registration dates',
    kinds: { OPENING: 'Registration opens', CLOSING: 'Registration closes', AID_DEADLINE: 'Aid deadline', LOTTERY_APPLICATION: 'Lottery entry due', LOTTERY_RESULT: 'Lottery results' },
    everyone: 'Everyone',
    allSessions: 'All sessions',
    sessions: (n: number) => `${n} sessions`,
    next: 'Next',
    today: 'Today',
    tomorrow: 'Tomorrow',
    inDays: (n: number) => `In ${n} days`,
    arrived: 'Date arrived · check with the provider',
    passed: 'Passed',
    unconfirmed: 'Unconfirmed',
    unconfirmedNote: 'Being rechecked. No reminder until confirmed.',
    preview: 'Staff preview',
    provider: 'Provider page',
    calendar: 'Add to calendar',
    calendarNote: 'Calendar files are a snapshot. Download again after a change.',
    remind: 'Remind me',
    reminding: 'Reminder on',
    remindLabel: (what: string) => `Email me a week and a day before: ${what}`,
    remindFailed: 'Could not change the reminder. Try again.',
    noneAhead: 'No upcoming dates',
    more: (n: number) => (n === 1 ? '1 more date' : `${n} more dates`),
    from: 'Listed date',
  },
  es: {
    heading: 'Fechas de inscripción',
    kinds: { OPENING: 'Abre la inscripción', CLOSING: 'Cierra la inscripción', AID_DEADLINE: 'Fecha límite de ayuda', LOTTERY_APPLICATION: 'Fecha límite del sorteo', LOTTERY_RESULT: 'Resultados del sorteo' },
    everyone: 'Todos',
    allSessions: 'Todas las sesiones',
    sessions: (n: number) => `${n} sesiones`,
    next: 'Próximo',
    today: 'Hoy',
    tomorrow: 'Mañana',
    inDays: (n: number) => `En ${n} días`,
    arrived: 'Llegó la fecha · confirma con el proveedor',
    passed: 'Pasó',
    unconfirmed: 'Sin confirmar',
    unconfirmedNote: 'En revisión. Sin recordatorio hasta confirmarse.',
    preview: 'Vista previa del equipo',
    provider: 'Página del proveedor',
    calendar: 'Añadir al calendario',
    calendarNote: 'El archivo de calendario es una copia fija. Descárgalo de nuevo si algo cambia.',
    remind: 'Recordarme',
    reminding: 'Recordatorio activo',
    remindLabel: (what: string) => `Envíame un correo una semana y un día antes: ${what}`,
    remindFailed: 'No se pudo cambiar el recordatorio. Inténtalo de nuevo.',
    noneAhead: 'No hay fechas próximas',
    more: (n: number) => (n === 1 ? '1 fecha más' : `${n} fechas más`),
    from: 'Fecha del listado',
  },
} as const;

const LOCALE: Record<EventLang, string> = { en: 'en-US', es: 'es-US' };

/** "Mon, Feb 1": the civil date itself, never shifted by the viewer's zone. */
export function formatEventDay(date: string, lang: EventLang = 'en', withYear = false): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(LOCALE[lang], {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}),
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/** "9:00 AM MST": the provider's wall time and zone, or null when date-only. */
export function formatEventTime(e: Pick<TimelineEvent, 'localTime' | 'startsAt' | 'timeZone'>, lang: EventLang = 'en'): string | null {
  if (!e.localTime || !e.startsAt || !e.timeZone) return null;
  const parts = new Intl.DateTimeFormat(LOCALE[lang], {
    timeZone: e.timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).formatToParts(new Date(e.startsAt));
  return parts.map((p) => p.value).join('').replace(/\s+/g, ' ').trim();
}

/** "Opens · Members": the kind and, for a priority group, who it is for. */
export function eventTitle(e: Pick<TimelineEvent, 'kind' | 'audience'>, lang: EventLang = 'en'): string {
  const kind = EVENT_COPY[lang].kinds[e.kind];
  return e.audience ? `${kind} · ${e.audience}` : kind;
}

/** Countdown words for an event still ahead. */
export function eventCountdown(e: Pick<TimelineEvent, 'localDate' | 'timeZone'>, lang: EventLang = 'en', now: Date = new Date()): string {
  const copy = EVENT_COPY[lang];
  const today = civilToday(e.timeZone ?? 'America/Denver', now);
  const days = Math.round((Date.parse(e.localDate) - Date.parse(today)) / 86400000);
  return days <= 0 ? copy.today : days === 1 ? copy.tomorrow : copy.inDays(days);
}
