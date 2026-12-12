import { denverDate, getEffectiveStatus, type Camp } from './types';

export function currentSessions<T extends { startDate: string; endDate: string | null }>(
  schedules: T[], today = denverDate(),
): T[] {
  return schedules.filter(({ startDate, endDate }) =>
    startDate && startDate !== '1970-01-01' && (endDate || startDate) >= today &&
    (!endDate || endDate >= startDate));
}

/** Project the recorded history into the information a family can use today.
 * Staff review and ingestion always work from the full original record. */
export function publicAvailability(camp: Camp, today = denverDate()): Camp {
  const schedules = currentSessions(camp.schedules, today);
  const opening = camp.registrationOpenDate;
  const closing = camp.registrationCloseDate ?? null;
  let status = getEffectiveStatus(camp.registrationStatus, opening, closing, today);
  // A past opening date on its own cannot establish availability this season.
  const hasWindow = (opening && opening >= today) || (closing && closing >= today);
  if (!schedules.length && !hasWindow && status !== 'CLOSED' &&
      (camp.dataConfidence !== 'VERIFIED' || camp.schedules.length || opening)) {
    status = 'UNKNOWN';
  }
  const showOpening = opening && opening >= today && status !== 'CLOSED';
  return {
    ...camp,
    schedules,
    registrationStatus: status,
    registrationOpenDate: showOpening ? opening : null,
    registrationOpenTime: showOpening ? camp.registrationOpenTime : null,
  };
}
