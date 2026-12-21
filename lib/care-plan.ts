import { coverage, leastCostCover } from '@kontourai/directory';
import { regularHours } from './public-availability';
import { mayConflict, sessionEstimate } from './summer-plan';
import type { Camp, CampSchedule } from './types';

export interface Care {
  grade: number | null;
  age: number | null;
  activity: string;
  budget: number | null;
  start: number;
  end: number;
  days: number[];
}
type Option = { camp: Camp; session: CampSchedule; chosen?: boolean };
/** Final basket totals (lib/care-quote.ts basketTotals). Null: not every item is quoted. */
type Totals = (items: Option[]) => { complete: boolean; knownCents: number } | null;
const covers = (s: CampSchedule, day: string) => s.startDate <= day && (s.endDate || s.startDate) >= day;
function windowFor({ camp, session }: Option) {
  const { start, end } = regularHours(session);
  return camp.campType === 'SUMMER_DAY' && start !== null && end !== null ? { start, end } : null;
}

export function matchesCare(camp: Camp, care: Care) {
  if (
    care.activity &&
    !(camp.categories?.length ? camp.categories : [camp.category]).some((a) => a === care.activity)
  )
    return false;
  if (care.age === null && care.grade === null) return true;
  return camp.ageGroups.some((g) => {
    const age = g.minAge !== null || g.maxAge !== null;
    const grade = g.minGrade !== null || g.maxGrade !== null;
    return (
      ((age && care.age !== null) || (grade && care.grade !== null)) &&
      (!age || (care.age !== null && (g.minAge ?? 0) <= care.age && (g.maxAge ?? 100) >= care.age)) &&
      (!grade || (care.grade !== null && (g.minGrade ?? -1) <= care.grade && (g.maxGrade ?? 20) >= care.grade))
    );
  });
}

export function careWeek(start: string, options: Option[], care: Care, opts: { totals?: Totals } = {}) {
  const days = care.days.map((i) => new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10));
  const planned = options.filter((o) => o.chosen);
  const dayStatus = days.map((day) =>
    coverage(care, planned.filter((o) => covers(o.session, day)).map(windowFor)),
  );
  // Use all five dates in conflict checks, including days a parent didn't request.
  // Exclude sessions extending beyond this week so comparisons are like for like.
  const friday = new Date(Date.parse(start) + 4 * 86400000).toISOString().slice(0, 10);
  const relevant = planned.filter((o) => days.some((day) => covers(o.session, day)));
  const keep = planned.filter((o) => !relevant.includes(o));
  const candidates = options.filter(
    (o) =>
      o.session.startDate >= start &&
      (o.session.endDate || o.session.startDate) <= friday &&
      coverage(care, [windowFor(o)]) === 'full' &&
      matchesCare(o.camp, care) &&
      ['OPEN', 'COMING_SOON'].includes(o.camp.registrationStatus) &&
      !keep.some((p) => mayConflict(p.session, o.session)),
  );
  const cost = (o: Option) => {
    const price = sessionEstimate({ session: o.session, pricing: o.camp.pricing });
    return price === null ? null : Math.round(price * 100);
  };
  // Fill optional days with zero-cost placeholders. This lets the optimizer
  // rule out overlaps on optional days without losing a valid second choice.
  const all = Array.from({ length: 5 }, (_, i) =>
    new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
  );
  const optional = all.filter((day) => !days.includes(day));
  const solution = leastCostCover<Option | string>(
    all,
    [...candidates, ...optional],
    (o) => (typeof o === 'string' ? [o] : all.filter((day) => covers(o.session, day))),
    (o) => (typeof o === 'string' ? 0 : cost(o)),
  );
  const best = solution && {
    cost: solution.cost,
    items: solution.items.filter((o): o is Option => typeof o !== 'string'),
  };
  const comparable =
    dayStatus.every((status) => status === 'full') &&
    relevant.every((o) => candidates.includes(o) && cost(o) !== null);
  const total = comparable ? relevant.reduce((n, o) => n + cost(o)!, 0) : null;
  let savings = best && total !== null && total > best.cost ? (total - best.cost) / 100 : null;
  let withinBudget = best && care.budget !== null ? best.cost <= 100 * care.budget : null;
  if (opts.totals && best) {
    // Fees can span choices (a season fee, a shared bundle), so tuition is not additive. Compare the final
    // totals of the current plan and the bounded alternative, and claim nothing unless both are complete.
    const current = comparable ? opts.totals(planned) : null;
    const alternative = opts.totals([...keep, ...best.items]);
    savings = current?.complete && alternative?.complete && alternative.knownCents < current.knownCents
      ? (current.knownCents - alternative.knownCents) / 100 : null;
    const own = care.budget === null ? null : opts.totals(best.items);
    withinBudget = own?.complete ? own.knownCents <= 100 * care.budget! : null;
  }
  return { dayStatus, best, savings, withinBudget };
}
