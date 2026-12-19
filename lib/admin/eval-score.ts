// How one model reading of a stored page is scored against what a reviewer
// did with the original reading of that page. Pure: no database, no model.
//
// A reviewer either applied a suggested value or kept the listing's own.
//  - Applied: the value is known to be right for that page. A candidate model
//    is scored on whether it reads the same value.
//  - Kept: the suggestion was turned down. That does not say what the right
//    value is (a listing keeps its own name whatever the page says), so it is
//    not scored as right or wrong. It is counted when a candidate makes the
//    same turned-down suggestion again: noise a reviewer would have to clear.
// Free text is never compared word for word. A description is scored only on
// whether the model produced one.

export type Decision = 'applied' | 'kept';
export type Expected = Record<string, { value: unknown; decision: Decision }>;
/** match and present count as right. partial, different and missing do not. */
export type FieldOutcome = 'match' | 'present' | 'partial' | 'different' | 'missing' | 'repeated' | 'quiet' | 'changed';
export type CaseScore = {
  fields: Record<string, FieldOutcome>;
  /** Applied fields, each scored once. */
  scored: number;
  matched: number;
  /** Kept fields, and how many the candidate suggested again unchanged. */
  declined: number;
  repeated: number;
};

const TEXT = new Set(['description', 'interestingDetails', 'paymentTerms', 'name']);
const LISTS: Partial<Record<string, (row: Record<string, unknown>) => string>> = {
  schedules: (row) => `${day(row.startDate)}|${day(row.endDate) || day(row.startDate)}`,
  pricing: (row) => `${Number(row.amount)}|${row.unit ?? ''}`,
  ageGroups: (row) => [row.minAge, row.maxAge, row.minGrade, row.maxGrade].map((v) => v ?? '').join('|'),
};

function day(value: unknown) {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

/** A value as it is compared: spacing, case and the trimmings of links, phones and dates set aside. */
export function comparable(field: string, value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return [...value].map((item) => comparable(field, item)).sort().join(',');
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${key}=${comparable(field, item)}`).sort().join(',');
  }
  const text = String(value).trim().replace(/\s+/g, ' ');
  if (/Date$/.test(field)) return text.slice(0, 10);
  if (field === 'contactPhone') return text.replace(/\D/g, '').slice(-10);
  if (/Url$/.test(field) || field === 'socialLinks') return text.replace(/^https?:\/\/(www\.)?/i, '').replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();
  return text.toLowerCase();
}

function keys(field: string, value: unknown): Set<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const key = LISTS[field];
  return new Set(value.map((row) => (key && row && typeof row === 'object' ? key(row as Record<string, unknown>) : comparable(field, row))));
}

/** Whether a candidate's value for a field is the value the reviewer was shown. */
function same(field: string, expected: unknown, got: unknown): 'same' | 'some' | 'other' {
  const [want, have] = [keys(field, expected), keys(field, got)];
  if (want && have) {
    // A reviewer may have been shown only the entries a listing lacked. A
    // candidate reading the whole page has those and more.
    const found = [...want].filter((key) => have.has(key)).length;
    return want.size > 0 && found === want.size ? 'same' : found > 0 ? 'some' : 'other';
  }
  return comparable(field, expected) === comparable(field, got) ? 'same' : 'other';
}

/** Score what a candidate proposed for one case. `proposed` maps a field to the value it read. */
export function scoreCase(expected: Expected, proposed: Readonly<Record<string, unknown>>): CaseScore {
  const score: CaseScore = { fields: {}, scored: 0, matched: 0, declined: 0, repeated: 0 };
  for (const [field, { value, decision }] of Object.entries(expected)) {
    const has = Object.hasOwn(proposed, field) && proposed[field] !== null && proposed[field] !== undefined && proposed[field] !== '';
    if (decision === 'kept') {
      score.declined++;
      const outcome: FieldOutcome = !has ? 'quiet' : same(field, value, proposed[field]) === 'same' ? 'repeated' : 'changed';
      if (outcome === 'repeated') score.repeated++;
      score.fields[field] = outcome;
      continue;
    }
    score.scored++;
    let outcome: FieldOutcome;
    if (!has) outcome = 'missing';
    else if (TEXT.has(field)) outcome = 'present';
    else {
      const result = same(field, value, proposed[field]);
      outcome = result === 'same' ? 'match' : result === 'some' ? 'partial' : 'different';
    }
    if (outcome === 'match' || outcome === 'present') score.matched++;
    score.fields[field] = outcome;
  }
  return score;
}

export type RunTotals = {
  cases: number;
  read: number;
  noMatch: number;
  cutOff: number;
  errors: number;
  scored: number;
  matched: number;
  declined: number;
  repeated: number;
  tokens: number;
  calls: number;
  cutoffs: number;
  ms: number;
};

/** Share of applied fields read correctly, counting a case that could not be read as all wrong. */
export function accuracy(totals: Pick<RunTotals, 'scored' | 'matched'>): number | null {
  return totals.scored ? totals.matched / totals.scored : null;
}

/** A request an admin can correct: a model, limit, size or question that is not allowed. */
export class EvalRequestError extends Error {}

/**
 * A provider failure in words an admin can act on. Relay reports these with a
 * fixed sentence and never the provider's own response, so matching on it
 * leaks nothing.
 */
export function providerFailure(error: unknown): string | null {
  const text = error instanceof Error ? error.message : String(error ?? '');
  if (/Provider authentication failed/i.test(text)) return 'The provider refused the key.';
  if (/Provider rejected the request/i.test(text)) return 'The provider rejected the request. Check that the account can use this model and has credit.';
  if (/Provider rate limit/i.test(text)) return 'The provider’s rate limit was reached.';
  if (/Provider unavailable/i.test(text)) return 'The provider was unavailable.';
  return null;
}
