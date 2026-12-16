/**
 * proposal-retirement.ts — close a pending crawl proposal that is
 * demonstrably obsolete, using @kontourai/directory's `proposalRetirement`.
 *
 * Obsolete means every proposed field either already holds the proposed
 * value on the listing (read under lock, after the proposal) or was decided
 * later by staff: a `CampChangeLog` edit by a person (an email actor) made
 * strictly after the proposal, on that same field, that still holds. Any
 * other later edit — automated, unattributed, on another field, on an
 * identity field, at the same millisecond, or no longer in force — keeps the
 * proposal for a person. Age alone never retires anything.
 *
 * Retirement marks the proposal SKIPPED with an explanatory note. It applies
 * nothing, writes no change log and records no reviewer.
 *
 * Every SQL fragment here expects the outer query to alias the proposal as p
 * and its camp as c, and `f` as a row of `jsonb_each(p."proposedChanges")`
 * where noted.
 */
import { proposalRetirement, type FactValue, type ProposedField } from '@kontourai/directory';
import { CAMP_SCALAR_FIELDS } from './proposal-fields';

/** A just-created proposal is left for at least this long, whatever else holds. */
export const RETIREMENT_MIN_AGE_MS = 60 * 60 * 1000;

/** Later edits to these fields mean the listing may now be a different
 * program or page. They never supersede a proposal and always block it. */
export const RETIREMENT_IDENTITY_FIELDS: readonly string[] = [
  'name', 'organizationName', 'websiteUrl', 'providerId', 'slug', 'communitySlug',
];

const textArray = (values: readonly string[]) => `ARRAY[${values.map((v) => `'${v}'`).join(',')}]::text[]`;
/** Whole epoch milliseconds, exact (numeric) and never rounded up. */
const ms = (expr: string) => `floor(extract(epoch FROM ${expr})*1000)`;

/** The field is a known scalar column and the proposed value a primitive. */
export const RETIREMENT_SUPPORTED_SQL = `(
  f.key = ANY(${textArray(CAMP_SCALAR_FIELDS)})
  AND jsonb_typeof(f.value->'new') IN ('string','boolean','number')
)`;

/** Alias edit is a "CampChangeLog" row. True only for a person's edit to one
 * of the proposal's own non-identity fields, strictly after the proposal at
 * millisecond precision and not after this statement started. */
export const STAFF_DECISION_SQL = `(
  edit."campId"=p."campId"
  AND edit."changedBy" ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
  AND NOT edit."fieldName" = ANY(${textArray(RETIREMENT_IDENTITY_FIELDS)})
  AND p."proposedChanges" ? edit."fieldName"
  AND ${ms('edit."changedAt"')} > ${ms('p."createdAt"')}
  AND edit."changedAt" <= statement_timestamp()
)`;

/** No edit at or after the proposal's creation other than staff decisions. */
export const NO_OTHER_LATER_EDIT_SQL = `NOT EXISTS (
  SELECT FROM "CampChangeLog" edit
  WHERE edit."campId"=p."campId" AND edit."changedAt">=p."createdAt" AND ${STAFF_DECISION_SQL} IS NOT TRUE
)`;

/** Field f has a staff decision after the proposal, and every edit at the
 * field's latest change time left the value the listing holds now. */
export const DECISION_HOLDS_SQL = `(
  EXISTS (SELECT FROM "CampChangeLog" edit WHERE edit."fieldName"=f.key AND ${STAFF_DECISION_SQL})
  AND NOT EXISTS (SELECT FROM "CampChangeLog" edit
    WHERE edit."campId"=p."campId" AND edit."fieldName"=f.key
      AND edit."changedAt"=(SELECT max(latest."changedAt") FROM "CampChangeLog" latest
        WHERE latest."campId"=p."campId" AND latest."fieldName"=f.key)
      AND COALESCE(edit."newValue",'null') IS DISTINCT FROM (to_jsonb(c)->f.key)::text)
)`;

/** Retirement-specific conditions, added to the shared candidate conditions
 * (published listing, same source, untouched, the only pending proposal).
 * $minAge is the parameter placeholder holding RETIREMENT_MIN_AGE_MS. */
export function retirementConditionsSql(sameValueSql: string, minAge: string) {
  return `
    AND EXISTS (SELECT FROM jsonb_each(p."proposedChanges") f WHERE ${sameValueSql} IS NOT TRUE)
    AND NOT EXISTS (SELECT FROM jsonb_each(p."proposedChanges") f
      WHERE (${RETIREMENT_SUPPORTED_SQL} AND (${sameValueSql} OR ${DECISION_HOLDS_SQL})) IS NOT TRUE)
    AND ${NO_OTHER_LATER_EDIT_SQL}
    AND ${ms('statement_timestamp()')} - ${ms('p."createdAt"')} >= ${minAge}`;
}

/** Per-proposal evidence for `proposalRetirement`, read in one statement. */
export function retirementEvidenceSql(sameValueSql: string, unstartedSql: string) {
  return `p.id, p."campId",
    ${ms('p."createdAt"')}::float8 AS created,
    ${ms('statement_timestamp()')}::float8 AS now,
    NOT (${unstartedSql}) AS reviewing,
    (SELECT jsonb_agg(jsonb_build_object(
        'field', f.key,
        'proposed', f.value->'new',
        'supported', ${RETIREMENT_SUPPORTED_SQL},
        'current', to_jsonb(c)->f.key,
        'same', (${sameValueSql}) IS TRUE,
        'holds', (${DECISION_HOLDS_SQL}) IS TRUE,
        'decided', (SELECT ${ms('max(edit."changedAt")')} FROM "CampChangeLog" edit
          WHERE edit."fieldName"=f.key AND ${STAFF_DECISION_SQL})
      ) ORDER BY f.key) FROM jsonb_each(p."proposedChanges") f) AS fields`;
}

export interface RetirementFieldRow {
  field: string;
  proposed: unknown;
  supported: boolean;
  current: unknown;
  same: boolean;
  holds: boolean;
  decided: unknown;
}

export interface RetirementEvidenceRow {
  created: number;
  now: number;
  reviewing: boolean;
  fields: RetirementFieldRow[] | null;
}

const primitive = (v: unknown): v is FactValue =>
  v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** Decide one proposal. The database and the library must agree: a current
 * value is only offered as known when the SQL comparison saw the same match,
 * and a decision only counts while it still holds. Proposals whose fields
 * all already match are left to the exact-match path. */
export function retirementVerdict(row: RetirementEvidenceRow) {
  const rows = Array.isArray(row.fields) ? row.fields : [];
  const fields: ProposedField[] = rows.map((f) => {
    const known = f.supported === true && primitive(f.current) && primitive(f.proposed) &&
      (f.current === f.proposed) === (f.same === true);
    return {
      field: f.field,
      // Malformed values reach the library unchanged and make it ineligible.
      proposed: f.proposed as FactValue,
      ...(known ? { current: f.current as FactValue } : {}),
      decided: f.holds === true && typeof f.decided === 'number' ? f.decided : null,
    };
  });
  const complete = rows.length > 0 && rows.every((f) => f.supported === true);
  const result = proposalRetirement(
    { created: row.created, reviewing: row.reviewing, fields },
    { now: row.now, minAge: RETIREMENT_MIN_AGE_MS, observed: row.now, complete },
  );
  return { ...result, eligible: result.eligible && result.superseded.length > 0 };
}

export function retirementNote(verdict: { applied: readonly string[]; superseded: readonly string[] }) {
  const list = (fields: readonly string[]) => (fields.length ? fields.join(', ') : 'none');
  return '[Automatic check] Closed as out of date. Every proposed field was already on the listing ' +
    `or was decided later by staff. Already on the listing: ${list(verdict.applied)}. ` +
    `Decided later by staff: ${list(verdict.superseded)}. No fields applied.`;
}
