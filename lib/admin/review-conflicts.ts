import { reviewGroups } from './review-context';

// Only static field names from the application appear in this SQL.
const relatedEdits = reviewGroups
  .map((group) => {
    const fields = group.map((field) => `'${field}'`).join(',');
    return `(target IN (${fields}) AND edit."fieldName" IN (${fields}))`;
  })
  .join(' OR ');

// Select proposal targets, not raw log keys. The primary type and category
// also change when their corresponding lists are edited. Used on read and
// again under the camp lock immediately before either form of approval.
function changedTargets(outstandingOnly: boolean) {
  return `ARRAY(
  SELECT target FROM jsonb_object_keys(p."proposedChanges") AS keys(target)
  WHERE ${outstandingOnly ? 'NOT target = ANY(COALESCE(p."appliedFields",\'{}\')) AND' : ''} EXISTS (
    SELECT FROM "CampChangeLog" edit
    WHERE edit."campId"=p."campId" AND edit."proposalId" IS DISTINCT FROM p.id
      AND edit."changedAt">p."createdAt" AND (
        edit."fieldName"=target OR edit."fieldName" IN ('websiteUrl','providerId')
        OR (target IN ('category','categories') AND edit."fieldName" IN ('category','categories'))
        OR (target IN ('campType','campTypes') AND edit."fieldName" IN ('campType','campTypes'))
        OR (target='schedules' AND edit."fieldName"='sessionHours')
        ${outstandingOnly ? '' : `OR (${relatedEdits})`}
      )
  ) ORDER BY target
)`;
}
export const NEWER_FIELDS_SQL = changedTargets(true);
export const SUPERSEDED_FIELDS_SQL = changedTargets(false);

// An open journal belongs in individual review. The event writer and both
// approval paths serialize on the proposal row.
export const INDIVIDUAL_REVIEW_SQL = `(p."createdAt" < now() - interval '30 days'
  OR jsonb_typeof(p."rawExtraction"->'incomplete') IS NOT DISTINCT FROM 'object'
  OR EXISTS (SELECT FROM "SurveyReviewEvent" e WHERE e."proposalId"=p.id))`;

export const CONTEXT_FIELDS_SQL = `ARRAY(
  SELECT DISTINCT edit."fieldName" FROM "CampChangeLog" edit
  WHERE edit."campId"=p."campId" AND edit."proposalId" IS DISTINCT FROM p.id
    AND edit."changedAt">p."createdAt" ORDER BY edit."fieldName"
)`;

// Match the Denver calendar day used by the editor. Do not cast legacy
// extractor strings to SQL dates. A malformed date must not break the queue.
export const PAST_REGISTRATION_SQL = `EXISTS (
  SELECT FROM unnest(ARRAY['registrationOpenDate','registrationCloseDate']) AS f(key)
  WHERE NOT f.key = ANY(COALESCE(p."appliedFields",'{}'))
    AND p."proposedChanges"->f.key->>'new' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    AND p."proposedChanges"->f.key->>'new' < to_char(now() AT TIME ZONE 'America/Denver','YYYY-MM-DD')
)`;
