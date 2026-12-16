import { releasePrediction, type ReleaseObservation } from '@kontourai/directory';
import { denverDate, summerYear } from '@/lib/types';

// One complete capture of the saved provider page on the current binding.
// `found` lists the seasons whose dates appeared in a captured, error-free,
// non-monitor page of that check, with the capture that showed them.
// `clean` means every page of that check was read without an error.
export type ReleaseCheck = { at: string | Date; found?: { year: number; hash: string }[] | null; clean?: boolean };

const day = 86400000;
// The previous complete check must be recent for "first seen" to bound a
// release. A longer gap only says when we looked, so it is not evidence.
export const releaseGap = 15 * day;

// A season counts only when a clean check that looked for that season's
// dates and found none is followed, within the gap, by a captured check that
// found them. Registration dates, crawl times and staff notes never count.
export function releaseObservations(checks: readonly ReleaseCheck[] | null | undefined): ReleaseObservation[] {
  const rows = (checks ?? [])
    .map((c) => ({ at: new Date(c.at).getTime(), found: Array.isArray(c.found) ? c.found : [], clean: c.clean === true }))
    .filter((c) => Number.isFinite(c.at))
    .sort((a, b) => a.at - b.at);
  const seen = new Map<number, ReleaseObservation>();
  for (let i = 1; i < rows.length; i++) {
    const before = rows[i - 1],
      after = rows[i];
    // A failed link could have hidden dates, so only a clean miss counts.
    if (after.at - before.at > releaseGap || !before.clean) continue;
    const searched = summerYear(new Date(before.at));
    for (const hit of after.found) {
      if (
        !hit || !Number.isSafeInteger(hit.year) || hit.year !== searched ||
        summerYear(new Date(after.at)) !== hit.year || typeof hit.hash !== 'string' || !hit.hash ||
        before.found.some((f) => f?.year === hit.year) || seen.has(hit.year)
      )
        continue;
      seen.set(hit.year, { season: hit.year, date: denverDate(new Date(after.at)), capture: hit.hash });
    }
  }
  return [...seen.values()];
}

// The instant of local midnight in Denver for a calendar date.
export function denverMidnight(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  for (const hour of [6, 7]) {
    const at = Date.UTC(y, m - 1, d, hour);
    const local = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Denver', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(at);
    if (denverDate(new Date(at)) === date && local === '00:00') return at;
  }
  throw new RangeError('Invalid date');
}

// Scheduling guidance only. A prediction never becomes a session date,
// registration date or announcement. It needs at least two independent,
// agreeing past seasons and is otherwise inert.
export function releaseTiming(checks: readonly ReleaseCheck[] | null | undefined, now: number) {
  const prediction = releasePrediction(releaseObservations(checks), {
    season: summerYear(new Date(now)),
    today: denverDate(new Date(now)),
  });
  if (prediction.status !== 'predicted' || prediction.phase === 'after')
    return { status: prediction.status, phase: prediction.status === 'predicted' ? prediction.phase : null,
      opening: null, within: false, seasons: prediction.seasons };
  return {
    status: prediction.status,
    phase: prediction.phase,
    opening: denverMidnight(prediction.start),
    within: prediction.phase === 'within',
    seasons: prediction.seasons,
    start: prediction.start,
    end: prediction.end,
  };
}
