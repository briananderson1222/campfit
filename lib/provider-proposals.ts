import { createHash } from 'node:crypto';
import { canonicalTime } from './ingestion/session-time';

// Project only public listing fields. Never serialize raw diffs, excerpts, notes,
// contact details, snapshots or staff-only fields to the representative.
const fields = {
  name: 'Camp name',
  organizationName: 'Organization',
  city: 'City',
  neighborhood: 'Neighborhood',
  state: 'State',
  zip: 'ZIP',
  address: 'Address',
  registrationOpenDate: 'Registration opens',
  registrationCloseDate: 'Registration closes',
  registrationStatus: 'Registration',
  lunchIncluded: 'Lunch included',
  campType: 'Camp type',
  category: 'Category',
  schedules: 'Sessions',
  pricing: 'Prices',
  ageGroups: 'Ages and grades',
  description: 'Description',
};
function text(value: unknown, max = 160) {
  if (typeof value !== 'string' || value.length > max || /@|https?:|\p{Cf}/iu.test(value)) return '';
  return value.replace(/\s+/g, ' ').trim();
}
function amount(n: unknown) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? String(n) : '';
}
function rows(field: string, value: unknown): string[] {
  if (!['schedules', 'pricing', 'ageGroups'].includes(field)) {
    if (typeof value === 'boolean') return [value ? 'Yes' : 'No'];
    return [text(value, field === 'description' ? 1800 : 200)].filter(Boolean);
  }
  if (!Array.isArray(value)) return [];
  if (value.length > 50) return [];
  return value.flatMap((s) => {
    if (!s || typeof s !== 'object') return [];
    if (field === 'pricing') {
      const price = amount(s.amount);
      return price
        ? [
            [text(s.label), '$' + price, text(s.unit).replaceAll('_', ' ').toLowerCase()]
              .filter(Boolean)
              .join(' · '),
          ]
        : [];
    }
    if (field === 'ageGroups') {
      const ages = [amount(s.minAge), amount(s.maxAge)],
        grades = [amount(s.minGrade), amount(s.maxGrade)];
      return [
        [
          text(s.label),
          ages.every(Boolean) && `Ages ${ages.join('–')}`,
          grades.every(Boolean) && `Grades ${grades.join('–')}`,
        ]
          .filter(Boolean)
          .join(' · '),
      ].filter(Boolean);
    }
    const dates = [s.startDate, s.endDate]
      .filter((d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d(?:T|$)/.test(d))
      .map((d) => d.slice(0, 10));
    const pickup = canonicalTime(s.latePickup),
      start = canonicalTime(s.startTime),
      end = canonicalTime(s.endTime);
    return [
      [
        text(s.label),
        dates.join(' – '),
        start && `Starts ${start}`,
        end && `Ends ${end}`,
        pickup && `Late pickup ${pickup}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ].filter(Boolean);
  });
}
export type ProposalRow = {
  id: string;
  proposedChanges: Record<string, { new: unknown }>;
  appliedFields: string[];
  sent: boolean;
};
export function providerProposal(row: ProposalRow) {
  const changes = Object.entries(fields).flatMap(([field, label]) => {
    if (row.appliedFields.includes(field)) return [];
    const values = rows(field, row.proposedChanges?.[field]?.new);
    return values.length ? [{ label, values }] : [];
  });
  if (!changes.length) return null;
  const version = createHash('sha256')
    .update(JSON.stringify([row.id, changes]))
    .digest('hex');
  return { id: row.id, version, changes, sent: row.sent };
}
