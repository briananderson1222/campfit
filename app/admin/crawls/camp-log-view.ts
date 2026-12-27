import { programReader } from '@/lib/ingestion/date-programs';
/**
 * app/admin/crawls/camp-log-view.ts — pure classification of a crawl camp-log
 * entry for the crawls page, split out of the `'use client'` page so it has a
 * unit-test surface (same reason as `schedule-panel-view.ts`).
 *
 * An entry whose extraction did not read all of its text (`incomplete`) is
 * its own outcome: "no changes" on such a run only means nothing changed in
 * the text that was read, so it must never be shown or counted as unchanged.
 */
import type { CrawlCampLogEntry, CrawlRun } from '@/lib/admin/types';
import { sectionReader, venueReader, factLabel } from '@/lib/ingestion/program-headings';
import { listFieldLabel } from '@/lib/admin/proposal-extraction-status';

export type CampLogOutcome = 'preserved' | 'error' | 'incomplete' | 'changed' | 'unchanged';

export function campLogOutcome(entry: Pick<CrawlCampLogEntry, 'status' | 'error' | 'incomplete'>): CampLogOutcome {
  if (entry.status === 'review_preserved' || entry.error?.startsWith('review-preserved:')) return 'preserved';
  if (entry.status === 'error') return 'error';
  if (entry.incomplete) return 'incomplete';
  return entry.status === 'ok' ? 'changed' : 'unchanged';
}

export function campLogOutcomeCounts(entries: readonly Pick<CrawlCampLogEntry, 'status' | 'error' | 'incomplete'>[]): Record<CampLogOutcome, number> {
  const counts: Record<CampLogOutcome, number> = { preserved: 0, error: 0, incomplete: 0, changed: 0, unchanged: 0 };
  for (const entry of entries) counts[campLogOutcome(entry)]++;
  return counts;
}

/** The expanded row's explanation line, or null when the outcome needs none. */
export function campLogOutcomeNote(entry: Pick<CrawlCampLogEntry, 'status' | 'error' | 'incomplete' | 'fieldsChanged' | 'skipped' | 'notProposedAgain'>): string | null {
  const outcome = campLogOutcome(entry);
  if (outcome === 'preserved') {
    const gap = entry.incomplete ? ' The new read was incomplete. Check the missed sections before retrying.' : '';
    return 'The crawl could not safely replace an open review.' + gap + ' Check the saved choices and any newer listing edits before recrawling.';
  }
  const held = entry.notProposedAgain ?? [];
  // Not "the page agrees with the data": the model read these differently.
  if (outcome === 'unchanged' && held.length > 0) return `No new proposal — ${notProposedAgainNote(held)}`;
  if (outcome === 'unchanged' && entry.skipped === 'content_unchanged') {
    return 'Page text unchanged since the last complete extraction — not re-read by the model';
  }
  if (outcome === 'unchanged' && entry.skipped === 'not_modified') {
    return 'Page not modified since the last fetch (HTTP 304) — not re-read by the model';
  }
  if (outcome === 'unchanged') return 'No changes proposed from this page.';
  if (outcome !== 'incomplete' || !entry.incomplete) return null;
  const ranges = entry.incomplete.unreadRanges > 0
    ? `${entry.incomplete.unreadRanges} text range(s) were not fully read`
    : 'part of the page was not read';
  const withheld = entry.incomplete.withheldListFields ?? [];
  const populated = entry.incomplete.populatedListFields ?? [];
  const names = (fields: readonly string[]) => fields.map(listFieldLabel).join(', ');
  const parts: string[] = [];
  if (withheld.length > 0) {
    parts.push(`List updates for ${names(withheld)} were withheld until a run reads the whole page; re-crawl, or edit manually.`);
  }
  if (populated.length > 0) {
    parts.push(`Filled from this partial read, so possibly missing entries: ${names(populated)}.`);
  }
  if (entry.fieldsChanged.length > 0) {
    parts.push('The proposal covers only what was read.');
  } else if (withheld.length === 0) {
    parts.push('No change was found in the text that was read; this is not a confirmation that the page is unchanged.');
  }
  const effect = parts.join(' ');
  return `Extraction incomplete (${entry.incomplete.reason}): ${ranges}. ${effect}`;
}

/** What a run held back because a reviewer already approved it from the same page text. */
export function notProposedAgainNote(fields: readonly string[]): string {
  return `${fields.length} field(s) were read differently but not proposed again, because a reviewer approved them from this same page text: ${fields.join(', ')}. Recrawl from the review page to ask again.`;
}

/** Short label for the row itself, so such a run does not read as a plain "no changes". */
export function campLogHeldBackLabel(entry: Pick<CrawlCampLogEntry, 'notProposedAgain'>): string | null {
  const count = entry.notProposedAgain?.length ?? 0;
  return count > 0 ? `${count} not re-proposed` : null;
}

/**
 * The "Model:" line: the model id, where that id came from, and how much of
 * the page was read. A configured id is what the run asked for, not proof of
 * which model answered, so it is labelled.
 */
export function campLogModelLine(entry: Pick<CrawlCampLogEntry, 'model' | 'modelSource' | 'coverage' | 'skipped' | 'budget'>): string {
  const fact = factLabel(entry.model);
  if (fact) return 'Source check · ' + fact;
  if (entry.model === 'traverse:' + programReader) return 'Source check · program heading and 2027 dates only';
  if (entry.skipped) return 'Model: not run (page unchanged)';
  if (entry.model === 'traverse:' + venueReader) return 'Source check · venue, ages, dates, hours and weekly rate';
  if (entry.model === 'traverse:' + sectionReader) return 'Source check · program headings and ages only';
  const source = entry.modelSource === 'provider-reported'
    ? ' (reported by the provider)'
    : entry.modelSource === 'configured'
      ? ' (configured id; the provider did not report one)'
      : '';
  const coverage = entry.coverage
    ? ` · read ${entry.coverage.complete} of ${entry.coverage.ranges} text range(s)`
      + (entry.coverage.outputTruncated > 0 ? `, ${entry.coverage.outputTruncated} cut off at the output cap` : '')
    : '';
  const budget = entry.budget;
  const usage = budget ? ` · ${budget.limit} tokens per answer · ${budget.cutoffs}/${budget.calls} cut off`
    + (budget.raisedFrom?.length ? ` · asked again after a cut-off at ${budget.raisedFrom.join(', ')}` : '')
    + (budget.partSize ? ` · read in parts of ${budget.partSize.toLocaleString('en-US')} characters` : '')
    + (budget.reported ? ` · peak ${budget.peak} output tokens` : '')
    + (budget.recommendation && budget.recommendation !== budget.limit && budget.mode !== 'environment' && !(budget.cutoffs && budget.recommendation < budget.limit) ? ` · suggested next limit ${budget.recommendation}` : '') : '';
  return `Model: ${entry.model}${source}${coverage}${usage}`;
}

/**
 * Count measured page reads, including failed reads, once per extraction.
 * Older runs have only an incomplete flag on successful page reads.
 */
export function outputCapCount(entries: readonly Pick<CrawlCampLogEntry, 'status' | 'error' | 'incomplete' | 'budget'>[]): { truncated: number; extracted: number } {
  const measured = entries.filter(entry => entry.budget?.calls);
  if (measured.length) return {truncated: measured.filter(entry=>entry.budget?.cutoffs).length, extracted: measured.length};
  const extracted = entries.filter((entry) => entry.status !== 'error');
  return { truncated: extracted.filter((entry) => entry.incomplete?.outputTruncated === true).length, extracted: extracted.length };
}

/** Partial runs finish as COMPLETED. A retry should never reprocess successes. */
export function retryTargets(run: Pick<CrawlRun, 'campLog' | 'errorLog' | 'campIds' | 'status'>): string[] {
  if (run.status === 'RUNNING') return [];
  const failed = new Set<string>();
  const done = new Set<string>();
  for (const item of run.errorLog ?? []) {
    if (item.error?.startsWith('review-preserved:')) done.add(item.campId);
    else failed.add(item.campId);
  }
  for (const item of run.campLog ?? []) {
    if (campLogOutcome(item) === 'error') failed.add(item.campId);
    else done.add(item.campId);
  }
  const targets = run.status === 'FAILED' ? [...(run.campIds ?? []), ...failed] : [...failed];
  return [...new Set(targets)].filter(id => id && id !== 'run' && !id.startsWith('source:') && !done.has(id));
}

// Older runs can have only an errorLog entry, or the same protected review
// in both logs. Never reclassify a run-level failure or an unfinished run.
export function runOutcome(run: Pick<CrawlRun, 'status' | 'campLog' | 'errorLog' | 'processedCamps' | 'totalCamps' | 'errorCount'>) {
  const errors = run.errorLog ?? [];
  const items = run.campLog ?? [];
  const legacy = errors.filter(item => item.error?.startsWith('review-preserved:'));
  const protectedItems = items.filter(item => campLogOutcome(item) === 'preserved');
  const linked = new Set(protectedItems.map(item => item.campId));
  const missing = legacy.filter(entry => !linked.has(entry.campId));
  const preserved = protectedItems.length + missing.length;
  const failed = Math.max(0, run.errorCount - legacy.length, errors.length - legacy.length,
    items.filter(item => campLogOutcome(item) === 'error').length);
  const onlyPreserved = preserved > 0 && preserved === run.processedCamps && preserved >= run.totalCamps && !failed;
  const status = run.status !== 'RUNNING' && onlyPreserved ? 'Preserved' : run.status;
  return { status, failed, preserved, missing };
}
