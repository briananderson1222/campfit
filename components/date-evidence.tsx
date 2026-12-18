import { dateEvidence } from '@/lib/listing-evidence';
import { isTrustDisplayEnabled } from '@/lib/trust';
import { formatCampDate } from '@/lib/date-format';
import { checkDays, dateCheckStale } from '@/lib/family-confidence';
import type { BrowseCamp } from '@/lib/browse-camp';
import { TrustBadge } from './trust-badge';
import { PillTip } from './pill-tip';
import { ConfidenceNote } from './listing-confidence';

/**
 * How current a listing's dates are, as one pill. Hover or tap it for what
 * CampFit checked and what to confirm with the provider. `always` shows the
 * Unverified pill on a listing with nothing checked, where a card shows none.
 */
export function DateEvidence({ camp, dates, always }: { camp: BrowseCamp; dates: BrowseCamp['schedules']; always?: boolean }) {
  if (!isTrustDisplayEnabled()) return null;
  const pill = datePill(camp, dates, always);
  return pill && <PillTip wide pill={pill}><ConfidenceNote camp={camp} sessions={dates} /></PillTip>;
}

function datePill(camp: BrowseCamp, dates: BrowseCamp['schedules'], always?: boolean) {
  const evidence = dateEvidence(camp, dates);
  if (evidence.status === 'verified') return <TrustBadge camp={camp} className="badge-contrast" />;
  if (!evidence.total) return always ? <TrustBadge camp={camp} className="badge-contrast" /> : null;
  if (!evidence.covered)
    return (
      <span data-trust="unverified" data-date-evidence="unconfirmed"
        className="badge badge-contrast max-w-full whitespace-normal bg-amber-50 text-amber-800">
        Confirm dates with provider
      </span>
    );
  const days = checkDays(camp, dates);
  // A match can only age. Say when, so an old check never reads as current.
  if (dateCheckStale(days))
    return (
      <span data-trust="unverified" data-date-evidence="stale"
        className="badge badge-contrast max-w-full whitespace-normal bg-amber-50 text-amber-800">
        Dates last checked {formatCampDate(days[0], { month: 'short', day: 'numeric' })}
        <span className="sr-only"> by AI, not staff verified. Confirm with the provider.</span>
      </span>
    );
  return (
    <span data-trust="unverified" data-date-evidence={evidence.status}
      className="badge badge-contrast max-w-full whitespace-normal bg-sky-50 text-sky-800">
      {evidence.covered === evidence.total
        ? 'AI checked dates'
        : 'AI checked ' + evidence.covered + ' of ' + evidence.total + ' dates'}
      {days[0] === days.at(-1) && ' · ' + formatCampDate(days[0])}
      <span className="sr-only">, not staff verified</span>
    </span>
  );
}
