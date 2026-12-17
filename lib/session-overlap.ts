import type { CampSchedule } from './types';

type Session = Pick<CampSchedule, 'id' | 'label' | 'startDate' | 'endDate' | 'startTime' | 'endTime'>;

// "Week 3" and "Week 4" are one numbered series: a counting word and a
// number at the start of the name. A provider means those to follow one
// another. When two of them share days without being the same days, the
// provider's page most likely has a typing mistake in one. CampFit shows what
// the provider wrote and says so, and never guesses which is right.
// "Ages 5–8" and "Ages 9–12" are not a series, and neither are named programs.
const NUMBERED = /^(week|wk|session|camp|block|term|part|round)\s*#?\s*(\d+)/;
function series(label: string): { word: string; number: number } | undefined {
  const match = NUMBERED.exec(label.trim().toLowerCase());
  return match ? { word: match[1]!, number: Number(match[2]) } : undefined;
}

/**
 * Sessions in one numbered series whose dates overlap, by session id, each
 * with the label of the session it overlaps. Sessions at different hours, or
 * on exactly the same days, are separate offerings and are left alone.
 * Keep in step with OVERLAPPING_SERIES_SQL in lib/admin/refresh-plan.ts.
 */
export function overlappingSeries(sessions: readonly Session[]): Map<string, string> {
  const found = new Map<string, string>();
  for (let i = 0; i < sessions.length; i++) {
    for (let j = i + 1; j < sessions.length; j++) {
      const [a, b] = [sessions[i]!, sessions[j]!];
      const [aEnd, bEnd] = [a.endDate || a.startDate, b.endDate || b.startDate];
      const [first, second] = [series(a.label), series(b.label)];
      if (!first || !second || first.word !== second.word || first.number === second.number) continue;
      if ((a.startTime ?? null) !== (b.startTime ?? null) || (a.endTime ?? null) !== (b.endTime ?? null)) continue;
      if (a.startDate > bEnd || b.startDate > aEnd || (a.startDate === b.startDate && aEnd === bEnd)) continue;
      if (!found.has(a.id)) found.set(a.id, b.label.trim());
      if (!found.has(b.id)) found.set(b.id, a.label.trim());
    }
  }
  return found;
}
