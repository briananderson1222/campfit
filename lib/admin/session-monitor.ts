import { defineMonitor } from '@kontourai/directory';
import { plainLabel } from '@/lib/ingestion/plain-label';
import { sessionMatchKey, type IncomingScheduleSnapshot } from './session-identity';

type Scope = {
  providerId: string;
  campId: string;
  seasonYear: number;
  /** Identifies the provider page, selection and fee basis used for this read. */
  sourceBinding: string;
};

type Session = Pick<IncomingScheduleSnapshot, 'label' | 'startDate' | 'endDate' | 'startTime' | 'endTime'> & {
  /** Only an explicitly linked session fee on the same terms. No camp-wide fallback. */
  feeCents: number | null;
};

type Snapshot = { scope: Scope; sessions: readonly Session[] };
type Capture = Snapshot & { observedAt: number; extent: 'full' | 'limited' };

function binding({ providerId, campId, seasonYear, sourceBinding }: Scope) {
  const parts = [providerId, campId, sourceBinding];
  if (parts.some(part => typeof part !== 'string' || !part || part.trim() !== part) ||
      !Number.isInteger(seasonYear) || seasonYear < 1000 || seasonYear > 9999) return '';
  return JSON.stringify([...parts, seasonYear]);
}

function seasonDay(day: string | null, year: number): day is string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(String(year))) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/**
 * Compare two complete sets for one camp. Supply capture scope from the read
 * itself, independently of the requested scope. Capture timestamps and maximum age use milliseconds.
 * Results refer only to input positions. Missing rows need staff review.
 */
export function reviewSessions(expected: Snapshot, capture: Capture | null, now: number, maxAge: number) {
  const observed = capture?.sessions ?? [];
  const year = expected.scope.seasonYear;
  // Directory checks the capture before calling either projection. Delay the
  // scan for duplicate labels until that check passes, including on empty sets.
  let keyOf: ReturnType<typeof sessionMatchKey> | undefined;
  function project(row: Session) {
    keyOf ??= sessionMatchKey(observed, expected.sessions);
    const { label, startDate, endDate, startTime, endTime, feeCents } = row;
    const name = plainLabel(label);
    const identified = name && !name.includes('|') && seasonDay(startDate, year) && seasonDay(endDate, year) &&
      endDate >= startDate && !startTime?.includes('|') && !endTime?.includes('|');
    return {
      key: identified ? keyOf(row) : null,
      values: {
        startTime: startTime?.trim(),
        endTime: endTime?.trim(),
        feeCents: feeCents !== null && Number.isSafeInteger(feeCents) && feeCents >= 0 ? feeCents : null,
      },
    };
  }
  const compare = defineMonitor({
    fields: ['startTime', 'endTime', 'feeCents'], maxAge, expected: project, observed: project,
  });
  return compare({
    binding: binding(expected.scope), now,
    capture: capture && {
      binding: binding(capture.scope), observedAt: capture.observedAt, extent: capture.extent,
    },
    expected: expected.sessions, observed,
  });
}
