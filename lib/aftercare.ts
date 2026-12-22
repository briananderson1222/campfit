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

export function pickupOptions(pickups: (Pickup | null | undefined)[], selected?: PickupTime): PickupTime[] {
  const found = pickups.filter((p) => !!p);
  const available = new Set<Afternoon>(found.map((p) => p.until).filter(afternoon));
  // A filter restored from history must remain visible and removable even after a schedule change.
  if (afternoon(selected)) available.add(selected);
  return [
    ...(selected === 'listed' || found.some((p) => p.care) ? (['listed'] as const) : []),
    ...Array.from(available).sort((a, b) => clockMinutes(a)! - clockMinutes(b)!),
  ];
}

export function aftercareLabel(value: PickupTime) {
  return value === 'listed' ? 'Aftercare listed' : `Pickup at ${value} or later`;
}

// Late regular hours alone are not evidence of a separate care option.
export function aftercareEnd(session: Pick<CampSchedule, 'latePickup' | 'endTime' | 'hoursGuide'>) {
  const time = canonicalTime(session.latePickup);
  const pickup = clockMinutes(time);
  const end = clockMinutes(session.endTime ?? session.hoursGuide?.end);
  return pickup !== null && pickup > 720 && (end === null || pickup > end) ? time : null;
}

/** The latest a family can collect a camper. `care` marks a separate late pickup, not the regular day. */
export type Pickup = { until: string; care: boolean };

// A camp that runs until 6 PM on its own suits a parent as well as one that
// sells care until then. Morning starts only, so an evening class never counts.
export function latestPickup(
  session: Pick<CampSchedule, 'latePickup' | 'startTime' | 'endTime' | 'hoursGuide'>,
): Pickup | null {
  const care = aftercareEnd(session);
  if (care) return { until: care, care: true };
  const start = clockMinutes(canonicalTime(session.startTime ?? session.hoursGuide?.start));
  const until = canonicalTime(session.endTime ?? session.hoursGuide?.end);
  const end = clockMinutes(until);
  return until && start !== null && start < 720 && end !== null && end >= 960 ? { until, care: false } : null;
}

export function coversPickup(pickup: Pickup | null, minimum: PickupTime) {
  if (!pickup) return false;
  return minimum === 'listed' ? pickup.care : (clockMinutes(pickup.until) ?? 0) >= (clockMinutes(minimum) ?? Infinity);
}
