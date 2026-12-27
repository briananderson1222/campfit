import { compareSnapshots, prepareIdentity } from '@kontourai/directory';
import { plainLabel } from '@/lib/ingestion/plain-label';
import type { IncomingScheduleSnapshot } from './session-identity';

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

type Snapshot = { scope: Scope; sessions: readonly Session[]; extent: 'full' | 'limited'; count?: number };
type Capture = Snapshot & { observedAt: number };

function snapshot({ scope: { providerId, campId, seasonYear, sourceBinding }, sessions, ...metadata }: Snapshot) {
  const ids = [providerId, campId, sourceBinding];
  const valid = ids.every(id => typeof id === 'string') &&
    Number.isInteger(seasonYear) && seasonYear >= 1000 && seasonYear <= 9999;
  return { ...metadata, rows: sessions, scope: valid ? [...ids, seasonYear] : [] };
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
  const year = expected.scope.seasonYear;
  return compareSnapshots<Session>({
    now, maxAge, fields: ['startTime', 'endTime', 'feeCents'],
    expected: snapshot(expected),
    capture: capture && { ...snapshot(capture), observedAt: capture.observedAt },
    prepare(saved, incoming) {
      const keyOf = prepareIdentity(saved, incoming, row => {
        const { label, startDate, endDate, startTime, endTime } = row;
        const name = plainLabel(label);
        const identified = name && !name.includes('|') && seasonDay(startDate, year) && seasonDay(endDate, year) &&
          endDate >= startDate && !startTime?.includes('|') && !endTime?.includes('|');
        return identified ? [name.toLowerCase(), startDate, endDate] : [];
      }, row => [row.startTime?.trim(), row.endTime?.trim()]);
      return row => {
        const { startTime, endTime, feeCents } = row;
        return {
          key: keyOf(row),
          values: {
            startTime: startTime?.trim(),
            endTime: endTime?.trim(),
            feeCents: feeCents !== null && Number.isSafeInteger(feeCents) && feeCents >= 0 ? feeCents : null,
          },
        };
      };
    },
  });
}
