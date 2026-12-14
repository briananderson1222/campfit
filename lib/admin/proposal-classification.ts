import { registrationDateInQuote } from '../ingestion/session-year';
import { denverDate } from '../types';
import type { FieldDiff, ProposedChanges } from './types';

/** A populate claim fills an absent value; it is not a diff against an
 * existing Camp value and therefore is never safe for batch selection. */
export function isPopulateFieldClaim(diff: FieldDiff | undefined): boolean {
  return diff?.mode === 'populate' || diff?.old == null;
}

/** Fresh-discovery proposals describe a wholly new Camp: every proposed
 * field populates an absent value. Empty proposals are not fresh discovery. */
export function isFreshDiscoveryProposal(proposedChanges: ProposedChanges): boolean {
  const diffs = Object.values(proposedChanges);
  return diffs.length > 0 && diffs.every(isPopulateFieldClaim);
}

/** A change to a value a reviewer approved recently (diff-engine.ts flags
 * it) needs individual review, never the batch-accept fast path. */
export function contradictsRecentApproval(diff: FieldDiff | undefined): boolean {
  return diff?.contradictsRecentApproval === true;
}

/** Batch eligibility requires independent exact corroboration, a real
 * current-to-proposed diff, and no contradiction of a recent approval. */
export function isBatchSelectableFieldClaim(diff: FieldDiff | undefined, exact: boolean, field = ''): boolean {
  return (
    !!diff &&
    exact &&
    !isPopulateFieldClaim(diff) &&
    !contradictsRecentApproval(diff) &&
    !reviewCaution(field, diff)
  );
}

export function reviewCaution(field: string, diff: FieldDiff) {
  if (field === 'registrationOpenDate' || field === 'registrationCloseDate') {
    const day = String(diff.new ?? '');
    if (!validRegistrationDay(day)) return 'Check the registration date. Use a valid calendar date.';
    if (day < denverDate())
      return 'This date has passed. Check the season on the provider’s site before using it. Only change the year if the provider confirms the new date.';
    if (!diff.excerpt || !registrationDateInQuote(diff.excerpt, day))
      return 'The quote does not state this exact date. Check the provider’s registration page.';
  }
  if (field === 'address') {
    const unit = (value: unknown) =>
      String(value)
        .match(/(?:\b(?:suite|ste|unit|apt)\.?|#)\s*([a-z0-9-]+)/i)?.[1]
        ?.toLowerCase();
    if (unit(diff.old) && unit(diff.old) !== unit(diff.new))
      return 'The suite or unit changes. Check the full address before replacing it.';
  }
  return typeof diff.seasonWarning === 'string' && diff.seasonWarning.trim() ? diff.seasonWarning : null;
}

export function validRegistrationDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

export function proposedCampName(proposedChanges: ProposedChanges, fallback?: string): string {
  const proposedName = proposedChanges.name?.new;
  return typeof proposedName === 'string' && proposedName.trim().length > 0
    ? proposedName.trim()
    : fallback?.trim() || 'Unnamed camp';
}

// Bind a past-date check to the actual day in the field's saved Survey note.
// Older saved decisions and decisions that aged in the queue need a fresh check.
export function seasonCheck(day: string) {
  return `Checked ${day} against the provider for this season.`;
}

export function needsSeasonCheck(field: string, value: unknown, note?: string) {
  return (
    (field === 'registrationOpenDate' || field === 'registrationCloseDate') &&
    typeof value === 'string' &&
    validRegistrationDay(value) &&
    value < denverDate() &&
    !note?.split('\n').includes(seasonCheck(value))
  );
}
