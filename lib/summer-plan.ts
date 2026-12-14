import { planOverview } from '@kontourai/directory';
import { regularHours } from './public-availability';
import { SUMMER_WEEKS, type CampPricing, type CampSchedule } from './types';

type Item = { session: CampSchedule; pricing: CampPricing[] };
const overlap = (s: CampSchedule, start: string, end: string) =>
  s.startDate <= end && (s.endDate || s.startDate) >= start;

// Compare one child's schedule. Gaps in a date range and unknown hours
// can make overlaps uncertain, so the UI calls these possible conflicts.
export function mayConflict(a: CampSchedule, b: CampSchedule) {
  if (a.id === b.id || !overlap(a,b.startDate,b.endDate || b.startDate)) return false;
  if (a.hoursGuide || b.hoursGuide) return true;
  const x = regularHours(a), y = regularHours(b);
  if (x.start === null || x.end === null || y.start === null || y.end === null ||
      x.start >= x.end || y.start >= y.end) return true;
  return x.start < y.end && y.start < x.end;
}

export function sessionEstimate({ session, pricing }: Item) {
  const linked = pricing.filter(p => p.scheduleId === session.id);
  const rates = linked.length ? linked : pricing.filter(p => !p.scheduleId);
  const days = 1 + (Date.parse(session.endDate || session.startDate) - Date.parse(session.startDate)) / 86400000;
  // Never assume membership or apply a shorter program's rate. A date range
  // alone cannot disambiguate two tracks with different tuition.
  const estimates = rates.flatMap(rate => {
    if (/\b(?:members?|membership|deposit|discount|early bird|scholarship|add-on|through|before)\b/i.test(rate.label) &&
        !/\bnon[- ]?members?\b/i.test(rate.label)) return [];
    if (rate.durationWeeks && Math.ceil(days / 7) !== rate.durationWeeks) return [];
    const duration = /\b(one|two|three|four|five|six|seven|\d+)[ -](day|week)s?\b/i.exec(rate.label);
    if (duration) {
      const length = Number(duration[1]) || ['','one','two','three','four','five','six','seven'].indexOf(duration[1].toLowerCase());
      if (length !== (duration[2].toLowerCase() === 'week' ? Math.ceil(days / 7) : days)) return [];
    }
    if (rate.amount < 0 || !Number.isFinite(rate.amount) || rate.ageQualifier || rate.discountNotes) return [];
    if (rate.unit === 'PER_SESSION' || (linked.length && ['PER_CAMP','FLAT'].includes(rate.unit))) return [rate.amount];
    if (rate.unit === 'PER_DAY' && days === 1) return [rate.amount];
    if (rate.unit === 'PER_WEEK' && days >= 2 && days <= 7) return [rate.amount];
    return [];
  });
  return new Set(estimates).size === 1 ? estimates[0] : null;
}

export function summerPlan(items: Item[]) {
  const unique = [...new Map(items.map(item => [item.session.id,item])).values()];
  const { conflicts, subtotal, unpriced: unknown } = planOverview([], unique, {
    id: item => item.session.id,
    cost: item => {
      const estimate = sessionEstimate(item);
      return estimate === null ? null : Math.round(estimate * 100);
    },
    conflicts: (a,b) => mayConflict(a.session,b.session),
    covers: ({session}, day) => overlap(session,day,day),
  });
  const total = subtotal / 100;
  const weeks = SUMMER_WEEKS.map(week => {
    const sessions = unique.filter(({session}) => overlap(session,week.start,week.end));
    const days = Array.from({length:5}, (_,i) => {
      const day = new Date(Date.parse(week.start) + i * 86400000).toISOString().slice(0,10);
      return sessions.some(({session}) => overlap(session,day,day));
    });
    return { ...week, days, count: sessions.length, conflict: sessions.some(({session}, i) =>
      conflicts.has(session.id) && sessions.slice(0,i).some(other => mayConflict(other.session,session))) };
  });
  return { weeks, total, unknown, conflicts, count: unique.length };
}
