/**
 * Household planning rules (roadmap I–K): which days each camper needs care,
 * what covers them, and what the parent should look at. Pure and client-safe:
 * no server imports, so the temporary (unsaved) planner runs in the browser
 * with the same rules the server applies to a saved one.
 *
 * Privacy shape: a camper is a generated ordinal ("Camper 1") with an optional
 * age or grade, a calendar reference and care hours. No names, birth dates,
 * schools or addresses. Nothing here flows into shared plans, invites,
 * public counts or email.
 *
 * Dates are local calendar dates (YYYY-MM-DD) in the calendar's own time zone;
 * times are minutes from local midnight.
 */
import { aftercareEnd } from './aftercare';
import { quoteBasket, type BasketItem, type CareQuote, type CareRequest, type CareRules, type Weekday } from './care-quote';
import { regularHours } from './public-availability';
import type { Camp, CampSchedule } from './types';

export const MAX_CAMPERS = 4;
export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const;
export const ALL_WEEKDAYS = 0b11111;
/** Two pickups this close together at different camps need two adults. */
export const PICKUP_WINDOW = 15;

// ── Types ────────────────────────────────────────────────────────────────

export type DayKind = 'CLOSED' | 'TEACHER_WORKDAY' | 'EARLY_DISMISSAL';
/** A reviewed school-day exception. `dismissal` is "HH:MM" (24 h), or null when the district gives no time. */
export type CalendarDay = { date: string; kind: DayKind; dismissal: string | null };

export type SchoolCalendar = {
  id: string;
  district: string;
  name: string;
  community: string;
  schoolYear: string;
  zone: string;
  timeZone: string;
  /** The summer this calendar leads into. */
  season: number;
  revision: number;
  status: 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN';
  /** First and last weekday of summer care, when the district publishes both. */
  summerStart: string | null;
  summerEnd: string | null;
  days: CalendarDay[];
  /** The exception list may be incomplete: say so wherever it is used. */
  partial: boolean;
  sourceUrl: string;
  reviewedOn: string;
};

export type CamperInput = {
  age: number | null;
  grade: number | null;
  calendar: string | null;
  /** Summer care dates the parent entered, used when no district calendar is chosen. */
  summerStart: string | null;
  summerEnd: string | null;
  dropOff: number;
  pickup: number;
  /** Bit 0 = Monday … bit 4 = Friday. */
  weekdays: number;
};
export type Camper = CamperInput & { id: string; ordinal: number };

export type OverrideKind = 'NEED' | 'NONE' | 'FAMILY' | 'TRAVEL';
export type CareOverride = { camper: string; date: string; kind: OverrideKind; start: number | null; end: number | null };

export type AssignmentStatus = 'PLANNED' | 'REGISTERED' | 'WAITLISTED' | 'BACKUP';
export const ASSIGNMENT_STATUSES: AssignmentStatus[] = ['PLANNED', 'REGISTERED', 'WAITLISTED', 'BACKUP'];
export type SessionSnapshot = { startDate: string; endDate: string; startTime: string | null; endTime: string | null };
export type Assignment = { camper: string; save: string; session: string; status: AssignmentStatus; seen: SessionSnapshot };

export type Household = {
  /** Null while the plan lives only on this page. */
  id: string | null;
  season: number;
  expiresOn: string | null;
  campers: Camper[];
  overrides: CareOverride[];
  assignments: Assignment[];
  pickupsResolved: string[];
};

/** A saved camp's session the parent can assign. Archived sessions are absent. */
export type PlanOption = {
  save: string;
  camp: Pick<Camp, 'id' | 'name' | 'campType' | 'ageGroups' | 'pricing'> & { address?: string | null };
  session: CampSchedule;
};

export type Interval = [number, number];

// ── Small date and time helpers ──────────────────────────────────────────

const DAY = 86400000;
export const isoDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(value + 'T00:00:00Z').toISOString().startsWith(value);
export const addDays = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
/** 0 = Monday … 6 = Sunday. */
export const weekdayIndex = (date: string) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
export const mondayOf = (date: string) => addDays(date, -weekdayIndex(date));
export const hhmm = (value: string | null | undefined): number | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
export const clock = (minutes: number) => {
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60;
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
};
/** Today's date where the calendar is, so an Austin family's day turns over on Central time. */
export function localDate(timeZone: string, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}
/** The last day a saved household is kept: the end of its summer. */
export const seasonExpiry = (season: number) => `${season}-09-30`;
/** Dates a season's plan may hold: the school year that leads into that summer, and the summer. */
export const inSeason = (date: string, season: number) => date >= `${season - 1}-07-01` && date <= seasonExpiry(season);

function* weekdaysBetween(start: string, end: string) {
  for (let d = start; d <= end; d = addDays(d, 1)) if (weekdayIndex(d) < 5) yield d;
}

/** Parts of `need` that none of `cover` reaches. */
export function uncovered(need: Interval, cover: Interval[]): Interval[] {
  let gaps: Interval[] = [need];
  for (const [s, e] of cover) {
    gaps = gaps.flatMap(([gs, ge]): Interval[] => {
      if (e <= gs || s >= ge) return [[gs, ge]];
      return [...(s > gs ? [[gs, s] as Interval] : []), ...(e < ge ? [[e, ge] as Interval] : [])];
    });
  }
  return gaps;
}

// ── Validation (shared by the API, the import script and the reducer) ────

const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const nullableInt = (v: unknown, min: number, max: number) => v === null || v === undefined || int(v, min, max);

export function parseCamper(raw: unknown, season: number): CamperInput | string {
  const c = (raw ?? {}) as Record<string, unknown>;
  if (!nullableInt(c.age, 2, 18)) return 'Choose an age from 2 to 18, or leave it blank.';
  if (!nullableInt(c.grade, -1, 12)) return 'Choose a grade, or leave it blank.';
  if (!int(c.dropOff, 0, 1439) || !int(c.pickup, 1, 1440) || (c.pickup as number) <= (c.dropOff as number))
    return 'Choose a pickup time after drop-off.';
  if (!int(c.weekdays, 1, ALL_WEEKDAYS)) return 'Choose at least one weekday.';
  const calendar = c.calendar === null || c.calendar === undefined || c.calendar === '' ? null : c.calendar;
  if (calendar !== null && (typeof calendar !== 'string' || calendar.length > 100)) return 'Choose a district calendar.';
  const start = c.summerStart ?? null, end = c.summerEnd ?? null;
  if ((start === null) !== (end === null)) return 'Enter both the first and last day of summer care.';
  if (start !== null && (!isoDate(start) || !isoDate(end) || (end as string) < start || !inSeason(start, season) || !inSeason(end as string, season)))
    return `Enter summer care dates in ${season}, the last on or after the first.`;
  return {
    age: (c.age as number | null | undefined) ?? null, grade: (c.grade as number | null | undefined) ?? null,
    calendar: calendar as string | null, summerStart: start as string | null, summerEnd: end as string | null,
    dropOff: c.dropOff as number, pickup: c.pickup as number, weekdays: c.weekdays as number,
  };
}

export type HouseholdAction =
  | { type: 'addCamper'; camper: CamperInput }
  | { type: 'updateCamper'; id: string; camper: CamperInput }
  | { type: 'removeCamper'; id: string }
  | { type: 'setOverride'; camper: string; date: string; kind: OverrideKind | null; start: number | null; end: number | null }
  | { type: 'assign'; camper: string; save: string; session: string; status: AssignmentStatus | null }
  | { type: 'keepMoved'; camper: string; save: string; session: string }
  | { type: 'useCalendar'; camper: string; calendar: string }
  | { type: 'resolvePickup'; date: string; resolved: boolean };

const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 100;

/** Check one action from the browser. Never trusts ownership: the repository checks that on every write. */
export function parseAction(raw: unknown, season: number): HouseholdAction | string {
  const a = (raw ?? {}) as Record<string, unknown>;
  switch (a.type) {
    case 'addCamper':
    case 'updateCamper': {
      if (a.type === 'updateCamper' && !id(a.id)) return 'Choose a camper.';
      const camper = parseCamper(a.camper, season);
      if (typeof camper === 'string') return camper;
      return a.type === 'addCamper' ? { type: 'addCamper', camper } : { type: 'updateCamper', id: a.id as string, camper };
    }
    case 'removeCamper':
      return id(a.id) ? { type: 'removeCamper', id: a.id as string } : 'Choose a camper.';
    case 'setOverride': {
      if (!id(a.camper) || !isoDate(a.date) || !inSeason(a.date, season)) return 'Choose a day in this season.';
      const kind = a.kind ?? null;
      if (kind !== null && !['NEED', 'NONE', 'FAMILY', 'TRAVEL'].includes(kind as string)) return 'Choose what this day needs.';
      const start = a.start ?? null, end = a.end ?? null;
      if ((start === null) !== (end === null) || (start !== null && (!int(start, 0, 1439) || !int(end, 1, 1440) || (end as number) <= (start as number))))
        return 'Choose an end time after the start.';
      if (kind !== 'NEED' && start !== null) return 'Only a day that needs care takes hours.';
      return { type: 'setOverride', camper: a.camper as string, date: a.date, kind: kind as OverrideKind | null, start: start as number | null, end: end as number | null };
    }
    case 'assign': {
      if (!id(a.camper) || !id(a.save) || !id(a.session)) return 'Choose a camper and a saved session.';
      const status = a.status ?? null;
      if (status !== null && !ASSIGNMENT_STATUSES.includes(status as AssignmentStatus)) return 'Choose planned, registered, waitlisted or backup.';
      return { type: 'assign', camper: a.camper as string, save: a.save as string, session: a.session as string, status: status as AssignmentStatus | null };
    }
    case 'keepMoved':
      return id(a.camper) && id(a.save) && id(a.session)
        ? { type: 'keepMoved', camper: a.camper as string, save: a.save as string, session: a.session as string } : 'Choose a session.';
    case 'useCalendar':
      return id(a.camper) && id(a.calendar) ? { type: 'useCalendar', camper: a.camper as string, calendar: a.calendar as string } : 'Choose a calendar.';
    case 'resolvePickup':
      return isoDate(a.date) && inSeason(a.date, season) && typeof a.resolved === 'boolean'
        ? { type: 'resolvePickup', date: a.date, resolved: a.resolved } : 'Choose a day.';
    default:
      return 'Unknown change.';
  }
}

/** A reviewed calendar file for the import script. Rejects anything it cannot read exactly. */
export function parseCalendarFile(raw: unknown): Omit<SchoolCalendar, 'id' | 'revision' | 'status'> | string {
  const c = (raw ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length >= 2 && v.length <= max;
  if (typeof c.district !== 'string' || !/^[a-z0-9-]{2,60}$/.test(c.district)) return 'district: lowercase letters, digits and dashes.';
  if (!text(c.name, 120)) return 'name: the district name families know.';
  if (typeof c.community !== 'string' || !/^[a-z0-9-]{2,60}$/.test(c.community)) return 'community: a community slug.';
  if (typeof c.schoolYear !== 'string' || !/^\d{4}-\d{2}$/.test(c.schoolYear)) return 'schoolYear: like 2026-27.';
  const first = Number(c.schoolYear.slice(0, 4));
  if (Number(c.schoolYear.slice(5)) !== (first + 1) % 100) return 'schoolYear: two consecutive years.';
  const season = first + 1;
  if (typeof c.timeZone !== 'string') return 'timeZone: an IANA zone such as America/Denver.';
  try { new Intl.DateTimeFormat('en-US', { timeZone: c.timeZone }); } catch { return 'timeZone: an IANA zone such as America/Denver.'; }
  if (typeof c.sourceUrl !== 'string' || !/^https:\/\/[^\s]+$/.test(c.sourceUrl) || c.sourceUrl.length > 2000) return 'sourceUrl: the district page you checked (https).';
  if (!isoDate(c.reviewedOn)) return 'reviewedOn: the date you checked the source.';
  const zone = c.zone === undefined || c.zone === null ? '' : c.zone;
  if (typeof zone !== 'string' || zone.length > 60) return 'zone: optional, short.';
  const start = c.summerStart ?? null, end = c.summerEnd ?? null;
  if ((start === null) !== (end === null)) return 'summerStart and summerEnd: both, or neither when the district has not published them.';
  if (start !== null && (!isoDate(start) || !isoDate(end) || (end as string) < start || !(start as string).startsWith(String(season)) || !(end as string).startsWith(String(season))))
    return `summerStart and summerEnd: dates in ${season}, the last on or after the first.`;
  if (c.partial !== true && c.partial !== false) return 'partial: true unless every closure, workday and early dismissal for the year is listed.';
  if (!Array.isArray(c.days) || c.days.length > 80) return 'days: a list of at most 80 exceptions.';
  const days: CalendarDay[] = [];
  for (const [i, raw] of c.days.entries()) {
    const d = (raw ?? {}) as Record<string, unknown>;
    if (!isoDate(d.date) || !inSeason(d.date, season)) return `days[${i}].date: a date in the ${c.schoolYear} school year or that summer.`;
    if (!['CLOSED', 'TEACHER_WORKDAY', 'EARLY_DISMISSAL'].includes(d.kind as string)) return `days[${i}].kind: CLOSED, TEACHER_WORKDAY or EARLY_DISMISSAL.`;
    const dismissal = d.dismissal ?? null;
    if (dismissal !== null && (d.kind !== 'EARLY_DISMISSAL' || hhmm(dismissal as string) === null)) return `days[${i}].dismissal: "HH:MM" on an early dismissal only.`;
    if (days.some((x) => x.date === d.date)) return `days[${i}].date: listed twice.`;
    days.push({ date: d.date, kind: d.kind as DayKind, dismissal: dismissal as string | null });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  return {
    district: c.district, name: (c.name as string).trim(), community: c.community, schoolYear: c.schoolYear, zone, timeZone: c.timeZone,
    season, summerStart: start as string | null, summerEnd: end as string | null, days, partial: c.partial as boolean,
    sourceUrl: c.sourceUrl, reviewedOn: c.reviewedOn,
  };
}

// ── I · Required care ────────────────────────────────────────────────────

export type NeedSource = 'summer' | 'closed' | 'workday' | 'early' | 'manual';
export type Need = {
  date: string;
  /** Null start: the district gives an early dismissal without a time. */
  window: { start: number | null; end: number } | null;
  outside: 'FAMILY' | 'TRAVEL' | null;
  source: NeedSource;
};

/** The days one camper needs care, from the district calendar (or the parent's own dates) plus the parent's overrides. */
export function requiredCare(camper: Camper, calendar: SchoolCalendar | null, overrides: CareOverride[]): Map<string, Need> {
  const needs = new Map<string, Need>();
  const on = (date: string) => (camper.weekdays >> weekdayIndex(date)) & 1;
  const full = { start: camper.dropOff, end: camper.pickup };
  const [start, end] = calendar ? [calendar.summerStart, calendar.summerEnd] : [camper.summerStart, camper.summerEnd];
  if (start && end) for (const date of weekdaysBetween(start, end)) if (on(date)) needs.set(date, { date, window: full, outside: null, source: 'summer' });
  for (const day of calendar?.days ?? []) {
    if (weekdayIndex(day.date) > 4 || !on(day.date)) continue;
    if (day.kind !== 'EARLY_DISMISSAL') {
      needs.set(day.date, { date: day.date, window: full, outside: null, source: day.kind === 'CLOSED' ? 'closed' : 'workday' });
      continue;
    }
    const dismissal = hhmm(day.dismissal);
    // Only the afternoon after school lets out, and only what the parent asked for.
    if (dismissal !== null && dismissal >= camper.pickup) continue;
    needs.set(day.date, { date: day.date, window: { start: dismissal === null ? null : Math.max(dismissal, camper.dropOff), end: camper.pickup }, outside: null, source: 'early' });
  }
  for (const o of overrides) {
    if (o.camper !== camper.id) continue;
    if (o.kind === 'NONE') needs.delete(o.date);
    else if (o.kind === 'NEED') needs.set(o.date, { date: o.date, window: { start: o.start ?? camper.dropOff, end: o.end ?? camper.pickup }, outside: null, source: 'manual' });
    else needs.set(o.date, { ...(needs.get(o.date) ?? { date: o.date, window: null, source: 'manual' }), outside: o.kind });
  }
  return needs;
}

/** Dates whose required care differs between two calendar revisions, after the parent's overrides. */
export function changedDates(camper: Camper, from: SchoolCalendar, to: SchoolCalendar, overrides: CareOverride[]): string[] {
  const a = requiredCare(camper, from, overrides), b = requiredCare(camper, to, overrides);
  const key = (n?: Need) => (n ? JSON.stringify([n.window, n.outside]) : '');
  return [...new Set([...a.keys(), ...b.keys()])].filter((d) => key(a.get(d)) !== key(b.get(d))).sort();
}

// ── K · Coverage ─────────────────────────────────────────────────────────

export type Eligibility = 'yes' | 'no' | 'unknown';

/** Session-specific ages or grades win over the camp's. A camper with no age or grade is unknown, never assumed. */
export function eligibility(camper: Pick<Camper, 'age' | 'grade'>, option: Pick<PlanOption, 'camp' | 'session'>): Eligibility {
  const s = option.session;
  const sessionGrades = s.minGrade != null || s.maxGrade != null, sessionAges = s.minAge != null || s.maxAge != null;
  const check = (gradeRule: boolean, ageRule: boolean, g: { minGrade?: number | null; maxGrade?: number | null; minAge?: number | null; maxAge?: number | null }): Eligibility => {
    const results: Eligibility[] = [];
    if (gradeRule) results.push(camper.grade === null ? 'unknown' : (g.minGrade ?? -1) <= camper.grade && camper.grade <= (g.maxGrade ?? 20) ? 'yes' : 'no');
    if (ageRule) results.push(camper.age === null ? 'unknown' : (g.minAge ?? 0) <= camper.age && camper.age <= (g.maxAge ?? 100) ? 'yes' : 'no');
    if (results.includes('yes')) return 'yes';
    return results.includes('unknown') || !results.length ? 'unknown' : 'no';
  };
  if (sessionGrades || sessionAges) return check(sessionGrades, sessionAges, s);
  const groups = option.camp.ageGroups ?? [];
  if (!groups.length) return 'unknown';
  const each = groups.map((g) => check(g.minGrade != null || g.maxGrade != null, g.minAge != null || g.maxAge != null, g));
  return each.includes('yes') ? 'yes' : each.includes('unknown') ? 'unknown' : 'no';
}

export const snapshot = (s: Pick<CampSchedule, 'startDate' | 'endDate' | 'startTime' | 'endTime'>): SessionSnapshot => ({
  startDate: s.startDate, endDate: s.endDate || s.startDate, startTime: s.startTime ?? null, endTime: s.endTime ?? null,
});
const sameSnapshot = (a: SessionSnapshot, b: SessionSnapshot) =>
  a.startDate === b.startDate && a.endDate === b.endDate && a.startTime === b.startTime && a.endTime === b.endTime;

export type Placement = {
  assignment: Assignment;
  option: PlanOption;
  /** Null when the session's hours are not listed. */
  hours: Interval | null;
  moved: boolean;
  eligible: Eligibility;
  /**
   * Hours the shared quote says this session covers on a date, for a camp
   * with a reviewed care sheet: `all` with chosen care, `confirmed` without
   * care that needs its own enrollment. 'unknown': hours not listed.
   * Undefined: no reviewed sheet, so only the regular hours count.
   */
  care?: (date: string) => { all: Interval[]; confirmed: Interval[] } | 'unknown' | undefined;
};

export type CellStatus = 'none' | 'outside' | 'covered' | 'planned' | 'partial' | 'gap' | 'check';
/** Why a day says check instead of covered or gap. */
export type CheckReason = 'dismissal' | 'hours' | 'moved' | 'eligibility';
export type Cell = {
  camper: Camper;
  date: string;
  need: Need | null;
  status: CellStatus;
  confirmed: Placement[];
  planned: Placement[];
  backups: Placement[];
  waitlisted: Placement[];
  /** Times still uncovered, counting planned sessions. */
  gaps: Interval[];
  /** Two sessions this camper attends may overlap on this day. */
  overlap: boolean;
  /** A listed aftercare time may close the last gap; fees are unknown. */
  aftercare: boolean;
  check: CheckReason[];
};

export type PickupConflict = { date: string; campers: number[]; time: number };
export type Day = { date: string; cells: Cell[]; pickup: PickupConflict | null; resolved: boolean };
export type Week = { start: string; days: Day[] };

export type Review =
  | { kind: 'moved'; camper: number; camperId: string; save: string; session: string; name: string; from: SessionSnapshot; to: SessionSnapshot }
  | { kind: 'withdrawn'; camper: number; camperId: string; save: string; session: string; name: string }
  | { kind: 'calendar'; camper: number; camperId: string; name: string; to: string; changed: string[] }
  | { kind: 'eligibility'; camper: number; camperId: string; save: string; session: string; name: string };

export type Cost = {
  /** Known cents for registered sessions, from the shared quote (lib/care-quote.ts). */
  confirmed: number;
  /** Known cents for planned and registered sessions together. */
  planned: number;
  /** Deposits owed at signup on planned and registered sessions. */
  dueAtSignup: number;
  /** Assignments with no applicable price. */
  unpriced: number;
  /** Assignments whose quote is not complete (unknown fees, unreviewed care, a question to answer). */
  incomplete: number;
  /** Every planned and registered quote complete: only then is the total a total. */
  complete: boolean;
};

/** Reviewed care sheets by camp ID. A camp without one is quoted on tuition only and never complete. */
export type RulesByCamp = Record<string, CareRules | null | undefined>;

export type HouseholdView = {
  weeks: Week[];
  reviews: Review[];
  cost: Cost;
  totals: { gaps: number; partial: number; check: number; overlaps: number; pickups: number; covered: number; planned: number };
  /** Campers with no district and no dates of their own. */
  unset: number[];
  partialCalendars: SchoolCalendar[];
};

const covers = (s: CampSchedule, date: string) => s.startDate <= date && (s.endDate || s.startDate) >= date;
const knownHours = (s: CampSchedule): Interval | null => {
  const { start, end } = regularHours(s);
  return start !== null && end !== null && start < end ? [start, end] : null;
};
const sessionName = (o: PlanOption) => [o.camp.name, o.session.label !== o.camp.name && o.session.label].filter(Boolean).join(' · ');

/** A placement counts as coverage only when it has not moved and the camper is known to be eligible. */
const trusted = (p: Placement) => !p.moved && p.eligible === 'yes';

function cell(camper: Camper, date: string, need: Need | null, placements: Placement[]): Cell {
  const on = placements.filter((p) => covers(p.option.session, date));
  const confirmed = on.filter((p) => p.assignment.status === 'REGISTERED');
  const planned = on.filter((p) => p.assignment.status === 'PLANNED');
  const backups = on.filter((p) => p.assignment.status === 'BACKUP');
  const waitlisted = on.filter((p) => p.assignment.status === 'WAITLISTED');
  const attending = [...confirmed, ...planned];
  const overlap = attending.some((a, i) => attending.slice(0, i).some((b) =>
    !a.hours || !b.hours || (a.hours[0] < b.hours[1] && b.hours[0] < a.hours[1])));
  const base = { camper, date, need, confirmed, planned, backups, waitlisted, overlap, aftercare: false, gaps: [] as Interval[], check: [] as CheckReason[] };
  if (need?.outside) return { ...base, status: 'outside' };
  if (!need?.window) return { ...base, status: 'none' };
  if (need.window.start === null) return { ...base, status: 'check', check: ['dismissal'] };
  const want: Interval = [need.window.start, need.window.end];
  // Hours one placement gives today. A reviewed closed day gives none. Null: not listed.
  const give = (p: Placement, confirmedOnly: boolean): Interval[] | null => {
    const care = p.care?.(date);
    if (care === 'unknown') return null;
    if (care) return confirmedOnly ? care.confirmed : care.all;
    return p.hours ? [p.hours] : null;
  };
  const from = (list: Placement[], confirmedOnly: boolean) => list.filter(trusted).flatMap((p) => give(p, confirmedOnly) ?? []);
  if (!uncovered(want, from(confirmed, true)).length) return { ...base, status: 'covered' };
  const gaps = uncovered(want, [...from(confirmed, false), ...from(planned, false)]);
  if (!gaps.length) return { ...base, status: 'planned' };
  // Anything unresolved on this day might close the gap: say check, never covered.
  const check = [...new Set(attending.flatMap((p): CheckReason[] => [
    ...(p.moved ? ['moved' as const] : []),
    ...(p.eligible !== 'yes' ? ['eligibility' as const] : []),
    ...(give(p, false) === null ? ['hours' as const] : []),
  ]))];
  const last = gaps.at(-1)!;
  const aftercare = attending.some((p) => {
    const end = aftercareEnd(p.option.session);
    const until = end ? regularHours({ startTime: null, endTime: end }).end : null;
    return until !== null && p.hours !== null && p.hours[1] <= last[0] && until >= last[1];
  });
  const some = gaps.reduce((n, [s, e]) => n + e - s, 0) < want[1] - want[0];
  return { ...base, gaps, aftercare, check, status: check.length ? 'check' : some ? 'partial' : 'gap' };
}

/**
 * Everything the grid shows. `calendars` holds every calendar a camper
 * refers to plus the current published ones; `today` maps a time zone to its
 * local date (tests pass a fixed date).
 */
export function householdView(
  household: Household,
  calendars: SchoolCalendar[],
  options: PlanOption[],
  { today, rules = {} }: { today: (timeZone: string) => string; rules?: RulesByCamp },
): HouseholdView {
  const byId = new Map(calendars.map((c) => [c.id, c]));
  const optionKey = (save: string, session: string) => save + '\u0000' + session;
  const optionMap = new Map(options.map((o) => [optionKey(o.save, o.session.id), o]));
  const campers = [...household.campers].sort((a, b) => a.ordinal - b.ordinal);
  const reviews: Review[] = [];
  const placements = new Map<string, Placement[]>();
  const needs = new Map<string, Map<string, Need>>();
  const starts = new Map<string, string>();
  const planned: BasketItem[][] = [], registered: BasketItem[][] = [], requests: CareRequest[] = [];

  for (const camper of campers) {
    const calendar = camper.calendar ? byId.get(camper.calendar) ?? null : null;
    const from = today(calendar?.timeZone ?? 'America/Denver');
    starts.set(camper.id, from);
    needs.set(camper.id, requiredCare(camper, calendar, household.overrides));
    // A newer published revision of the same district calendar asks for review; overrides are kept.
    const newer = calendar && calendars.find((c) => c.status === 'PUBLISHED' && c.id !== calendar.id && c.district === calendar.district &&
      c.schoolYear === calendar.schoolYear && c.zone === calendar.zone && c.revision > calendar.revision);
    if (newer) reviews.push({ kind: 'calendar', camper: camper.ordinal, camperId: camper.id, name: newer.name, to: newer.id,
      changed: changedDates(camper, calendar, newer, household.overrides).filter((d) => d >= from) });
    const mine: Placement[] = [];
    for (const assignment of household.assignments.filter((a) => a.camper === camper.id)) {
      const option = optionMap.get(optionKey(assignment.save, assignment.session));
      if (!option) {
        // Archived or no longer saved: never counted, but the parent hears about it.
        reviews.push({ kind: 'withdrawn', camper: camper.ordinal, camperId: camper.id, save: assignment.save, session: assignment.session, name: 'A saved session' });
        continue;
      }
      const now = snapshot(option.session);
      const p: Placement = { assignment, option, hours: knownHours(option.session), moved: !sameSnapshot(now, assignment.seen), eligible: eligibility(camper, option) };
      if (p.moved) reviews.push({ kind: 'moved', camper: camper.ordinal, camperId: camper.id, save: assignment.save, session: assignment.session, name: sessionName(option), from: assignment.seen, to: now });
      if (p.eligible === 'no') reviews.push({ kind: 'eligibility', camper: camper.ordinal, camperId: camper.id, save: assignment.save, session: assignment.session, name: sessionName(option) });
      mine.push(p);
    }
    placements.set(camper.id, mine);
    const item = (p: Placement): BasketItem => ({ campId: p.option.camp.id, pricing: p.option.camp.pricing ?? [], session: p.option.session,
      rules: rules[p.option.camp.id] ?? null, child: 'C' + camper.ordinal });
    planned.push(mine.filter((p) => p.assignment.status === 'PLANNED' || p.assignment.status === 'REGISTERED').map(item));
    registered.push(mine.filter((p) => p.assignment.status === 'REGISTERED').map(item));
    requests.push({ dropOff: camper.dropOff, pickUp: camper.pickup, includeOptional: false, member: null, resident: null,
      weekdays: ([1, 2, 3, 4, 5] as Weekday[]).filter((d) => (camper.weekdays >> (d - 1)) & 1),
      dates: [...needs.get(camper.id)!.values()].filter((n) => n.window && !n.outside).map((n) => n.date) });
  }

  // One quote over the whole household: a once-per-household fee is charged
  // once across siblings, a once-per-camper fee once per camper.
  const quoteAll = (baskets: BasketItem[][]) => {
    const counted = new Set<string>();
    return baskets.flatMap((items, i) => quoteBasket(items, requests[i], { counted }).quotes.map((q) => {
      q.charges.forEach((key) => counted.add(key));
      return q;
    }));
  };
  const plannedQuotes = quoteAll(planned), registeredQuotes = quoteAll(registered);
  const sum = (qs: CareQuote[], key: 'knownCents' | 'dueAtSignupCents') => qs.reduce((n, q) => n + q[key], 0);
  const cost: Cost = {
    confirmed: sum(registeredQuotes, 'knownCents'), planned: sum(plannedQuotes, 'knownCents'), dueAtSignup: sum(plannedQuotes, 'dueAtSignupCents'),
    unpriced: plannedQuotes.filter((q) => q.status === 'none').length, incomplete: plannedQuotes.filter((q) => q.status !== 'complete').length,
    complete: plannedQuotes.every((q) => q.status === 'complete'),
  };
  // Reviewed care the quote chose (early or late care) covers time too; listed
  // care without a review never does. Registering for camp confirms the
  // regular day, not care that needs its own enrollment: that stays planned.
  // A day the quote leaves out (a reviewed closure, a day the camp does not
  // run) covers nothing.
  const careHours = new Map<string, { all: Interval[]; confirmed: Interval[] } | 'unknown'>();
  for (const q of plannedQuotes) {
    const sheet = rules[q.campId];
    if (!sheet) continue;
    const separate = new Set(sheet.options.filter((o) => o.separateEnrollment).map((o) => o.id));
    for (const d of q.days) {
      const segments = d.segments.map((x) => ({ at: [x.start, x.end] as Interval, separate: !!x.optionId && separate.has(x.optionId) }));
      careHours.set(q.child + '|' + q.sessionId + '|' + d.date, d.status === 'unknown' && !segments.length ? 'unknown'
        : { all: segments.map((x) => x.at), confirmed: segments.filter((x) => !x.separate).map((x) => x.at) });
    }
  }
  for (const camper of campers) for (const p of placements.get(camper.id)!) {
    if (!rules[p.option.camp.id] || (p.assignment.status !== 'PLANNED' && p.assignment.status !== 'REGISTERED')) continue;
    p.care = (date) => careHours.get('C' + camper.ordinal + '|' + p.option.session.id + '|' + date) ?? { all: [], confirmed: [] };
  }

  // Weeks with a required day or an assigned session, from today on.
  const mondays = new Set<string>();
  for (const camper of campers) {
    const from = starts.get(camper.id)!;
    for (const date of needs.get(camper.id)!.keys()) if (date >= from && weekdayIndex(date) < 5) mondays.add(mondayOf(date));
    for (const p of placements.get(camper.id)!) {
      const s = p.option.session;
      for (const date of weekdaysBetween(s.startDate < from ? from : s.startDate, s.endDate || s.startDate)) mondays.add(mondayOf(date));
    }
  }
  const totals = { gaps: 0, partial: 0, check: 0, overlaps: 0, pickups: 0, covered: 0, planned: 0 };
  const resolved = new Set(household.pickupsResolved);
  const weeks: Week[] = [...mondays].sort().map((start) => ({
    start,
    days: [0, 1, 2, 3, 4].map((i) => {
      const date = addDays(start, i);
      const cells = campers.map((camper) => {
        const need = date >= starts.get(camper.id)! ? needs.get(camper.id)!.get(date) ?? null : null;
        return cell(camper, date, need, placements.get(camper.id)!);
      });
      for (const c of cells) {
        if (c.status === 'gap') totals.gaps++;
        if (c.status === 'partial') totals.partial++;
        if (c.status === 'check') totals.check++;
        if (c.status === 'covered' || c.status === 'outside') totals.covered++;
        if (c.status === 'planned') totals.planned++;
        if (c.overlap) totals.overlaps++;
      }
      const pickup = pickupConflict(date, cells);
      if (pickup && !resolved.has(date)) totals.pickups++;
      return { date, cells, pickup, resolved: resolved.has(date) };
    }),
  }));

  return {
    weeks, reviews, cost, totals,
    unset: campers.filter((c) => !c.calendar && !c.summerStart && !household.overrides.some((o) => o.camper === c.id && o.kind === 'NEED')).map((c) => c.ordinal),
    partialCalendars: [...new Set(campers.map((c) => c.calendar && byId.get(c.calendar)).filter((c): c is SchoolCalendar => !!c && c.partial))],
  };
}

/** Pickups at different camps within PICKUP_WINDOW minutes of each other, across campers. */
function pickupConflict(date: string, cells: Cell[]): PickupConflict | null {
  // Pickup is when the day ends there: after reviewed late care if the quote chose it, else the regular end.
  const end = (p: Placement) => {
    const care = p.care?.(date);
    const spans = care && care !== 'unknown' ? care.all : p.hours ? [p.hours] : [];
    return spans.length ? Math.max(...spans.map(([, e]) => e)) : null;
  };
  const ends = cells.flatMap((c) => [...c.confirmed, ...c.planned].flatMap((p) => {
    const time = end(p);
    return time === null ? [] : [{ ordinal: c.camper.ordinal, camp: p.option.camp.id, time }];
  }));
  for (const [i, a] of ends.entries()) for (const b of ends.slice(i + 1)) {
    if (a.ordinal !== b.ordinal && a.camp !== b.camp && Math.abs(a.time - b.time) <= PICKUP_WINDOW)
      return { date, campers: [a.ordinal, b.ordinal].sort(), time: Math.min(a.time, b.time) };
  }
  return null;
}

// ── The same changes, applied in the browser before the plan is saved ────

export type ApplyContext = { options: PlanOption[]; calendars: SchoolCalendar[]; newId: () => string };

/** The next free ordinal, or null when the household is full. */
export const nextOrdinal = (campers: Pick<Camper, 'ordinal'>[]) => {
  for (let n = 1; n <= MAX_CAMPERS; n++) if (!campers.some((c) => c.ordinal === n)) return n;
  return null;
};

/** Apply one validated action to a temporary household. Throws a sentence a parent can read. */
export function applyAction(h: Household, action: HouseholdAction, ctx: ApplyContext): Household {
  const camper = (cid: string) => {
    const found = h.campers.find((c) => c.id === cid);
    if (!found) throw new Error('That camper is no longer in this plan.');
    return found;
  };
  const calendarOk = (cid: string | null) => {
    if (cid && !ctx.calendars.some((c) => c.id === cid && c.status === 'PUBLISHED' && c.season === h.season)) throw new Error('Choose a current district calendar.');
  };
  switch (action.type) {
    case 'addCamper': {
      const ordinal = nextOrdinal(h.campers);
      if (ordinal === null) throw new Error(`A plan holds up to ${MAX_CAMPERS} campers.`);
      calendarOk(action.camper.calendar);
      return { ...h, campers: [...h.campers, { ...action.camper, id: ctx.newId(), ordinal }] };
    }
    case 'updateCamper': {
      const old = camper(action.id);
      if (action.camper.calendar !== old.calendar) calendarOk(action.camper.calendar);
      return { ...h, campers: h.campers.map((c) => (c.id === old.id ? { ...c, ...action.camper } : c)) };
    }
    case 'removeCamper':
      camper(action.id);
      return { ...h, campers: h.campers.filter((c) => c.id !== action.id), overrides: h.overrides.filter((o) => o.camper !== action.id),
        assignments: h.assignments.filter((a) => a.camper !== action.id) };
    case 'setOverride': {
      camper(action.camper);
      const rest = h.overrides.filter((o) => !(o.camper === action.camper && o.date === action.date));
      return { ...h, overrides: action.kind ? [...rest, { camper: action.camper, date: action.date, kind: action.kind, start: action.start, end: action.end }] : rest };
    }
    case 'assign': {
      camper(action.camper);
      const rest = h.assignments.filter((a) => !(a.camper === action.camper && a.save === action.save && a.session === action.session));
      if (!action.status) return { ...h, assignments: rest };
      const option = ctx.options.find((o) => o.save === action.save && o.session.id === action.session);
      if (!option || !inSeason(option.session.startDate, h.season)) throw new Error('That session is no longer available in this season.');
      const old = h.assignments.find((a) => a.camper === action.camper && a.save === action.save && a.session === action.session);
      return { ...h, assignments: [...rest, { camper: action.camper, save: action.save, session: action.session, status: action.status, seen: old?.seen ?? snapshot(option.session) }] };
    }
    case 'keepMoved': {
      const option = ctx.options.find((o) => o.save === action.save && o.session.id === action.session);
      if (!option) throw new Error('That session is no longer available.');
      return { ...h, assignments: h.assignments.map((a) => (a.camper === action.camper && a.save === action.save && a.session === action.session ? { ...a, seen: snapshot(option.session) } : a)) };
    }
    case 'useCalendar': {
      const old = camper(action.camper);
      calendarOk(action.calendar);
      return { ...h, campers: h.campers.map((c) => (c.id === old.id ? { ...c, calendar: action.calendar } : c)) };
    }
    case 'resolvePickup': {
      const rest = h.pickupsResolved.filter((d) => d !== action.date);
      return { ...h, pickupsResolved: action.resolved ? [...rest, action.date] : rest };
    }
  }
}

export const emptyHousehold = (season: number): Household => ({ id: null, season, expiresOn: null, campers: [], overrides: [], assignments: [], pickupsResolved: [] });

/** The temporary plan's contents, re-checked by the server before it is kept. */
export type HouseholdDraft = Pick<Household, 'campers' | 'overrides' | 'assignments' | 'pickupsResolved'>;

/** A new camper's defaults: a full school-day of care, Monday to Friday, on the first camper's calendar. */
export const defaultCamper = (h: Household, calendars: SchoolCalendar[]): CamperInput => {
  const first = [...h.campers].sort((a, b) => a.ordinal - b.ordinal)[0];
  const calendar = first?.calendar ?? (calendars.filter((c) => c.status === 'PUBLISHED' && c.season === h.season).length === 1
    ? calendars.find((c) => c.status === 'PUBLISHED' && c.season === h.season)!.id : null);
  return { age: null, grade: null, calendar, summerStart: first?.summerStart ?? null, summerEnd: first?.summerEnd ?? null,
    dropOff: first?.dropOff ?? 8 * 60, pickup: first?.pickup ?? 17 * 60 + 30, weekdays: first?.weekdays ?? ALL_WEEKDAYS };
};

/** Every live session of the parent's saved camps in this season, as assignable options. */
export function planOptions(saves: { id: string; camp: Pick<Camp, 'id' | 'name' | 'campType' | 'ageGroups' | 'pricing' | 'schedules'> & { address?: string | null } }[], season: number): PlanOption[] {
  return saves.flatMap(({ id, camp }) => camp.schedules
    .filter((s) => inSeason(s.startDate, season))
    .map((session) => ({ save: id, camp: { id: camp.id, name: camp.name, campType: camp.campType, ageGroups: camp.ageGroups, pricing: camp.pricing, address: camp.address ?? null }, session })));
}
