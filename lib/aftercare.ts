import { clockMinutes, canonicalTime } from './ingestion/session-time';
import type { CampSchedule } from './types';

export const pickupTimes = ['listed', '4:00 PM', '4:30 PM', '5:00 PM', '5:30 PM', '6:00 PM'] as const;
export type PickupTime = (typeof pickupTimes)[number];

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
