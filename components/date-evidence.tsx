import { dateEvidence } from '@/lib/listing-evidence';
import { isTrustDisplayEnabled } from '@/lib/trust';
import { formatCampDate } from '@/lib/date-format';
import type { BrowseCamp } from '@/lib/browse-camp';
import { TrustBadge } from './trust-badge';

export function DateEvidence({ camp, dates }: { camp: BrowseCamp; dates: BrowseCamp['schedules'] }) {
  if (!isTrustDisplayEnabled()) return null;
  const evidence = dateEvidence(camp, dates);
  if (evidence.status === 'verified') return <TrustBadge camp={camp} className="badge-contrast" />;
  if (!evidence.total) return null;
  if (!evidence.covered)
    return <span className="badge bg-amber-50 text-amber-800">Confirm dates with provider</span>;
  const days = dates
    .map((s) => camp.dateChecks?.[s.id])
    .filter((day): day is string => typeof day === 'string')
    .sort();
  return (
    <span data-trust="unverified" className="badge max-w-full whitespace-normal bg-sky-50 text-sky-800">
      {evidence.covered === evidence.total
        ? 'AI checked dates'
        : 'AI checked ' + evidence.covered + ' of ' + evidence.total + ' dates'}
      {days[0] === days.at(-1) && ' · ' + formatCampDate(days[0])}
    </span>
  );
}
