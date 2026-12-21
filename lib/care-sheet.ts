/**
 * Staff input for a care sheet (roadmap E, docs/care-quotes.md): parse and
 * validate what the admin form sends, and say whether a sheet is live. Pure,
 * no server imports. Storage is lib/care-quote-repository.ts.
 */
import {
  CARE_AVAILABILITY, CARE_KINDS, ELIGIBILITY, FEE_ROLES, FEE_UNITS, WEEKDAYS, WORKWEEK, fromHhmm, isCivilDate,
  type CareAvailability, type CareKind, type Eligibility, type FeeCondition, type FeeRole, type FeeUnit, type SessionScope, type Weekday,
} from './care-quote';

export type SheetStatus = 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN';

export interface OptionInput {
  /** The existing option's id, or a temporary key (`new-1`) a fee can point at. */
  key: string;
  kind: CareKind;
  availability: CareAvailability;
  label: string;
  start: string | null; // "HH:MM"
  end: string | null;
  weekdays: Weekday[] | null;
  exceptDates: string[];
  sessions: SessionScope;
  separateEnrollment: boolean;
}

export interface FeeInput {
  id: string | null;
  role: FeeRole;
  label: string;
  amountCents: number | null;
  unit: FeeUnit;
  condition: FeeCondition;
  eligibility: Eligibility;
  /** An option key from the same input. */
  careOption: string | null;
  sessions: SessionScope;
  validFrom: string | null;
  validTo: string | null;
  weekdays: Weekday[] | null;
  creditedToTuition: boolean;
  billingKey: string | null;
}

export interface SheetInput {
  season: number;
  sourceUrl: string;
  reviewedOn: string;
  closedDates: string[];
  operatingWeekdays: Weekday[];
  options: OptionInput[];
  fees: FeeInput[];
}

export const LIMITS = { options: 12, fees: 30, dates: 60, label: 80 } as const;
export const BILLING_KEY = /^[a-z0-9][a-z0-9-]{1,79}$/;

type Result<T> = { value: T } | { error: string };
const fail = (error: string) => ({ error });

const text = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list.includes(v as T) ? (v as T) : null);

function weekdays(v: unknown, nullable: boolean): Weekday[] | null | undefined {
  if (v === null || v === undefined) return nullable ? null : undefined;
  if (!Array.isArray(v)) return undefined;
  const days = [...new Set(v.map(Number))];
  if (!days.length || !days.every((d) => WEEKDAYS.includes(d as Weekday))) return undefined;
  return (days as Weekday[]).sort();
}

function dates(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > LIMITS.dates || !v.every(isCivilDate)) return null;
  return [...new Set(v as string[])].sort();
}

function scope(v: unknown): SessionScope | null {
  if (v === 'ALL') return 'ALL';
  if (!Array.isArray(v) || v.length > 200 || !v.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200)) return null;
  return [...new Set(v as string[])];
}

function httpUrl(v: unknown): string | null {
  const raw = text(v);
  if (!raw || raw.length > 2000) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Whole cents from "12.50", 12.5 or null. Null: amount unknown. */
export function centsFrom(v: unknown): number | null | undefined {
  if (v === null || v === '' || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 100_000) return undefined;
  return Math.round(n * 100);
}

/**
 * The admin form's sheet, checked. `seasons` are the seasons staff may write;
 * `sessions` the listing's session IDs by season, for scope checks.
 */
export function parseSheetInput(
  body: Record<string, unknown>,
  ctx: { today: string; seasons: number[]; sessions: Record<number, string[]> },
): Result<SheetInput> {
  const season = Number(body.season);
  if (!ctx.seasons.includes(season)) return fail('Choose a season.');
  const sourceUrl = httpUrl(body.sourceUrl);
  if (!sourceUrl) return fail('Add the provider page you checked (http or https).');
  const reviewedOn = text(body.reviewedOn);
  if (!isCivilDate(reviewedOn) || reviewedOn > ctx.today) return fail('Enter the date you checked, today or earlier.');
  const closedDates = dates(body.closedDates);
  if (!closedDates) return fail(`Closed days must be real dates, at most ${LIMITS.dates}.`);
  const operatingWeekdays = weekdays(body.operatingWeekdays ?? WORKWEEK, false);
  if (!operatingWeekdays) return fail('Choose the days of the week the camp runs.');
  const known = new Set(ctx.sessions[season] ?? []);
  const scoped = (s: SessionScope) => s === 'ALL' || s.every((id) => known.has(id));

  const rawOptions = Array.isArray(body.options) ? body.options : [];
  const rawFees = Array.isArray(body.fees) ? body.fees : [];
  if (rawOptions.length > LIMITS.options) return fail(`Up to ${LIMITS.options} care options.`);
  if (rawFees.length > LIMITS.fees) return fail(`Up to ${LIMITS.fees} fees.`);

  const options: OptionInput[] = [];
  for (const [i, raw] of rawOptions.entries()) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const n = `Care option ${i + 1}`;
    const key = text(o.key);
    if (!key || key.length > 200 || options.some((x) => x.key === key)) return fail(`${n}: missing or repeated key.`);
    const kind = oneOf(CARE_KINDS, o.kind), availability = oneOf(CARE_AVAILABILITY, o.availability);
    if (!kind || !availability) return fail(`${n}: choose early, late or both, and whether it is offered.`);
    const label = text(o.label) || { EARLY: 'Early care', LATE: 'Late care', EXTENDED: 'Before and after care' }[kind];
    if (label.length > LIMITS.label) return fail(`${n}: keep the name under ${LIMITS.label} characters.`);
    const start = o.start ? text(o.start) : null, end = o.end ? text(o.end) : null;
    if ((start && fromHhmm(start) === null) || (end && fromHhmm(end) === null)) return fail(`${n}: enter times like 07:30.`);
    if (availability === 'OFFERED' && !(start && end && fromHhmm(start)! < fromHhmm(end)!)) return fail(`${n}: offered care needs a start before its end.`);
    const days = weekdays(o.weekdays, true);
    if (days === undefined) return fail(`${n}: choose its days of the week, or every day.`);
    const exceptDates = dates(o.exceptDates);
    if (!exceptDates) return fail(`${n}: days without care must be real dates.`);
    const sessions = scope(o.sessions);
    if (!sessions || !scoped(sessions)) return fail(`${n}: choose all sessions, or sessions from this season.`);
    options.push({ key, kind, availability, label, start, end, weekdays: days, exceptDates, sessions, separateEnrollment: o.separateEnrollment === true });
  }

  const fees: FeeInput[] = [];
  for (const [i, raw] of rawFees.entries()) {
    const f = (raw ?? {}) as Record<string, unknown>;
    const n = `Fee ${i + 1}`;
    const role = oneOf(FEE_ROLES, f.role), unit = oneOf(FEE_UNITS, f.unit);
    const condition = oneOf(['REQUIRED', 'ELECTIVE'] as const, f.condition);
    const eligibility = oneOf(ELIGIBILITY, f.eligibility ?? 'ALL');
    if (!role || !unit || !condition || !eligibility) return fail(`${n}: choose its kind, how it is charged and whether it is required.`);
    const label = text(f.label);
    if (!label || label.length > LIMITS.label) return fail(`${n}: name it in under ${LIMITS.label} characters.`);
    // Dollars as staff type them ("12.50"). Blank: charged, amount unknown.
    const amountCents = centsFrom(f.amount);
    if (amountCents === undefined) return fail(`${n}: enter an amount up to $100,000, or leave it blank if unknown.`);
    const careOption = f.careOption ? text(f.careOption) : null;
    if ((role === 'CARE') !== Boolean(careOption)) return fail(`${n}: a care fee prices one care option, and only care fees do.`);
    if (careOption && !options.some((o) => o.key === careOption)) return fail(`${n}: choose a care option from this sheet.`);
    const sessions = scope(f.sessions);
    if (!sessions || !scoped(sessions)) return fail(`${n}: choose all sessions, or sessions from this season.`);
    const validFrom = f.validFrom ? text(f.validFrom) : null, validTo = f.validTo ? text(f.validTo) : null;
    if ((validFrom && !isCivilDate(validFrom)) || (validTo && !isCivilDate(validTo)) || (validFrom && validTo && validFrom > validTo))
      return fail(`${n}: dates must be real and in order.`);
    const days = weekdays(f.weekdays, true);
    if (days === undefined) return fail(`${n}: choose its days of the week, or every day.`);
    const creditedToTuition = f.creditedToTuition === true;
    if (creditedToTuition && role !== 'DEPOSIT') return fail(`${n}: only a deposit can be credited toward tuition.`);
    const billingKey = f.billingKey ? text(f.billingKey).toLowerCase() : null;
    if (billingKey && !BILLING_KEY.test(billingKey)) return fail(`${n}: a shared billing key uses lower-case letters, digits and dashes.`);
    const id = typeof f.id === 'string' && f.id ? f.id : null;
    fees.push({ id, role, label, amountCents, unit, condition, eligibility, careOption, sessions, validFrom, validTo, weekdays: days, creditedToTuition, billingKey });
  }
  return { value: { season, sourceUrl, reviewedOn, closedDates, operatingWeekdays, options, fees } };
}

/** Why a sheet is or is not quoted to families. */
export type SheetState = 'live' | 'draft' | 'withdrawn' | 'website-changed';
export function sheetState(sheet: { status: SheetStatus; listingWebsite: string | null }, listing: { websiteUrl: string | null }): SheetState {
  if (sheet.status === 'DRAFT') return 'draft';
  if (sheet.status === 'WITHDRAWN') return 'withdrawn';
  if ((sheet.listingWebsite ?? '') !== (listing.websiteUrl ?? '')) return 'website-changed';
  return 'live';
}

/** The seasons staff may write: last, this and next summer. */
export function careSeasons(today: string): number[] {
  const year = Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 9 ? 1 : 0);
  return [year - 1, year, year + 1];
}
