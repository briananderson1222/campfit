import { NO_REVIEW_WORK_SQL } from './crawl-queue';
import { CAMP_SCALAR_FIELDS } from './proposal-fields';

// Alias p is the pending proposal and c is its current camp. Only compare
// primitive values in known columns, exactly as stored. A related edit,
// repeated extraction, missing quote or elapsed time cannot resolve a field.
export const SAME_VALUE_SQL = `(
  f.key = ANY(ARRAY[${CAMP_SCALAR_FIELDS.map(k => "'" + k + "'").join(',')}])
  AND jsonb_typeof(f.value->'new') IN ('string','boolean','number')
  AND to_jsonb(c)->f.key = f.value->'new'
)`;
export const UNSTARTED_REVIEW_SQL = `EXISTS (
  SELECT FROM "CampChangeProposal" proposal WHERE proposal.id=p.id AND ${NO_REVIEW_WORK_SQL}
  AND NOT EXISTS (SELECT FROM "SurveyReviewSession" s WHERE s."proposalId"=proposal.id)
)`;
