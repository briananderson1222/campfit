import { humanizeFieldName } from './survey-presentation';
import type { RefreshRow } from './refresh-plan';
import { dateLeads } from '@/lib/ingestion/date-links';
import { monitoredPage } from '@/lib/ingestion/program-moves';

// Classify the next decision, independently of the last crawl outcome.
// The same listing can match multiple diagnostics, but has just one owner.
export function refreshAction(row: RefreshRow, check: boolean, year: number) {
  const w = row.watch;
  const missing = row.visible && !row.dates;
  const monitor = missing && monitoredPage(w.proof);
  const ageChange = monitor && monitor.providerAges && w.listedAges && monitor.providerAges !== w.listedAges;
  if (row.pending) {
    const fields = row.reviewFields.map(humanizeFieldName);
    const subject = fields.slice(0, 2).join(', ') + (fields.length > 2 ? ' +' + (fields.length - 2) : '');
    const reason = ageChange
      ? 'Ages differ on the new site'
      : monitor
        ? 'Provider moved'
        : row.conflict
          ? 'Evidence changed or expired'
          : subject || 'Proposed changes';
    return { group: 'review', reason, action: 'review' } as const;
  }
  if (row.hold === 'Fix name') return { group: 'check', reason: 'Name missing', action: 'edit' } as const;
  if (check && !row.dateOnly)
    return { group: 'check', reason: row.problem ?? 'Recheck requested', action: 'source' } as const;
  if (missing && dateLeads(w.proof, year).length)
    return { group: 'check', reason: 'Possible session dates', action: 'details' } as const;
  if (missing && w.proof[0]?.error && !w.reviewed && !w.retry)
    return {
      group: 'check',
      reason: w.proof[0].movedHost ? 'Provider moved' : 'Date page unreadable',
      action: 'details',
    } as const;
  if (row.hold || (missing && w.hold))
    return {
      group: 'check',
      reason: row.problem ?? w.hold ?? 'Check provider link',
      action: 'edit',
    } as const;
  if (row.problem && row.dates && !row.dateOnly)
    return { group: 'check', reason: row.problem, action: 'diagnostics' } as const;
  const reason = row.dateOnly
    ? 'Compare saved dates'
    : missing && w.revisit
      ? 'Waiting for release'
      : missing && w.retry
        ? 'Retry date check'
        : row.due
          ? 'Refresh due'
          : missing
            ? 'Waiting for dates'
            : row.reason;
  return { group: 'routine', reason, action: 'details' } as const;
}
