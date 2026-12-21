/**
 * Premium household planning (docs/household-planner.md#premium): for each
 * camper and week with open days, the parent's own saved sessions that would
 * fill them, best first, and every clash across campers in one list. Pure and
 * client-safe, built only on householdView: it never invents a session, a
 * seat or a status. Availability comes from the observed status the server
 * already shows on camp pages (lib/session-availability.ts); a session with
 * no fresh status is "not tracked", never open.
 */
import type { ChipKind } from './session-availability';
import {
  addDays, eligibility, uncovered,
  type Camper, type Eligibility, type Household, type HouseholdView, type Interval, type PlanOption,
} from './household-plan';
import { regularHours } from './public-availability';

/** What the server lets this viewer see about one saved session. */
export type SessionSignal = {
  kind: ChipKind;
  /** The reopen alert may be started for this session (feed source, alerts in scope). */
  watchable: boolean;
  watch: 'ACTIVE' | 'PAUSED' | null;
};
export type Signals = Record<string, SessionSignal>;

/** How sure the fit is: every open hour covered, or hours not listed. */
export type Fit = 'full' | 'hours-unknown';

export type Alternative = {
  option: PlanOption;
  /** Open days this session would fill (in this week). */
  fills: string[];
  fit: Fit;
  eligible: Eligibility;
  /** Overlaps a session the camper already attends on one of its days. */
  clash: boolean;
  /** Already on the plan as waitlisted or a backup. */
  current: 'WAITLISTED' | 'BACKUP' | null;
  signal: SessionSignal | null;
};

export type OpenWeek = {
  camper: Camper;
  week: string;
  /** Days with a gap or part-covered window for this camper. */
  days: string[];
  alternatives: Alternative[];
};

export type Clash =
  | { kind: 'overlap'; date: string; camper: Camper; names: string[] }
  | { kind: 'pickup'; date: string; campers: number[]; time: number };

export type HouseholdFixes = {
  open: OpenWeek[];
  clashes: Clash[];
  /** Full or waitlisted sessions among the alternatives that can be watched and are not yet. */
  watchable: string[];
};

export const ALTERNATIVES_PER_WEEK = 3;

const covers = (s: PlanOption['session'], date: string) => s.startDate <= date && (s.endDate || s.startDate) >= date;
const hoursOf = (o: PlanOption): Interval | null => {
  const { start, end } = regularHours(o.session);
  return start !== null && end !== null && start < end ? [start, end] : null;
};
export const optionName = (o: PlanOption) => [o.camp.name, o.session.label !== o.camp.name && o.session.label].filter(Boolean).join(' · ');

/** Open first; not tracked is neutral; full and waitlist still fill a week once a seat opens; closed never offered. */
const AVAILABILITY_RANK: Record<ChipKind | 'none', number> = { open: 0, soon: 1, none: 2, unknown: 2, check: 2, waitlist: 3, full: 4, closed: 9 };

/**
 * Rank alternatives: more open days filled, a known full fit, no clash with
 * what the camper attends, better availability, known eligibility, then
 * earlier start and name so the order is stable.
 */
function rank(a: Alternative, b: Alternative) {
  return b.fills.length - a.fills.length
    || Number(a.fit !== 'full') - Number(b.fit !== 'full')
    || Number(a.clash) - Number(b.clash)
    || AVAILABILITY_RANK[a.signal?.kind ?? 'none'] - AVAILABILITY_RANK[b.signal?.kind ?? 'none']
    || Number(a.eligible !== 'yes') - Number(b.eligible !== 'yes')
    || a.option.session.startDate.localeCompare(b.option.session.startDate)
    || optionName(a.option).localeCompare(optionName(b.option));
}

export function householdFixes(household: Household, view: HouseholdView, options: PlanOption[], signals: Signals = {}): HouseholdFixes {
  const open: OpenWeek[] = [];
  const clashes: Clash[] = [];
  const campers = [...household.campers].sort((a, b) => a.ordinal - b.ordinal);
  for (const week of view.weeks) {
    for (const [i, camper] of campers.entries()) {
      const cells = week.days.map((d) => d.cells[i]).filter((c) => c && c.camper.id === camper.id);
      const openCells = cells.filter((c) => c.status === 'gap' || c.status === 'partial');
      if (openCells.length) {
        const mine = household.assignments.filter((a) => a.camper === camper.id);
        const attending = new Set(mine.filter((a) => a.status === 'PLANNED' || a.status === 'REGISTERED').map((a) => a.save + '\u0000' + a.session));
        const alternatives: Alternative[] = [];
        for (const option of options) {
          const key = option.save + '\u0000' + option.session.id;
          if (attending.has(key)) continue;
          const signal = signals[option.session.id] ?? null;
          if (signal?.kind === 'closed') continue;
          const eligible = eligibility(camper, option);
          if (eligible === 'no') continue;
          const hours = hoursOf(option);
          // A listed day fills only when its hours reach every open stretch; unlisted hours say so instead.
          const fills = openCells.filter((c) => covers(option.session, c.date) && (!hours || c.gaps.every((g) => !uncovered(g, [hours]).length)));
          if (!fills.length) continue;
          // Overlap with a session the camper already attends, on any weekday of this week the alternative runs.
          const clash = cells.some((c) => covers(option.session, c.date) && [...c.confirmed, ...c.planned].some((p) =>
            !p.hours || !hours || (p.hours[0] < hours[1] && hours[0] < p.hours[1])));
          const current = mine.find((a) => a.save === option.save && a.session === option.session.id)?.status;
          alternatives.push({
            option, fills: fills.map((c) => c.date), fit: hours ? 'full' : 'hours-unknown', eligible, clash,
            current: current === 'WAITLISTED' || current === 'BACKUP' ? current : null, signal,
          });
        }
        alternatives.sort(rank);
        open.push({ camper, week: week.start, days: openCells.map((c) => c.date), alternatives: alternatives.slice(0, ALTERNATIVES_PER_WEEK) });
      }
    }
    for (const day of week.days) {
      for (const c of day.cells) {
        if (!c.overlap) continue;
        clashes.push({ kind: 'overlap', date: day.date, camper: c.camper, names: [...c.confirmed, ...c.planned].map((p) => optionName(p.option)) });
      }
      if (day.pickup && !day.resolved) clashes.push({ kind: 'pickup', date: day.date, campers: day.pickup.campers, time: day.pickup.time });
    }
  }
  const watchable = [...new Set(open.flatMap((w) => w.alternatives)
    .filter((a) => a.signal?.watchable && !a.signal.watch && (a.signal.kind === 'full' || a.signal.kind === 'waitlist'))
    .map((a) => a.option.session.id))];
  return { open, clashes, watchable };
}

/** Last weekday of a week, for labels. */
export const weekEnd = (monday: string) => addDays(monday, 4);
