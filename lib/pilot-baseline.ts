/**
 * Read-only pilot baseline (roadmap package A, docs/pilot-baseline.md).
 *
 * Works on the public camp projection (`publicAvailability`), so it counts
 * what a family can see. It reports aggregate counts only: no camp names,
 * slugs, identifiers or URLs leave this module.
 *
 * Facts CampFit does not record yet stay unknown. Required fees and care
 * charges come only from staff-reviewed care sheets (roadmap E,
 * lib/care-quote.ts), passed in as `careRules`. Without one, an option has
 * no complete quote. The only session availability evidence is the provider
 * calendar's `booking` observation.
 */
import { aftercareEnd } from './aftercare';
import { WORKWEEK, quoteSession, type CareRules, type Weekday } from './care-quote';
import { clockMinutes } from './ingestion/session-time';
import { publicAvailability, regularHours } from './public-availability';
import { sessionEstimate } from './summer-plan';
import type { Camp, CampSchedule, CampType } from './types';

export interface FamilyScenario {
  /** Synthetic, stable id such as "S01". Never a family or child name. */
  id: string;
  /** Generic description of the need. No personal details. */
  summary: string;
  /** Grade the child enters in the fall (K = 0, PreK = -1). */
  grade: number;
  age: number;
  /** Inclusive local dates (YYYY-MM-DD). */
  from: string;
  to: string;
  /** ISO weekdays (1 = Monday … 7 = Sunday) needed in the range. Defaults to Monday–Friday. */
  weekdays?: number[];
  /** Local clock times, e.g. "08:30" and "17:30". */
  dropOff: string;
  pickUp: string;
}

export interface BaselineScope {
  /** Community slugs to include. Empty or missing means every public community. */
  communities?: string[];
  /** A private pilot cohort: camp ids or slugs. Missing means the whole scope. */
  camps?: string[];
  campType?: CampType;
}

export interface BaselineOptions {
  year: number;
  /** Denver date the measurement describes (YYYY-MM-DD). */
  asOf: string;
  scope?: BaselineScope;
  /** A provider calendar observation at most this many days old counts as recent. */
  recentDays?: number;
  minOptions?: number;
  minProviders?: number;
  /** Reviewed care sheets by camp ID (lib/care-quote-repository.ts publishedCareRules, or a fixture). */
  careRules?: Record<string, CareRules[]>;
}

/** Each option passes these in order. Its stage is how many it passed. */
export const STAGES = ['dates', 'eligibility', 'hours', 'tuition', 'requiredCharges'] as const;

export const REASONS = [
  'no-session-on-date',
  'ineligible',
  'eligibility-unknown',
  'hours-unknown',
  'hours-short',
  'tuition-unknown',
  'extended-care-charge-not-recorded',
  'required-charges-not-recorded',
  'quote-incomplete',
] as const;
export type Reason = (typeof REASONS)[number];
export type MissingFact = Reason | 'single-provider';

export const MEASURES = [
  'scheduleFit',
  'scheduleFitWithTuition',
  'completeQuote',
  'scheduleFitRecentlyAvailable',
  'completeQuoteRecentlyAvailable',
] as const;
export type Measure = (typeof MEASURES)[number];

interface Result { stage: number; blocker: Reason | null; available: boolean }

/** Inclusive Denver dates: a provider calendar offer observed in this window counts as recent. */
export interface RecentWindow { since: string; until: string }

const DAY = 86_400_000;
const isoDay = (date: string) => Date.parse(`${date}T00:00:00Z`);
const daysBefore = (date: string, days: number) => new Date(isoDay(date) - days * DAY).toISOString().slice(0, 10);

/** A real calendar date in YYYY-MM-DD form. Rejects shapes like 2027-02-30 that Date would roll over. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = isoDay(value);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** Offered by the provider calendar within the window, never after the date the measurement describes. */
function recentlyOffered(session: CampSchedule, recent: RecentWindow) {
  const observed = session.booking?.observed?.slice(0, 10);
  return session.booking?.bookable === true && !!observed && observed >= recent.since && observed <= recent.until;
}
const covers = (s: CampSchedule, date: string) => !!s.startDate && s.startDate <= date && (s.endDate || s.startDate) >= date;

export function scenarioDates(scenario: FamilyScenario): string[] {
  const weekdays = scenario.weekdays ?? [1, 2, 3, 4, 5];
  const dates: string[] = [];
  for (let t = isoDay(scenario.from); t <= isoDay(scenario.to); t += DAY) {
    const weekday = new Date(t).getUTCDay() || 7;
    if (weekdays.includes(weekday)) dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

export function parseScenarios(value: unknown): FamilyScenario[] {
  if (!Array.isArray(value)) throw new Error('Scenarios must be a JSON array');
  const ids = new Set<string>();
  return value.map((raw, index) => {
    const s = raw as FamilyScenario;
    const where = `Scenario ${index + 1}`;
    if (typeof s?.id !== 'string' || !s.id || ids.has(s.id)) throw new Error(`${where}: missing or repeated id`);
    ids.add(s.id);
    if (!Number.isInteger(s.grade) || !Number.isInteger(s.age)) throw new Error(`${where}: grade and age must be integers`);
    if (![s.from, s.to].every(isCalendarDate) || s.from > s.to) {
      throw new Error(`${where}: from and to must be real dates in order`);
    }
    const dropOff = clockMinutes(s.dropOff), pickUp = clockMinutes(s.pickUp);
    if (dropOff === null || pickUp === null || dropOff >= pickUp) throw new Error(`${where}: dropOff must be before pickUp`);
    if (s.weekdays && !s.weekdays.every(d => Number.isInteger(d) && d >= 1 && d <= 7)) throw new Error(`${where}: weekdays are 1-7`);
    if (!scenarioDates(s).length) throw new Error(`${where}: no requested days`);
    return s;
  });
}

type Band = { minAge?: number | null; maxAge?: number | null; minGrade?: number | null; maxGrade?: number | null };
const within = (value: number, min?: number | null, max?: number | null) => (min ?? -Infinity) <= value && value <= (max ?? Infinity);

// A grade range is the provider's stated audience. Ages decide only when no grades are given.
function bandFits(band: Band, child: Pick<FamilyScenario, 'age' | 'grade'>): boolean | null {
  if (band.minGrade != null || band.maxGrade != null) return within(child.grade, band.minGrade, band.maxGrade);
  if (band.minAge != null || band.maxAge != null) return within(child.age, band.minAge, band.maxAge);
  return null;
}

// Only asks whether a band states any audience at all.
const NOBODY = { age: 0, grade: 0 };

/** Session-specific ages or grades take precedence over the camp's listing-wide groups. */
export function eligibility(session: CampSchedule, camp: Pick<Camp, 'ageGroups'>, child: Pick<FamilyScenario, 'age' | 'grade'>) {
  const own = bandFits(session, child);
  const results = own !== null ? [own] : camp.ageGroups.map(b => bandFits(b, child)).filter(r => r !== null);
  if (!results.length) return 'unknown' as const;
  return results.some(Boolean) ? 'eligible' as const : 'ineligible' as const;
}

/** Regular hours first. Listed early drop-off and late pickup can extend them, at a charge CampFit does not record. */
export function hoursFit(session: CampSchedule, dropOff: number, pickUp: number):
  { fits: true; extended: boolean } | { fits: false; reason: 'hours-unknown' | 'hours-short' } {
  const { start, end } = regularHours(session);
  if (start === null || end === null || start >= end) return { fits: false, reason: 'hours-unknown' };
  if (start <= dropOff && end >= pickUp) return { fits: true, extended: false };
  const early = clockMinutes(session.earlyDropOff);
  const late = clockMinutes(aftercareEnd(session));
  const from = early !== null && early < start ? early : start;
  const until = late ?? end;
  return from <= dropOff && until >= pickUp ? { fits: true, extended: true } : { fits: false, reason: 'hours-short' };
}

type CareBySeason = Record<string, CareRules[]> | undefined;
const sheetFor = (care: CareBySeason, camp: Pick<Camp, 'id'>, session: CampSchedule) =>
  care?.[camp.id]?.find((r) => r.season === Number(session.startDate?.slice(0, 4))) ?? null;

function sessionResult(camp: Camp, session: CampSchedule, scenario: FamilyScenario, recent: RecentWindow, care?: CareBySeason): Result {
  const available = recentlyOffered(session, recent);
  const eligible = eligibility(session, camp, scenario);
  if (eligible !== 'eligible') return { stage: 1, blocker: eligible === 'unknown' ? 'eligibility-unknown' : 'ineligible', available: false };
  // A reviewed care sheet decides hours and charges: the shared quote, for exactly the requested days.
  const rules = sheetFor(care, camp, session);
  if (rules) {
    const quote = quoteSession({
      campId: camp.id, pricing: camp.pricing, session, rules,
      request: { dropOff: clockMinutes(scenario.dropOff)!, pickUp: clockMinutes(scenario.pickUp)!, weekdays: (scenario.weekdays ?? WORKWEEK) as Weekday[],
        includeOptional: false, member: null, resident: null, dates: scenarioDates(scenario) },
    });
    if (quote.coverage !== 'full') return { stage: 2, blocker: quote.coverage === 'unknown' ? 'hours-unknown' : 'hours-short', available: false };
    if (quote.unresolved.includes('tuition-unknown')) return { stage: 3, blocker: 'tuition-unknown', available };
    if (quote.status !== 'complete') return { stage: 4, blocker: 'quote-incomplete', available };
    return { stage: 5, blocker: null, available };
  }
  const hours = hoursFit(session, clockMinutes(scenario.dropOff)!, clockMinutes(scenario.pickUp)!);
  if (!hours.fits) return { stage: 2, blocker: hours.reason, available: false };
  // A $0 estimate is a known amount (a free program), not missing tuition.
  if (sessionEstimate({ session, pricing: camp.pricing }) === null) return { stage: 3, blocker: 'tuition-unknown', available };
  // No structured required-fee or care-charge records exist yet (roadmap E).
  return { stage: 4, blocker: hours.extended ? 'extended-care-charge-not-recorded' : 'required-charges-not-recorded', available };
}

/** One listing as an option: every requested day needs a session that gets as far as the option does. */
export function evaluateOption(camp: Camp, scenario: FamilyScenario, recent: RecentWindow, care?: CareBySeason): Result {
  let worst: Result | null = null;
  let available = true;
  for (const date of scenarioDates(scenario)) {
    const results = camp.schedules.filter(s => covers(s, date)).map(s => sessionResult(camp, s, scenario, recent, care));
    const best = results.reduce<Result>((a, b) => (b.stage > a.stage ? b : a), { stage: 0, blocker: 'no-session-on-date', available: false });
    available &&= results.some(r => r.stage >= 3 && r.available);
    if (!worst || best.stage < worst.stage) worst = best;
  }
  return { ...worst!, available };
}

/**
 * Listings by the same provider count once toward the two-provider rule.
 * Null when a listing names no provider, organization or website host: it
 * still counts as an option, but never as a distinct provider.
 */
export function providerKey(camp: Pick<Camp, 'providerId' | 'organizationName' | 'websiteUrl'>): string | null {
  if (camp.providerId?.trim()) return `provider:${camp.providerId.trim()}`;
  const organization = camp.organizationName?.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (organization) return `organization:${organization}`;
  try {
    const host = new URL(camp.websiteUrl).hostname.replace(/^www\./, '');
    return host ? `host:${host}` : null;
  } catch {
    return null;
  }
}

const distinctProviders = (keys: (string | null)[]) => new Set(keys.filter((k): k is string => k !== null)).size;

const qualifies: Record<Measure, (r: Result) => boolean> = {
  scheduleFit: r => r.stage >= 3,
  scheduleFitWithTuition: r => r.stage >= 4,
  completeQuote: r => r.stage >= 5,
  scheduleFitRecentlyAvailable: r => r.stage >= 3 && r.available,
  completeQuoteRecentlyAvailable: r => r.stage >= 5 && r.available,
};

const tally = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map(k => [k, 0])) as Record<K, number>;

export function evaluateScenario(camps: Camp[], scenario: FamilyScenario, options: Required<Pick<BaselineOptions, 'minOptions' | 'minProviders'>> & { recent: RecentWindow; care?: CareBySeason }) {
  const results = camps.map(camp => ({ provider: providerKey(camp), result: evaluateOption(camp, scenario, options.recent, options.care) }));
  const count = (pass: (r: Result) => boolean) => {
    const passing = results.filter(r => pass(r.result));
    return { options: passing.length, providers: distinctProviders(passing.map(r => r.provider)) };
  };
  const met = (c: { options: number; providers: number }) => c.options >= options.minOptions && c.providers >= options.minProviders;
  const measures = Object.fromEntries(MEASURES.map(m => {
    const c = count(qualifies[m]);
    return [m, { ...c, met: met(c) }];
  })) as Record<Measure, { options: number; providers: number; met: boolean }>;

  const blockers = tally(REASONS);
  for (const { result } of results) if (result.blocker) blockers[result.blocker]++;

  // The missing fact is the first stage the core measure fails, named by the
  // most common reason options stopped there.
  let missingFact: MissingFact | null = null;
  if (!measures.completeQuote.met) {
    const failed = [1, 2, 3, 4, 5].find(stage => !met(count(r => r.stage >= stage)))!;
    if (count(r => r.stage >= failed).options >= options.minOptions) {
      missingFact = 'single-provider';
    } else {
      const stopped = tally(REASONS);
      for (const { result } of results) if (result.stage === failed - 1 && result.blocker) stopped[result.blocker]++;
      missingFact = REASONS.reduce<Reason>((a, b) => (stopped[b] > stopped[a] ? b : a), REASONS.find(r => stopped[r] > 0) ?? 'no-session-on-date');
    }
  }
  return { id: scenario.id, requestedDays: scenarioDates(scenario).length, candidates: camps.length, measures, missingFact, blockers };
}

/** The pilot cohort: public summer day camps in scope. */
export function selectCohort(camps: Camp[], scope: BaselineScope = {}) {
  const communities = new Set(scope.communities ?? []);
  const wanted = scope.camps ? new Set(scope.camps) : null;
  const campType = scope.campType ?? 'SUMMER_DAY';
  const seen = new Set<string>();
  return camps.filter(camp => camp.campType === campType &&
    (!communities.size || communities.has(camp.communitySlug)) &&
    (!wanted || wanted.has(camp.id) || wanted.has(camp.slug)) &&
    // A listing loaded twice (a repeated community) is still one option.
    !seen.has(camp.id) && !!seen.add(camp.id));
}

/** Session rows for the season, as in the December 19 public count. */
export function sessionBaseline(camps: Camp[], year: number, recent: RecentWindow, care?: CareBySeason) {
  const counts = {
    datedSessions: 0,
    withTimeRange: 0,
    withPriceSignal: 0,
    withTimeRangeAndPriceSignal: 0,
    withTuitionEstimate: 0,
    withCompleteQuote: 0,
    withLatePickupField: 0,
    withAftercareAfterRegularHours: 0,
    withEarlyDropOffField: 0,
    withKnownEligibility: 0,
    withRecentAvailability: 0,
    withReviewedCareRules: 0,
  };
  const unknown = { 'hours-unknown': 0, 'price-signal-missing': 0, 'tuition-unknown': 0, 'eligibility-unknown': 0, 'required-charges-not-recorded': 0, 'quote-incomplete': 0 };
  for (const camp of camps) {
    for (const session of camp.schedules.filter(s => s.startDate?.startsWith(`${year}-`))) {
      counts.datedSessions++;
      const { start, end } = regularHours(session);
      const timeRange = start !== null && end !== null && start < end;
      // A dollar signal can be a headline price: any session or listing-wide amount, including $0 (free).
      const price = camp.pricing.some(p => Number.isFinite(p.amount) && p.amount >= 0 && (!p.scheduleId || p.scheduleId === session.id));
      const tuition = sessionEstimate({ session, pricing: camp.pricing }) !== null;
      const eligible = bandFits(session, NOBODY) !== null || camp.ageGroups.some(b => bandFits(b, NOBODY) !== null);
      if (timeRange) counts.withTimeRange++; else unknown['hours-unknown']++;
      if (price) counts.withPriceSignal++; else unknown['price-signal-missing']++;
      if (timeRange && price) counts.withTimeRangeAndPriceSignal++;
      if (tuition) counts.withTuitionEstimate++; else unknown['tuition-unknown']++;
      if (session.latePickup?.trim()) counts.withLatePickupField++;
      if (aftercareEnd(session)) counts.withAftercareAfterRegularHours++;
      if (session.earlyDropOff?.trim()) counts.withEarlyDropOffField++;
      if (eligible) counts.withKnownEligibility++; else unknown['eligibility-unknown']++;
      if (recentlyOffered(session, recent)) counts.withRecentAvailability++;
      // Complete quote: a reviewed sheet, and every charge known for the regular day, Monday to Friday.
      const rules = sheetFor(care, camp, session);
      if (!rules) { unknown['required-charges-not-recorded']++; continue; }
      counts.withReviewedCareRules++;
      const quote = timeRange && quoteSession({ campId: camp.id, pricing: camp.pricing, session, rules,
        request: { dropOff: start!, pickUp: end!, weekdays: WORKWEEK, includeOptional: false, member: null, resident: null } });
      if (quote && quote.status === 'complete') counts.withCompleteQuote++; else unknown['quote-incomplete']++;
    }
  }
  return { ...counts, unknown };
}

export function pilotBaseline(camps: Camp[], scenarios: FamilyScenario[], options: BaselineOptions) {
  const recentDays = options.recentDays ?? 14;
  const minOptions = options.minOptions ?? 3;
  const minProviders = options.minProviders ?? 2;
  if (!isCalendarDate(options.asOf)) throw new Error('asOf must be a real YYYY-MM-DD date');
  if (!Number.isInteger(options.year) || options.year < 2000 || options.year > 2100) throw new Error('year must be a four-digit year');
  if (!Number.isInteger(recentDays) || recentDays < 0) throw new Error('recentDays must be a whole number');
  // Sessions are counted for one season, so every scenario must ask for days in it.
  scenarios.forEach((s, index) => {
    const years = new Set([s.from.slice(0, 4), s.to.slice(0, 4)]);
    if (years.size !== 1 || !years.has(String(options.year))) {
      throw new Error(`Scenario ${index + 1}: dated ${[...years].join('-')}, not the ${options.year} season; pass scenarios for ${options.year} or a matching --year`);
    }
  });
  const recent: RecentWindow = { since: daysBefore(options.asOf, recentDays), until: options.asOf };
  const communities = [...new Set(options.scope?.communities ?? [])].sort();
  const cohort = selectCohort(camps, { ...options.scope, communities });
  const rows = scenarios.map(s => evaluateScenario(cohort, s, { minOptions, minProviders, recent, care: options.careRules }));
  const met = tally(MEASURES);
  for (const row of rows) for (const m of MEASURES) if (row.measures[m].met) met[m]++;
  const missingFacts: Partial<Record<MissingFact, number>> = {};
  for (const row of rows) if (row.missingFact) missingFacts[row.missingFact] = (missingFacts[row.missingFact] ?? 0) + 1;
  return {
    kind: 'campfit-pilot-baseline',
    version: 1,
    asOf: options.asOf,
    year: options.year,
    rules: { minOptions, minProviders, recentAvailabilityDays: recentDays, recentSince: recent.since, recentUntil: recent.until },
    scope: {
      // Community slugs locally (publicView reduces them to a count). A private cohort list is reported by size, never echoed.
      communities: communities.length ? communities : 'all' as const,
      cohortListRequested: options.scope?.camps?.length ?? null,
      campType: options.scope?.campType ?? 'SUMMER_DAY',
    },
    cohort: {
      camps: cohort.length,
      providers: distinctProviders(cohort.map(providerKey)),
      campsWithoutProvider: cohort.filter(c => providerKey(c) === null).length,
      campsWithDatedSessions: cohort.filter(c => c.schedules.some(s => s.startDate?.startsWith(`${options.year}-`))).length,
    },
    sessions: sessionBaseline(cohort, options.year, recent, options.careRules),
    scenarios: { total: rows.length, met, missingFacts, rows },
  };
}
export type PilotBaseline = ReturnType<typeof pilotBaseline>;

/**
 * The report for public GitHub Actions logs (docs/public-workflow-privacy.md):
 * operator inputs never appear. Community slugs become a count, and scenario
 * rows are dropped unless they are the frozen scenarios in the repository,
 * because a custom file's ids are free text.
 */
export function publicView(report: PilotBaseline, frozenScenarios: boolean) {
  const { communities } = report.scope;
  return {
    ...report,
    scope: { ...report.scope, communities: communities === 'all' ? 'all' as const : { requested: communities.length } },
    scenarios: { ...report.scenarios, rows: frozenScenarios ? report.scenarios.rows : [] },
  };
}
export type PilotBaselineView = PilotBaseline | ReturnType<typeof publicView>;

/** Fill the fields a saved projection or a synthetic fixture may omit, then apply the public projection. */
export function projectFixtureCamps(rows: Partial<Camp>[], asOf: string): Camp[] {
  if (!isCalendarDate(asOf)) throw new Error('asOf must be a real YYYY-MM-DD date');
  const now = new Date(`${asOf}T19:00:00Z`); // midday in Denver
  // A calendar observation made after asOf did not exist yet: it can neither
  // offer a session nor hide one from the projection.
  const asOfObservations = (schedules: CampSchedule[] = []) => schedules.map(s =>
    s.booking?.observed && s.booking.observed.slice(0, 10) > asOf ? { ...s, booking: null } : s);
  return rows.map((row, index) => publicAvailability({
    id: `fixture-${index + 1}`, slug: `fixture-${index + 1}`, name: '', description: '', notes: null,
    campType: 'SUMMER_DAY', category: 'OTHER', campTypes: [], categories: [], state: null, zip: null,
    websiteUrl: '', interestingDetails: null, city: '', region: null, communitySlug: 'synthetic',
    displayName: '', neighborhood: '', address: '', latitude: null, longitude: null, lunchIncluded: false,
    registrationOpenDate: null, registrationOpenTime: null, registrationStatus: 'UNKNOWN',
    dataConfidence: 'PLACEHOLDER', lastVerifiedAt: null, sourceUrl: null, ageGroups: [], pricing: [],
    ...row,
    schedules: asOfObservations(row.schedules),
  } as Camp, now));
}
