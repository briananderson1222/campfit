/**
 * Provider season view: the rules shared by the director's page, the server
 * preview, the submission and staff review. Pure and free of server imports,
 * so the client and tests use exactly the same validation and diff.
 *
 * A director selects sessions of their approved listings, sets common values,
 * marks exceptions and sees every change before sending. Nothing here writes
 * or publishes: see lib/provider-season-repository.ts.
 */
import { aftercareEnd } from './aftercare';
import { canonicalTime, clockMinutes } from './ingestion/session-time';
import type { HoursGuide } from './types';

export const SEASON_REPORT_PREFIX = 'Season update';

export const SEASON_FIELDS = ['hours', 'early', 'pickup', 'careFee', 'deadline', 'link'] as const;
export type SeasonField = (typeof SEASON_FIELDS)[number];
export const FIELD_LABELS: Record<SeasonField, string> = {
  hours: 'Hours',
  early: 'Early drop-off',
  pickup: 'Late pickup',
  careFee: 'Care fee',
  deadline: 'Deadline',
  link: 'Official link',
};

export const MISSING = ['hours', 'early', 'pickup', 'fees', 'deadline', 'link'] as const;
export type Missing = (typeof MISSING)[number];
export const MISSING_LABELS: Record<Missing, string> = {
  hours: 'Hours',
  early: 'Early drop-off',
  pickup: 'Pickup',
  fees: 'Tuition',
  deadline: 'Registration date',
  link: 'Official link',
};

/** A listing older than this since its last confirmation reads as aging. */
export const AGING_DAYS = 120;
export const LIMITS = { sessions: 300, camps: 25, note: 300 } as const;

export type SeasonEdit = {
  hours?: { start: string; end: string };
  early?: { time: string };
  pickup?: { time: string };
  careFee?: { care: 'early' | 'late'; cents: number; unit: 'day' | 'week' };
  deadline?: { kind: 'opening' | 'closing'; date: string; time: string | null };
  link?: { url: string };
};

export type SeasonSession = {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  earlyDropOff: string | null;
  latePickup: string | null;
  hoursGuide?: HoursGuide | null;
  /** A tuition row covers this session (a camp-wide price or one linked to it). */
  priced: boolean;
};

export type SeasonStatus = {
  /** A correction from this access is waiting for staff. */
  pending: boolean;
  /** The latest season batch for this camp, with any staff decision. */
  latest: { outcome: string; decision: string | null; note: string | null; at: string } | null;
  /** Last "Confirm unchanged" by this director, or staff verification, whichever is later (Denver date). */
  confirmedOn: string | null;
};

export type SeasonCamp = {
  id: string;
  name: string;
  city: string | null;
  communitySlug: string;
  website: string;
  applicationUrl: string | null;
  campType: string;
  registrationStatus: string | null;
  registrationOpenDate: string | null;
  registrationCloseDate: string | null;
  sessions: SeasonSession[];
  status: SeasonStatus;
};

export type ChangeRow = {
  camp: string;
  session: string | null;
  label: string;
  field: SeasonField;
  before: unknown;
  after: unknown;
  status: 'change' | 'same' | 'invalid';
  reason?: string;
};

const DAY = /^(20\d{2})-(\d\d)-(\d\d)$/;
export function civilDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DAY.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.toISOString().slice(0, 10) === value;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function officialLink(value: unknown): string | null {
  const raw = text(value);
  if (!raw || raw.length > 1000 || /[\s\p{Cc}]/u.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !url.hostname.includes('.'))
      return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Validate the common values a director set. Only the fields present are changed. */
export function parseSeasonEdit(input: unknown): { edit: SeasonEdit } | { error: string } {
  if (!input || typeof input !== 'object') return { error: 'Choose at least one detail to set.' };
  const raw = input as Record<string, Record<string, unknown> | undefined>;
  const edit: SeasonEdit = {};
  if (raw.hours) {
    const start = canonicalTime(raw.hours.start);
    const end = canonicalTime(raw.hours.end);
    if (!start || !end || clockMinutes(start)! >= clockMinutes(end)!)
      return { error: 'Enter both daily times with AM or PM, start first.' };
    edit.hours = { start, end };
  }
  if (raw.early) {
    const time = canonicalTime(raw.early.time);
    if (!time || clockMinutes(time)! >= 720) return { error: 'Enter a morning early drop-off time.' };
    edit.early = { time };
  }
  if (raw.pickup) {
    const time = canonicalTime(raw.pickup.time);
    if (!time || clockMinutes(time)! <= 720) return { error: 'Enter an afternoon pickup time.' };
    edit.pickup = { time };
  }
  if (raw.careFee) {
    const { care, unit } = raw.careFee;
    const cents = Number(raw.careFee.cents);
    if ((care !== 'early' && care !== 'late') || (unit !== 'day' && unit !== 'week') ||
        !Number.isSafeInteger(cents) || cents < 0 || cents > 100000)
      return { error: 'Enter a care fee up to $1,000, per day or per week.' };
    edit.careFee = { care, cents, unit };
  }
  if (raw.deadline) {
    const { kind, date } = raw.deadline;
    const time = raw.deadline.time ? canonicalTime(raw.deadline.time) : null;
    if ((kind !== 'opening' && kind !== 'closing') || !civilDate(date) || (raw.deadline.time && !time))
      return { error: 'Choose opening or closing and a valid date. The time is optional.' };
    edit.deadline = { kind, date, time };
  }
  if (raw.link) {
    const url = officialLink(raw.link.url);
    if (!url) return { error: 'Use a full https:// link without a password or #fragment.' };
    edit.link = { url };
  }
  return Object.keys(edit).length ? { edit } : { error: 'Choose at least one detail to set.' };
}

export function cleanNote(value: unknown): string | null {
  const note = text(value);
  if (!note) return '';
  return note.length > LIMITS.note || /[\p{Cc}\p{Cf}]/u.test(note.replace(/\n/g, ' ')) ? null : note;
}

const dayCamp = (camp: Pick<SeasonCamp, 'campType'>) => camp.campType !== 'SLEEPAWAY' && camp.campType !== 'VIRTUAL';
const startOf = (s: SeasonSession) => canonicalTime(s.startTime ?? s.hoursGuide?.start ?? null);
const endOf = (s: SeasonSession) => canonicalTime(s.endTime ?? s.hoursGuide?.end ?? null);

export function sessionMissing(camp: Pick<SeasonCamp, 'campType'>, s: SeasonSession): Missing[] {
  const out: Missing[] = [];
  if (camp.campType !== 'SLEEPAWAY' && (!startOf(s) || !endOf(s))) out.push('hours');
  if (dayCamp(camp) && !canonicalTime(s.earlyDropOff)) out.push('early');
  if (dayCamp(camp) && !aftercareEnd(s)) out.push('pickup');
  if (!s.priced) out.push('fees');
  return out;
}

export function campMissing(camp: SeasonCamp): Missing[] {
  const out: Missing[] = [];
  if (!camp.registrationStatus || camp.registrationStatus === 'UNKNOWN' ||
      (camp.registrationStatus === 'COMING_SOON' && !camp.registrationOpenDate)) out.push('deadline');
  if (!officialLink(camp.applicationUrl)) out.push('link');
  return out;
}

/** Every missing detail for a camp, with the number of sessions it affects (camp-wide details count all). */
export function missingSummary(camp: SeasonCamp): { key: Missing; sessions: number }[] {
  const counts = new Map<Missing, number>();
  for (const s of camp.sessions) for (const key of sessionMissing(camp, s)) counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const key of campMissing(camp)) counts.set(key, camp.sessions.length);
  return MISSING.filter((key) => counts.has(key)).map((key) => ({ key, sessions: counts.get(key)! }));
}

export function aging(confirmedOn: string | null, today: string) {
  if (!confirmedOn || !civilDate(confirmedOn) || !civilDate(today)) return true;
  return (Date.parse(today) - Date.parse(confirmedOn)) / 86400000 > AGING_DAYS;
}

/** The next registration date still ahead of today, camp-wide. */
export function nextRegistration(camp: SeasonCamp, today: string) {
  const dates = [
    ['Opens', camp.registrationOpenDate],
    ['Closes', camp.registrationCloseDate],
  ] as const;
  const next = dates
    .filter(([, date]) => civilDate(date) && date >= today)
    .sort((a, b) => a[1]!.localeCompare(b[1]!))[0];
  return next ? { label: next[0], date: next[1]! } : null;
}

export type SeasonFilters = { camp?: string; city?: string; missing?: Missing | ''; pending?: boolean };

/** Camps and sessions that match the filters. A camp-wide missing detail keeps all its sessions. */
export function filterSeason(camps: SeasonCamp[], filters: SeasonFilters) {
  return camps
    .filter((camp) => !filters.camp || camp.id === filters.camp)
    .filter((camp) => !filters.city || (camp.city ?? '') === filters.city)
    .filter((camp) => !filters.pending || camp.status.pending)
    .map((camp) => {
      const missing = filters.missing;
      if (!missing) return camp;
      if (campMissing(camp).includes(missing)) return camp;
      return { ...camp, sessions: camp.sessions.filter((s) => sessionMissing(camp, s).includes(missing)) };
    })
    .filter((camp) => !filters.missing || camp.sessions.length > 0);
}

// Key order independent: values stored as JSONB come back with their keys reordered.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
  return value ?? null;
}
export function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** What a change replaces, read the same way at preview, submission and staff apply. */
export function beforeValue(camp: SeasonCamp, s: SeasonSession | null, field: SeasonField, after: unknown): unknown {
  if (field === 'link') return camp.applicationUrl || null;
  if (!s) return null;
  switch (field) {
    case 'hours':
      return startOf(s) || endOf(s) ? { start: startOf(s), end: endOf(s) } : null;
    case 'early':
      return canonicalTime(s.earlyDropOff) ?? (s.earlyDropOff || null);
    case 'pickup':
      return aftercareEnd(s) ?? (s.latePickup || null);
    case 'deadline': {
      const kind = (after as SeasonEdit['deadline'])?.kind;
      const current = kind === 'opening' ? camp.registrationOpenDate : camp.registrationCloseDate;
      return current ? { kind, date: current, time: null } : null;
    }
    default:
      return null;
  }
}

/**
 * The typed changes for one camp: one row per selected session and field,
 * plus one camp-wide row for the official link. Exceptions are left unchanged
 * and listed. "same" rows already hold the value; "invalid" rows conflict with
 * the session's own times or dates and are never submitted.
 */
export function seasonRows(camp: SeasonCamp, selected: ReadonlySet<string>, exceptions: ReadonlySet<string>, edit: SeasonEdit) {
  const chosen = camp.sessions.filter((s) => selected.has(s.id));
  const excepted = chosen.filter((s) => exceptions.has(s.id));
  const targets = chosen.filter((s) => !exceptions.has(s.id));
  const rows: ChangeRow[] = [];
  const row = (s: SeasonSession | null, field: SeasonField, after: unknown, reason?: string): ChangeRow => {
    const before = beforeValue(camp, s, field, after);
    return {
      camp: camp.id,
      session: s?.id ?? null,
      label: s?.label ?? 'All sessions',
      field,
      before,
      after,
      status: reason ? 'invalid' : sameValue(before, after) ? 'same' : 'change',
      ...(reason ? { reason } : {}),
    };
  };
  for (const s of targets) {
    const start = clockMinutes(edit.hours?.start ?? startOf(s));
    const end = clockMinutes(edit.hours?.end ?? endOf(s));
    if (edit.hours) rows.push(row(s, 'hours', edit.hours));
    if (edit.early) {
      const invalid = start !== null && clockMinutes(edit.early.time)! >= start ? 'Starts after the session begins' : undefined;
      rows.push(row(s, 'early', edit.early.time, invalid));
    }
    if (edit.pickup) {
      const invalid = end !== null && clockMinutes(edit.pickup.time)! <= end ? 'Ends before the session ends' : undefined;
      rows.push(row(s, 'pickup', edit.pickup.time, invalid));
    }
    if (edit.careFee) rows.push(row(s, 'careFee', edit.careFee));
    if (edit.deadline) {
      const invalid = edit.deadline.date > s.startDate ? 'After the session starts' : undefined;
      rows.push(row(s, 'deadline', edit.deadline, invalid));
    }
  }
  if (edit.link && targets.length) rows.push(row(null, 'link', edit.link.url));
  return { rows, exceptions: excepted.map((s) => ({ id: s.id, label: s.label })) };
}

export function rowCounts(rows: ChangeRow[]) {
  const changes = rows.filter((r) => r.status === 'change');
  return {
    changes: changes.length,
    sessions: new Set(changes.filter((r) => r.session).map((r) => r.session)).size,
    same: rows.filter((r) => r.status === 'same').length,
    invalid: rows.filter((r) => r.status === 'invalid').length,
  };
}

/** A browser time input ("15:30") as the site's spelling ("3:30 PM"). */
export function fromClockInput(value: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return '';
  const hour = +match[1];
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The site's spelling ("3:30 PM") as a 24-hour wall time ("15:30"). */
export function toClock24(value: string | null | undefined) {
  const minutes = clockMinutes(value);
  return minutes === null ? null : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export function shortDate(value: string) {
  return civilDate(value) ? monthDay.format(new Date(value + 'T00:00:00Z')) : value;
}
export const dollars = (cents: number) => '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0);

/** One short, human-readable value for a typed change. */
export function formatValue(field: SeasonField, value: unknown): string {
  if (value == null) return '—';
  const v = value as Record<string, unknown>;
  switch (field) {
    case 'hours':
      return `${v.start ?? '?'} – ${v.end ?? '?'}`;
    case 'careFee':
      return `${dollars(Number(v.cents))}/${v.unit} ${v.care === 'early' ? 'early care' : 'late care'}`;
    case 'deadline':
      return `${v.kind === 'opening' ? 'Opens' : 'Closes'} ${shortDate(String(v.date))}${v.time ? ' · ' + v.time : ''}`;
    case 'link': {
      try {
        const url = new URL(String(value));
        return (url.host + url.pathname).replace(/\/$/, '');
      } catch {
        return String(value);
      }
    }
    default:
      return String(value);
  }
}

/** The plain-text summary staff see in the existing corrections queue. */
export function seasonReportText(input: {
  season: number;
  rows: ChangeRow[];
  exceptions: { label: string }[];
  note: string;
  source: string;
}) {
  const changes = input.rows.filter((r) => r.status === 'change');
  const groups = new Map<string, ChangeRow[]>();
  for (const r of changes) {
    const key = r.field + ' ' + formatValue(r.field, r.after);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const { sessions } = rowCounts(input.rows);
  const lines = [`${SEASON_REPORT_PREFIX} · ${input.season} · ${sessions} session${sessions === 1 ? '' : 's'}`];
  for (const group of groups.values()) {
    const labels = group.map((r) => r.label);
    const shown = labels.slice(0, 4).join(', ') + (labels.length > 4 ? ` +${labels.length - 4}` : '');
    lines.push(`${FIELD_LABELS[group[0].field]} → ${formatValue(group[0].field, group[0].after)} · ${shown}`);
  }
  if (input.exceptions.length) lines.push('Unchanged: ' + input.exceptions.map((e) => e.label).join(', '));
  if (input.note) lines.push('Note: ' + input.note);
  lines.push('Source ' + input.source);
  return lines.join('\n').slice(0, 4000);
}
