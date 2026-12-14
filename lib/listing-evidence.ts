import { evidenceCoverage } from '@kontourai/directory';
import { isCampVerified } from './trust';
import type { Camp } from './types';
import { seasonSessions } from './season-coverage';

type Listing = Pick<Camp, 'dataConfidence' | 'lastVerifiedAt' | 'schedules'> & {
  dateChecks?: Record<string, string>;
};

export function dateEvidence(camp: Listing, sessions = camp.schedules) {
  return evidenceCoverage(sessions, (s) => typeof camp.dateChecks?.[s.id] === 'string', {
    verified: isCampVerified(camp),
  });
}

// Compare only dates for the planning year. A provider's old schedule
// cannot move them ahead of camps with current dates.
export function listingRank(camp: Listing) {
  const rows = seasonSessions(camp);
  return { verified: 0, checked: 1, partial: 2, unconfirmed: 3, pending: 4, review: 5 }[
    dateEvidence(camp, rows).status
  ];
}

export function checkedDays(camp: Pick<Camp, 'schedules'>, checks: ReadonlyMap<string, string>) {
  return Object.fromEntries(
    camp.schedules.flatMap(({ id }) => {
      const day = checks.get(id);
      return day ? [[id, day]] : [];
    }),
  ) as Record<string, string>;
}
