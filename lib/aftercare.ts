import { clockMinutes, canonicalTime } from './ingestion/session-time';
import type { CampSchedule } from './types';

type Afternoon = `${number}:${number} PM`;
export type PickupTime = 'listed' | Afternoon;

// Saved searches must survive changes to which hours providers currently offer.
function afternoon(value: unknown): value is Afternoon {
  return typeof value === 'string' && canonicalTime(value) === value && (clockMinutes(value) ?? 0) > 720;
}

export function isPickupTime(value: unknown): value is PickupTime {
  return value === 'listed' || afternoon(value);
}

export function pickupOptions(times: (string | null)[], selected?: PickupTime): PickupTime[] {
  const available = new Set(times.filter(afternoon));
  // A filter restored from history must remain visible and removable even after a schedule change.
  if (afternoon(selected)) available.add(selected);
  if (!available.size && selected !== 'listed') return [];
  return ['listed', ...Array.from(available).sort((a, b) => clockMinutes(a)! - clockMinutes(b)!)];
}

export function aftercareLabel(value: PickupTime) {
  return value === 'listed' ? 'Aftercare listed' : `Aftercare until ${value} or later`;
}

// Late regular hours alone are not evidence of a separate care option.
export function aftercareEnd(session: Pick<CampSchedule, 'latePickup' | 'endTime' | 'hoursGuide'>) {
  const time = canonicalTime(session.latePickup);
  const pickup = clockMinutes(time);
  const end = clockMinutes(session.endTime ?? session.hoursGuide?.end);
  return pickup !== null && pickup > 720 && (end === null || pickup > end) ? time : null;
}

export function coversPickup(end: string | null, minimum: PickupTime) {
  const until = clockMinutes(end);
  return until !== null && (minimum === 'listed' || until >= (clockMinutes(minimum) ?? Infinity));
}
