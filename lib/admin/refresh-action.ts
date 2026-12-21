import { sourceDelta } from '@kontourai/directory';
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
  const ageChange = monitor && sourceDelta(['ages'], { ages: w.listedAges },
    { ages: monitor.providerAges }).state === 'changed';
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

export type RefreshDecision = ReturnType<typeof refreshAction>;
export type NextStep =
  | { kind: 'action'; label: string; href: string }
  | { kind: 'auto'; label: string; at: Date | null };

// The direct link for a decision. Opening a proposal starts a review
// session, so callers keep these links out of prefetch.
export function refreshTarget(row: RefreshRow, decision: RefreshDecision) {
  const id = encodeURIComponent(row.id);
  if (decision.action === 'review')
    return {
      label: 'Review evidence',
      href:
        (row.singleReview ? '/admin/changes/' + encodeURIComponent(row.singleReview) : '/admin/changes') +
        '?campId=' +
        id,
    };
  if (decision.action === 'source') return { label: 'Check this camp', href: '/admin/source-checks?campId=' + id };
  if (decision.action === 'edit') return { label: 'Edit camp', href: '/admin/camps/' + id };
  if (decision.action === 'diagnostics')
    return { label: 'View diagnostics', href: '/admin/crawls/diagnostics?campId=' + id };
  return null;
}

// One listing's evidence on the refresh queue, scoped to that listing alone
// and opened. The queue never links to itself, so only other pages use this.
export function refreshEvidenceAnchor(id: string) {
  return 'refresh-' + id;
}

export function refreshEvidenceHref(id: string) {
  return (
    '/admin/crawls/refresh?campId=' +
    encodeURIComponent(id) +
    '#' +
    encodeURIComponent(refreshEvidenceAnchor(id))
  );
}

// Plain-language notes for scheduling exceptions actually in effect on this
// listing. A release window is a scheduling estimate, never a fact about the
// provider, so it is always labeled as one.
export function adaptiveNotes(row: RefreshRow): string[] {
  const w = row.watch;
  const notes: string[] = [];
  if (row.facts?.early && row.facts.due.length)
    notes.push('Recheck moved earlier · Expired facts: ' + row.facts.due.map(humanizeFieldName).join(', '));
  // Read order and release timing only steer date checks that can run.
  const watching = row.visible && !row.dates && (!w.hold || w.observeOnly);
  if (!watching) return notes;
  if (w.readPreference === 'preferred' && w.readOrder[0] === 'browser')
    notes.push('Date checks open the page in a browser first · Recent standard reads were incomplete');
  else if (w.readPreference === 'reprobe')
    notes.push('Next date check tries a standard read first to see if the page still needs a browser');
  if (w.release.status === 'predicted' && w.release.phase === 'within')
    notes.push('Estimate, not a confirmed date · Past seasons suggest dates usually appear around now');
  else if (w.release.status === 'predicted' && w.release.phase === 'before' && !row.urgent)
    notes.push('Estimate, not a confirmed date · Past seasons suggest a release window ahead');
  return notes;
}

// What the scheduler will run for this listing when it is eligible: a saved
// date comparison without AI, a recheck of expired facts, or a full crawl.
export function refreshKind(row: Pick<RefreshRow, 'dateOnly' | 'facts'>) {
  return row.dateOnly ? 'Saved date comparison' : row.facts?.early ? 'Expired facts recheck' : 'Full crawl';
}

// The most recent automated attempt on this listing, crawl or date check.
// A successful limited read names what it covered, never a full crawl.
export function lastAttempt(row: RefreshRow) {
  const w = row.watch;
  const crawl = row.tried && {
    at: row.tried,
    label: row.problem
      ? 'Crawl failed · ' + row.problem
      : row.completed && row.completed.getTime() >= row.tried.getTime()
        ? row.limited
          ? 'Limited read · ' + row.limited
          : 'Full crawl completed'
        : 'Crawl attempted',
  };
  const check = w.checked && {
    at: w.checked,
    label: w.proof[0]?.error
      ? 'Date check could not read the page'
      : w.outcome === 'publish'
        ? 'Date check added sessions'
        : 'Date check',
  };
  if (crawl && check) return check.at.getTime() > crawl.at.getTime() ? check : crawl;
  return crawl || check || null;
}

// Every outstanding listing names either the person's next action or the
// next automatic step. Never promise a time the scheduler does not hold.
export function refreshNext(row: RefreshRow, decision: RefreshDecision): NextStep {
  const target = refreshTarget(row, decision);
  if (decision.group !== 'routine')
    return {
      kind: 'action',
      ...(target ??
        (decision.action === 'details'
          ? { label: 'Open date evidence', href: refreshEvidenceHref(row.id) }
          : { label: 'Edit camp', href: '/admin/camps/' + encodeURIComponent(row.id) })),
    };
  const w = row.watch;
  const missing = row.visible && !row.dates;
  if (row.cutoffRetry && row.due) return { kind: 'auto', label: 'Retry with a larger response limit is due', at: null };
  if (row.due) return { kind: 'auto', label: refreshKind(row) + ' is due', at: null };
  if (missing && w.revisit) return { kind: 'auto', label: 'Schedule recheck', at: w.revisit };
  if (missing && (w.due || w.observeDue))
    return { kind: 'auto', label: w.retry ? 'Date retry is due' : 'Date check is due', at: null };
  if (missing && w.next && !w.hold && (!row.next || w.next < row.next))
    return { kind: 'auto', label: w.retry ? 'Date retry' : 'Date check', at: new Date(w.next) };
  if (row.next) return { kind: 'auto', label: refreshKind(row) + ' eligible', at: new Date(row.next) };
  return { kind: 'auto', label: 'Automatic checks continue', at: null };
}
