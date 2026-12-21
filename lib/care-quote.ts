/**
 * The cost of a full workday at camp (roadmap E–G, docs/care-quotes.md).
 *
 * One pure calculation for camp detail, comparison, Saved and household
 * planning (K). No server imports: client components use it directly.
 *
 * Money is integer cents. Times are minutes from local midnight. Dates are
 * civil YYYY-MM-DD dates in the camp's own calendar.
 *
 * The rules come from a staff-reviewed care sheet per listing and season
 * (migration 062). Without one, tuition can still be known, but required
 * charges cannot, so a quote is never complete. Nothing is assumed:
 *  - an unknown amount is never zero, and a credited deposit is never added;
 *  - care bridges a gap only where a reviewed option says it does;
 *  - a weekly charge is never prorated, and a short week asks to confirm;
 *  - a once-per-season fee is charged once per camper and billing period,
 *    across listings only when staff gave both the same billing key.
 */
import { clockMinutes } from './ingestion/session-time';
import { regularHours } from './public-availability';
import { sessionEstimate } from './summer-plan';
import type { CampPricing, CampSchedule } from './types';

export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7; // ISO: Monday = 1
export const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7];
export const WORKWEEK: Weekday[] = [1, 2, 3, 4, 5];

/** EARLY before the regular day, LATE after it, EXTENDED one bundle for both. */
export type CareKind = 'EARLY' | 'LATE' | 'EXTENDED';
/** Staff saw it offered, saw it explicitly not offered, or could not tell. */
export type CareAvailability = 'OFFERED' | 'UNAVAILABLE' | 'UNKNOWN';

export type FeeRole = 'CARE' | 'REGISTRATION' | 'ANNUAL' | 'MATERIALS' | 'LUNCH' | 'TRANSPORT' | 'DEPOSIT' | 'OTHER';
export type FeeUnit =
  | 'PER_DAY'            // each attended day
  | 'PER_WEEK'           // a required full week, never prorated
  | 'PER_SESSION'
  | 'PER_CHILD_SEASON'   // once per camper per provider billing season
  | 'PER_CALENDAR_YEAR'  // once per camper per calendar year
  | 'PER_HOUSEHOLD';     // once per household per billing season
/** REQUIRED is always charged when it applies. ELECTIVE only when chosen (care that is needed, or optional extras). */
export type FeeCondition = 'REQUIRED' | 'ELECTIVE';
export type Eligibility = 'ALL' | 'MEMBER' | 'NON_MEMBER' | 'RESIDENT' | 'NON_RESIDENT';

export const CARE_KINDS: CareKind[] = ['EARLY', 'LATE', 'EXTENDED'];
export const CARE_AVAILABILITY: CareAvailability[] = ['OFFERED', 'UNAVAILABLE', 'UNKNOWN'];
export const FEE_ROLES: FeeRole[] = ['CARE', 'REGISTRATION', 'ANNUAL', 'MATERIALS', 'LUNCH', 'TRANSPORT', 'DEPOSIT', 'OTHER'];
export const FEE_UNITS: FeeUnit[] = ['PER_DAY', 'PER_WEEK', 'PER_SESSION', 'PER_CHILD_SEASON', 'PER_CALENDAR_YEAR', 'PER_HOUSEHOLD'];
export const ELIGIBILITY: Eligibility[] = ['ALL', 'MEMBER', 'NON_MEMBER', 'RESIDENT', 'NON_RESIDENT'];

/** Which sessions a rule covers. 'ALL' is explicit: an empty list covers none, so unlinking cannot broaden a rule. */
export type SessionScope = 'ALL' | string[];

export interface CareOption {
  id: string;
  kind: CareKind;
  availability: CareAvailability;
  label: string;
  /** Local minutes. Required when offered. The gap to the regular day, if any, is never bridged. */
  start: number | null;
  end: number | null;
  /** Weekdays offered. Null: every operating day. */
  weekdays: Weekday[] | null;
  /** Dates it is not offered, such as a holiday or a short day. */
  exceptDates: string[];
  sessions: SessionScope;
  /** Enrolled separately from the camp itself. */
  separateEnrollment: boolean;
}

export interface FeeRule {
  id: string;
  role: FeeRole;
  label: string;
  /** Null: the provider charges it, but the amount is not known. Never read as zero. */
  amountCents: number | null;
  currency: 'USD';
  unit: FeeUnit;
  condition: FeeCondition;
  eligibility: Eligibility;
  /** A CARE fee prices this option. */
  careOption: string | null;
  sessions: SessionScope;
  /** Inclusive civil dates the fee applies to. */
  validFrom: string | null;
  validTo: string | null;
  weekdays: Weekday[] | null;
  /** Deposit only: credited toward tuition, so it changes cash due at signup, not the total. */
  creditedToTuition: boolean;
  /** Explicit shared billing identity across listings. Null: this listing only. Never inferred from a website. */
  billingKey: string | null;
}

/** One reviewed care sheet: a listing's care and fees for one season. */
export interface CareRules {
  campId: string;
  season: number;
  revision: number;
  sourceUrl: string;
  reviewedOn: string;
  /** Days the provider is closed inside its session dates. */
  closedDates: string[];
  operatingWeekdays: Weekday[];
  options: CareOption[];
  fees: FeeRule[];
  /** Shown only because the viewer is staff. */
  preview?: boolean;
}

/** What a page may quote for one listing: its live sheets by season, possibly none (tuition only, "Check fees"). */
export interface CareQuoteListing {
  /** Shown only because the viewer is staff. */
  preview: boolean;
  seasons: CareRules[];
}

/** The rules for a session: the listing's reviewed sheet for the season the session starts in. */
export const rulesForSession = (listing: CareQuoteListing, session: Pick<QuoteSession, 'startDate'>): CareRules | null =>
  listing.seasons.find((r) => r.season === Number(session.startDate.slice(0, 4))) ?? null;

/**
 * Final basket totals for the optimizer (lib/care-plan.ts): null unless every
 * item's listing is quoted, so a savings claim never mixes quoted and
 * unquoted listings.
 */
export function basketTotals(care: Record<string, CareQuoteListing>, request: CareRequest) {
  return (items: { camp: { id: string; pricing: QuotePricing[] }; session: QuoteSession }[]): BasketQuote | null => {
    if (!items.every((i) => care[i.camp.id])) return null;
    return quoteBasket(items.map(({ camp, session }) => ({ campId: camp.id, pricing: camp.pricing, session, rules: rulesForSession(care[camp.id], session) })), request);
  };
}

/** What the family asks for. Kept in their browser (careRequestKey), never sent to CampFit. */
export interface CareRequest {
  dropOff: number;
  pickUp: number;
  weekdays: Weekday[];
  /** Count elective extras such as lunch. Needed care is always counted. */
  includeOptional: boolean;
  /** Unanswered (null) asks only when it changes the price. Never assumed. */
  member: boolean | null;
  resident: boolean | null;
  /** Restrict to these dates (household planning, scenario replay). */
  dates?: string[];
}

export const DEFAULT_CARE_REQUEST: CareRequest = {
  dropOff: 8 * 60, pickUp: 17 * 60 + 30, weekdays: WORKWEEK, includeOptional: false, member: null, resident: null,
};

export type QuoteSession = Pick<CampSchedule, 'id' | 'startDate' | 'endDate' | 'startTime' | 'endTime' | 'earlyDropOff' | 'latePickup'> &
  Partial<Pick<CampSchedule, 'hoursGuide' | 'label'>> & { archived?: boolean };
export type QuotePricing = Pick<CampPricing, 'id' | 'label' | 'amount' | 'unit' | 'durationWeeks' | 'ageQualifier' | 'discountNotes'> &
  Partial<Pick<CampPricing, 'scheduleId'>>;

export interface QuoteInput {
  campId: string;
  pricing: QuotePricing[];
  session: QuoteSession;
  rules: CareRules | null;
  request: CareRequest;
  /** Charge keys already counted elsewhere in the plan (quoteBasket fills this). */
  counted?: ReadonlySet<string>;
  /** Camper key for once-per-camper fees. Default 'A'. Never a name. */
  child?: string;
}

export type SegmentKind = 'REGULAR' | CareKind;
export interface Interval { start: number; end: number }
export interface Segment extends Interval { kind: SegmentKind; optionId: string | null }

export type DayStatus = 'covered' | 'gap' | 'unknown' | 'closed';
export interface QuoteDay {
  date: string;
  status: DayStatus;
  segments: Segment[];
  /** Requested time nothing covers. */
  gaps: Interval[];
}

export type LineStatus =
  | 'charged'   // in the known total
  | 'confirm'   // in the known total, but ask the provider (a short week at a weekly rate)
  | 'counted'   // already charged elsewhere in this plan
  | 'unknown'   // charged, amount unknown
  | 'optional'  // elective, not chosen
  | 'ask';      // depends on an unanswered eligibility question
export interface QuoteLine {
  key: string;
  ruleId: string | null;
  role: FeeRole | 'TUITION';
  label: string;
  unit: FeeUnit | 'TUITION';
  quantity: number;
  unitCents: number | null;
  cents: number | null;
  status: LineStatus;
  /** Deposits: owed at signup. Credited ones are not added to the total. */
  deposit?: { credited: boolean };
}

export type Unresolved =
  | 'session-archived'
  | 'tuition-unknown'
  | 'fees-not-reviewed'
  | 'fee-amount-unknown'
  | 'care-cost-unknown'
  | 'care-availability-unknown'
  | 'hours-unknown'
  | 'ask-membership'
  | 'ask-residency'
  | 'confirm-short-week';

export type QuoteStatus = 'complete' | 'partial' | 'none';

export interface CareQuote {
  campId: string;
  sessionId: string;
  child: string;
  /** complete: every charge known. partial: a known subtotal plus unknowns. none: no applicable price. */
  status: QuoteStatus;
  coverage: 'full' | 'gap' | 'unknown';
  days: QuoteDay[];
  /** Longest uncovered stretch at the end of a requested day, in minutes. */
  pickupGap: number;
  dropOffGap: number;
  lines: QuoteLine[];
  /** Known total cost. Excludes credited deposits and anything unknown. */
  knownCents: number;
  /** Deposits owed at signup. */
  dueAtSignupCents: number;
  unresolved: Unresolved[];
  /** Care options in the cheapest covering choice. */
  careUsed: string[];
  /** Every rule and option this quote applied. */
  ruleIds: string[];
  /** Charge keys this quote charged, for the next item in a basket. */
  charges: string[];
  evidence: { sourceUrl: string; reviewedOn: string; revision: number } | null;
}

// ── dates and times ───────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const weekdayOf = (date: string) => ((new Date(dayMs(date)).getUTCDay() || 7) as Weekday);
const mondayOf = (date: string) => isoDate(dayMs(date) - (weekdayOf(date) - 1) * DAY_MS);
export const isCivilDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(dayMs(value)) && isoDate(dayMs(value)) === value;

export function sessionDates(session: Pick<QuoteSession, 'startDate' | 'endDate'>): string[] {
  if (!isCivilDate(session.startDate)) return [];
  const end = isCivilDate(session.endDate) && session.endDate >= session.startDate ? session.endDate : session.startDate;
  const out: string[] = [];
  for (let t = dayMs(session.startDate); t <= dayMs(end) && out.length < 400; t += DAY_MS) out.push(isoDate(t));
  return out;
}

/** "08:30" ↔ 510. The 24-hour form staff enter and the database stores. */
export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export function fromHhmm(value: unknown): number | null {
  const m = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/** 1050 → "5:30 PM". */
export function clockLabel(minutes: number, lang: 'en' | 'es' = 'en') {
  const h = Math.floor(minutes / 60) % 24, m = String(minutes % 60).padStart(2, '0');
  if (lang === 'es') return `${h}:${m}`;
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}
export function durationLabel(minutes: number, lang: 'en' | 'es' = 'en') {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  if (lang === 'es') return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
  return [h && `${h} hr`, m && `${m} min`].filter(Boolean).join(' ');
}

// ── the family's request, kept in their browser ───────────────────────────

/** One key for detail, comparison and Saved, so the same hours follow the family. */
export const CARE_REQUEST_KEY = 'campfit:care-request:v1';

export function parseCareRequest(raw: string | null | undefined): CareRequest {
  try {
    const v = raw ? JSON.parse(raw) as Partial<CareRequest> : null;
    if (!v || typeof v !== 'object') return DEFAULT_CARE_REQUEST;
    const minutes = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 24 * 60;
    const weekdays = Array.isArray(v.weekdays) ? [...new Set(v.weekdays.filter((d): d is Weekday => WEEKDAYS.includes(d as Weekday)))].sort() : null;
    const request: CareRequest = {
      dropOff: minutes(v.dropOff) ? v.dropOff! : DEFAULT_CARE_REQUEST.dropOff,
      pickUp: minutes(v.pickUp) ? v.pickUp! : DEFAULT_CARE_REQUEST.pickUp,
      weekdays: weekdays?.length ? weekdays : DEFAULT_CARE_REQUEST.weekdays,
      includeOptional: v.includeOptional === true,
      member: typeof v.member === 'boolean' ? v.member : null,
      resident: typeof v.resident === 'boolean' ? v.resident : null,
    };
    return request.dropOff < request.pickUp ? request : { ...request, dropOff: DEFAULT_CARE_REQUEST.dropOff, pickUp: DEFAULT_CARE_REQUEST.pickUp };
  } catch {
    return DEFAULT_CARE_REQUEST;
  }
}

export const serializeCareRequest = ({ dropOff, pickUp, weekdays, includeOptional, member, resident }: CareRequest) =>
  JSON.stringify({ dropOff, pickUp, weekdays, includeOptional, member, resident });

// ── interval arithmetic ───────────────────────────────────────────────────

function subtract(want: Interval, have: Interval[]): Interval[] {
  let rest: Interval[] = [want];
  for (const h of have) {
    rest = rest.flatMap((r) => {
      if (h.end <= r.start || h.start >= r.end) return [r];
      return [
        ...(h.start > r.start ? [{ start: r.start, end: h.start }] : []),
        ...(h.end < r.end ? [{ start: h.end, end: r.end }] : []),
      ];
    });
  }
  return rest.filter((r) => r.end > r.start);
}
const minutesIn = (list: Interval[]) => list.reduce((n, i) => n + i.end - i.start, 0);

// ── rule scope ────────────────────────────────────────────────────────────

const inScope = (scope: SessionScope, sessionId: string) => scope === 'ALL' || scope.includes(sessionId);

/**
 * A session-specific fee replaces a camp-wide fee for that session only when
 * both are the same charge: the same care option (or, for other fees, the
 * same role and name), unit, eligibility and billing key. The narrower
 * observation wins; the camp-wide one stays for every other session. Any
 * other pair both apply: dropping a required fee by mistake underquotes.
 */
export function sameCharge(a: FeeRule, b: FeeRule) {
  const name = (f: FeeRule) => (f.careOption ? `care:${f.careOption}` : `${f.role}:${f.label.trim().toLowerCase().replace(/\s+/g, ' ')}`);
  return name(a) === name(b) && a.unit === b.unit && a.eligibility === b.eligibility && (a.billingKey ?? '') === (b.billingKey ?? '');
}
function feesFor(rules: CareRules, sessionId: string): FeeRule[] {
  const scoped = rules.fees.filter((f) => inScope(f.sessions, sessionId));
  const specific = scoped.filter((f) => f.sessions !== 'ALL');
  return scoped.filter((f) => f.sessions !== 'ALL' || !specific.some((g) => sameCharge(f, g)));
}

const optionOn = (o: CareOption, date: string) =>
  (!o.weekdays || o.weekdays.includes(weekdayOf(date))) && !o.exceptDates.includes(date);

type Ask = 'ask-membership' | 'ask-residency';
function eligible(e: Eligibility, request: CareRequest): boolean | Ask {
  if (e === 'ALL') return true;
  if (e === 'MEMBER' || e === 'NON_MEMBER') return request.member === null ? 'ask-membership' : request.member === (e === 'MEMBER');
  return request.resident === null ? 'ask-residency' : request.resident === (e === 'RESIDENT');
}

// ── the quote ─────────────────────────────────────────────────────────────

interface Ctx {
  campId: string;
  season: number;
  child: string;
  request: CareRequest;
  counted: ReadonlySet<string>;
  /** Requested days the camp operates. */
  days: string[];
  /** Every operating day of the session, to tell a short week. */
  operating: string[];
  fullWeek: number;
}

function chargeKey(fee: FeeRule, ctx: Ctx, date: string): string | null {
  const scope = fee.billingKey ? `bill:${fee.billingKey}` : `camp:${ctx.campId}:${fee.id}`;
  if (fee.unit === 'PER_CHILD_SEASON') return `${scope}:season:${ctx.season}:child:${ctx.child}`;
  if (fee.unit === 'PER_CALENDAR_YEAR') return `${scope}:year:${date.slice(0, 4)}:child:${ctx.child}`;
  if (fee.unit === 'PER_HOUSEHOLD') return `${scope}:season:${ctx.season}:household`;
  return null;
}

/** One fee's line for this session, or null when it does not apply. `days` are the days it is used. */
interface FeeResult { line: QuoteLine; key: string | null; short: boolean; days: string[] }
function feeLine(fee: FeeRule, ctx: Ctx, days: string[], status: LineStatus): FeeResult | null {
  const valid = days.filter((d) => (!fee.validFrom || d >= fee.validFrom) && (!fee.validTo || d <= fee.validTo) &&
    (!fee.weekdays || fee.weekdays.includes(weekdayOf(d))));
  if (!valid.length) return null;
  let quantity = 1, short = false;
  if (fee.unit === 'PER_DAY') quantity = valid.length;
  if (fee.unit === 'PER_WEEK') {
    const weeks = [...new Set(valid.map(mondayOf))];
    quantity = weeks.length;
    // A weekly rate is never prorated. A week the camp runs fewer days asks to confirm.
    short = weeks.some((w) => ctx.operating.filter((d) => mondayOf(d) === w).length < ctx.fullWeek);
  }
  const key = chargeKey(fee, ctx, valid[0]);
  const counted = key !== null && ctx.counted.has(key);
  const known = fee.amountCents !== null;
  const final: LineStatus = counted ? 'counted' : status !== 'charged' ? status : !known ? 'unknown' : short ? 'confirm' : 'charged';
  return {
    days: valid,
    key: counted ? null : key,
    short: short && !counted && final !== 'optional',
    line: {
      key: `${fee.id}`, ruleId: fee.id, role: fee.role, label: fee.label, unit: fee.unit, quantity,
      unitCents: fee.amountCents,
      cents: counted ? 0 : known ? fee.amountCents! * quantity : null,
      status: final,
      ...(fee.role === 'DEPOSIT' ? { deposit: { credited: fee.creditedToTuition } } : {}),
    },
  };
}

/** Listed early drop-off or late pickup with no reviewed sheet: it may cover, at an unknown cost. */
function listedOptions(session: QuoteSession, start: number | null, end: number | null): CareOption[] {
  const early = fromListed(session.earlyDropOff), late = fromListed(session.latePickup);
  const base = { availability: 'OFFERED' as const, weekdays: null, exceptDates: [], sessions: 'ALL' as const, separateEnrollment: false };
  return [
    ...(early !== null && start !== null && early < start ? [{ ...base, id: 'listed-early', kind: 'EARLY' as const, label: 'Early drop-off', start: early, end: start }] : []),
    ...(late !== null && end !== null && late > end ? [{ ...base, id: 'listed-late', kind: 'LATE' as const, label: 'Late pickup', start: end, end: late }] : []),
  ];
}
const fromListed = (value: string | null) => clockMinutes(value);

interface Choice { options: CareOption[]; uncovered: number; cost: number | null }

/** What one care option costs on the days it is used. Unknown unless a fee covers every one of those days. */
interface OptionPrice {
  cents: number | null;
  results: { fee: FeeRule; result: FeeResult }[];
  asks: FeeRule[];
  /** Days the option is used that no applicable fee prices. */
  unpriced: string[];
}

function combinations(options: CareOption[]): CareOption[][] {
  const out: CareOption[][] = [[]];
  // Bounded: a handful of options per listing. Beyond eight, only singles and pairs.
  const max = options.length > 8 ? 2 : options.length;
  const walk = (from: number, pick: CareOption[]) => {
    for (let i = from; i < options.length; i++) {
      const next = [...pick, options[i]];
      if (next.length > max) continue;
      const kinds = next.map((o) => o.kind);
      // Never combine incompatible options: one per side, and a bundle already covers both.
      if (kinds.filter((k) => k === 'EARLY').length > 1 || kinds.filter((k) => k === 'LATE').length > 1) continue;
      if (kinds.includes('EXTENDED') && next.length > 1) continue;
      out.push(next);
      walk(i + 1, next);
    }
  };
  walk(0, []);
  return out;
}

export function quoteSession(input: QuoteInput): CareQuote {
  const { campId, session, rules, request } = input;
  const child = input.child ?? 'A';
  const counted = input.counted ?? new Set<string>();
  const unresolved = new Set<Unresolved>();
  const lines: QuoteLine[] = [];
  const charges: string[] = [];
  const ruleIds = new Set<string>();
  const base: CareQuote = {
    campId, sessionId: session.id, child, status: 'none', coverage: 'unknown', days: [], pickupGap: 0, dropOffGap: 0,
    lines, knownCents: 0, dueAtSignupCents: 0, unresolved: [], careUsed: [], ruleIds: [], charges,
    evidence: rules ? { sourceUrl: rules.sourceUrl, reviewedOn: rules.reviewedOn, revision: rules.revision } : null,
  };
  // An archived session is out of every new quote.
  if (session.archived) return { ...base, unresolved: ['session-archived'] };

  const operatingWeekdays = rules?.operatingWeekdays.length ? rules.operatingWeekdays : WORKWEEK;
  const closed = new Set(rules?.closedDates ?? []);
  const all = sessionDates(session);
  const operating = all.filter((d) => operatingWeekdays.includes(weekdayOf(d)) && !closed.has(d));
  const wanted = all.filter((d) => request.weekdays.includes(weekdayOf(d)) && (!request.dates || request.dates.includes(d)));
  const days = wanted.filter((d) => operating.includes(d));
  const { start: rs, end: re } = regularHours(session as CampSchedule);
  const hoursKnown = rs !== null && re !== null && rs < re;
  const want: Interval = { start: request.dropOff, end: request.pickUp };
  const ctx: Ctx = { campId, season: rules?.season ?? Number(session.startDate.slice(0, 4)), child, request, counted, days, operating,
    fullWeek: operatingWeekdays.length };

  // 1. Tuition: session-specific first, then an unambiguous camp price. Never a member or discounted rate.
  // Some loaders return Postgres decimals as strings ("550.00"); sessionEstimate needs numbers.
  const pricing = input.pricing.map((p) => ({ ...p, amount: Number(p.amount) }));
  const tuition = sessionEstimate({ session: session as CampSchedule, pricing: pricing as CampPricing[] });
  if (tuition === null) unresolved.add('tuition-unknown');
  else lines.push({ key: 'tuition', ruleId: null, role: 'TUITION', label: 'Tuition', unit: 'TUITION', quantity: 1,
    unitCents: Math.round(tuition * 100), cents: Math.round(tuition * 100), status: 'charged' });
  if (!rules) unresolved.add('fees-not-reviewed');
  if (!hoursKnown) unresolved.add('hours-unknown');

  // 2. Care: the cheapest eligible combination that covers the most of the requested window.
  const scopedOptions = rules ? rules.options.filter((o) => inScope(o.sessions, session.id)) : hoursKnown ? listedOptions(session, rs, re) : [];
  const usable = scopedOptions.filter((o) => o.availability === 'OFFERED' && o.start !== null && o.end !== null && o.start < o.end);
  const doubtful = scopedOptions.filter((o) => o.availability === 'UNKNOWN');
  const fees = rules ? feesFor(rules, session.id) : [];
  const careFees = (o: CareOption) => fees.filter((f) => f.role === 'CARE' && f.careOption === o.id);
  const usedOn = (o: CareOption) => days.filter((d) => optionOn(o, d));

  // Price each option once, day by day. A day no applicable fee covers leaves the option unpriced, never free.
  const prices = new Map<string, OptionPrice>();
  for (const o of usable) {
    const use = usedOn(o);
    const priced = new Set<string>();
    const price: OptionPrice = { cents: 0, results: [], asks: [], unpriced: [] };
    for (const f of careFees(o)) {
      const ok = eligible(f.eligibility, request);
      if (ok === false) continue;
      if (ok !== true) { price.asks.push(f); continue; }
      const result = feeLine(f, ctx, use, 'charged');
      if (!result) continue;
      result.days.forEach((d) => priced.add(d));
      price.results.push({ fee: f, result });
      if (price.cents !== null) price.cents = result.line.cents === null ? null : price.cents + result.line.cents;
    }
    price.unpriced = use.filter((d) => !priced.has(d));
    if (price.unpriced.length || price.asks.length) price.cents = null;
    prices.set(o.id, price);
  }

  const choose = (): Choice => {
    let best: Choice | null = null;
    for (const combo of hoursKnown ? combinations(usable) : [[]]) {
      let uncovered = 0;
      for (const d of days) {
        const have = [{ start: rs!, end: re! }, ...combo.filter((o) => optionOn(o, d)).map((o) => ({ start: o.start!, end: o.end! }))];
        uncovered += minutesIn(subtract(want, hoursKnown ? have : []));
      }
      const cost = combo.reduce<number | null>((n, o) => (n === null || prices.get(o.id)!.cents === null ? null : n + prices.get(o.id)!.cents!), 0);
      const candidate: Choice = { options: combo, uncovered, cost };
      // Most coverage first; then a fully priced choice over an unpriced one; then the cheapest; then the fewest options.
      const better = !best || uncovered < best.uncovered ||
        (uncovered === best.uncovered && (
          (cost !== null && best.cost === null) ||
          (cost !== null && best.cost !== null && (cost < best.cost || (cost === best.cost && combo.length < best.options.length))) ||
          (cost === null && best.cost === null && combo.length < best.options.length)));
      if (better) best = candidate;
    }
    return best!;
  };
  const choice = choose();
  // Care that adds no coverage is never chosen (the empty choice wins the tie).
  const used = choice.options;

  // 3. Coverage per actual day.
  const quoteDays: QuoteDay[] = wanted.map((date) => {
    if (!operating.includes(date)) return { date, status: 'closed', segments: [], gaps: [want] };
    if (!hoursKnown) return { date, status: 'unknown', segments: [], gaps: [] };
    const segments: Segment[] = [
      { start: rs!, end: re!, kind: 'REGULAR' as const, optionId: null },
      ...used.filter((o) => optionOn(o, date)).map((o): Segment => ({ start: o.start!, end: o.end!, kind: o.kind, optionId: o.id })),
    ].sort((a, b) => a.start - b.start);
    const gaps = subtract(want, segments);
    // A gap that care of unknown availability might fill is not a certain gap.
    const maybe = gaps.length > 0 && doubtful.some((o) => optionOn(o, date));
    return { date, status: gaps.length ? (maybe ? 'unknown' : 'gap') : 'covered', segments, gaps };
  });
  if (quoteDays.some((d) => d.status === 'unknown' && d.segments.length)) unresolved.add('care-availability-unknown');
  const pickupGap = Math.max(0, ...quoteDays.filter((d) => d.status !== 'closed').map((d) => {
    const last = d.gaps.at(-1);
    return last && last.end === want.end ? last.end - last.start : 0;
  }));
  const dropOffGap = Math.max(0, ...quoteDays.filter((d) => d.status !== 'closed').map((d) => {
    const first = d.gaps[0];
    return first && first.start === want.start ? first.end - first.start : 0;
  }));
  const coverage = !quoteDays.length || quoteDays.some((d) => d.status === 'unknown') ? 'unknown'
    : quoteDays.some((d) => d.status === 'gap' || d.status === 'closed') ? 'gap' : 'full';

  // 4. Charges, in billable units.
  let short = false;
  const push = (fee: FeeRule, result: FeeResult) => {
    lines.push(result.line);
    ruleIds.add(fee.id);
    if (result.key && (result.line.status === 'charged' || result.line.status === 'confirm' || result.line.status === 'unknown')) charges.push(result.key);
    if (result.short) short = true;
    if (result.line.status === 'unknown') unresolved.add(fee.role === 'CARE' ? 'care-cost-unknown' : 'fee-amount-unknown');
  };
  const add = (fee: FeeRule, useDays: string[], status: LineStatus) => {
    const result = feeLine(fee, ctx, useDays, status);
    if (result) push(fee, result);
  };
  const ask = (f: FeeRule, reason: Ask) => {
    unresolved.add(reason);
    lines.push({ key: f.id, ruleId: f.id, role: f.role, label: f.label, unit: f.unit, quantity: 0, unitCents: f.amountCents, cents: null, status: 'ask' });
  };
  for (const o of used) {
    if (rules) ruleIds.add(o.id);
    const price = prices.get(o.id)!;
    for (const f of price.asks) ask(f, eligible(f.eligibility, request) as Ask);
    for (const { fee, result } of price.results) push(fee, result);
    // Used on days no fee prices: say so, never charge nothing.
    if (price.unpriced.length && !price.asks.length) {
      lines.push({ key: `${o.id}:unpriced`, ruleId: rules ? o.id : null, role: 'CARE', label: o.label, unit: 'PER_DAY',
        quantity: price.unpriced.length, unitCents: null, cents: null, status: 'unknown' });
      unresolved.add('care-cost-unknown');
    }
  }
  for (const f of fees.filter((f) => f.role !== 'CARE')) {
    const ok = eligible(f.eligibility, request);
    if (ok === false) continue;
    if (ok !== true) { ask(f, ok); continue; }
    const chosen = f.condition === 'REQUIRED' || request.includeOptional;
    // No attended day: nothing per day, but a session, week or season charge still shows.
    add(f, days.length ? days : f.unit === 'PER_DAY' ? [] : operating, chosen ? 'charged' : 'optional');
  }
  if (short) unresolved.add('confirm-short-week');

  // 5. Totals. A credited deposit is cash due today, not added cost.
  let knownCents = 0, dueAtSignupCents = 0;
  for (const l of lines) {
    if (l.cents === null || !(l.status === 'charged' || l.status === 'confirm')) continue;
    if (l.deposit) dueAtSignupCents += l.cents;
    if (!l.deposit?.credited) knownCents += l.cents;
  }
  const list = [...unresolved];
  const status: QuoteStatus = tuition === null ? 'none' : list.length ? 'partial' : 'complete';
  return {
    ...base, status, coverage, days: quoteDays, pickupGap, dropOffGap, knownCents, dueAtSignupCents,
    unresolved: list, careUsed: used.map((o) => o.id), ruleIds: [...ruleIds], charges,
  };
}

// ── a selection of sessions ───────────────────────────────────────────────

export interface BasketItem {
  campId: string;
  pricing: QuotePricing[];
  session: QuoteSession;
  rules: CareRules | null;
  /** Camper key (an ordinal such as 'A'). Never a name. */
  child?: string;
}

export interface BasketQuote {
  quotes: CareQuote[];
  knownCents: number;
  dueAtSignupCents: number;
  /** Every quote complete. Only then may a total be called cheapest or under budget. */
  complete: boolean;
  incomplete: number;
  gaps: number;
}

/**
 * Quote the whole selection at once. Recompute after every edit: once-per-
 * season and household fees are charged on the earliest session that owes
 * them, so removing that session moves the fee to the next one. Never add up
 * independently computed first-week quotes.
 */
export function quoteBasket(items: BasketItem[], request: CareRequest, opts: { counted?: Iterable<string> } = {}): BasketQuote {
  const order = [...items].sort((a, b) =>
    a.session.startDate.localeCompare(b.session.startDate) || a.campId.localeCompare(b.campId) ||
    a.session.id.localeCompare(b.session.id) || (a.child ?? 'A').localeCompare(b.child ?? 'A'));
  const counted = new Set(opts.counted ?? []);
  const quotes = order.map((item) => {
    const quote = quoteSession({ ...item, request, counted });
    quote.charges.forEach((key) => counted.add(key));
    return quote;
  });
  return {
    quotes,
    knownCents: quotes.reduce((n, q) => n + q.knownCents, 0),
    dueAtSignupCents: quotes.reduce((n, q) => n + q.dueAtSignupCents, 0),
    complete: quotes.length > 0 && quotes.every((q) => q.status === 'complete'),
    incomplete: quotes.filter((q) => q.status !== 'complete').length,
    gaps: quotes.filter((q) => q.coverage !== 'full').length,
  };
}

/**
 * What switching to an alternative saves, comparing final basket totals.
 * Null unless both are complete and the alternative is cheaper: a partial
 * quote never supports a savings or under-budget claim.
 */
export function basketSavings(current: BasketQuote, alternative: BasketQuote): number | null {
  if (!current.complete || !alternative.complete) return null;
  return alternative.knownCents < current.knownCents ? current.knownCents - alternative.knownCents : null;
}

/** Under budget only on a complete quote. Null: cannot say. */
export function withinBudget(quote: Pick<BasketQuote, 'complete' | 'knownCents'>, budgetCents: number): boolean | null {
  return quote.complete ? quote.knownCents <= budgetCents : null;
}

/** The Saved chips: one word for what a family must check. */
export type CareChip = 'works-with-care' | 'fits-hours' | 'pickup-gap' | 'check-fees';
export function careChips(quote: CareQuote): CareChip[] {
  const chips: CareChip[] = [];
  if (quote.coverage === 'gap' || quote.pickupGap > 0 || quote.dropOffGap > 0) chips.push('pickup-gap');
  else if (quote.coverage === 'full') chips.push(quote.careUsed.length ? 'works-with-care' : 'fits-hours');
  if (quote.status !== 'complete') chips.push('check-fees');
  return chips;
}
