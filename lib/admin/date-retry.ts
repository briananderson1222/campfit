import { dateProgram } from '@/lib/ingestion/date-programs';
import { classifyError } from './crawl-error-kind';
import type { UncrawlableCampRow } from './crawl-failure-repository';

// The UI, API and batch job must agree before promising a model-free check.
export function dateRetryProgram(
  row: Pick<
    UncrawlableCampRow,
    | 'requiresRender'
    | 'pendingReview'
    | 'hasSeasonDates'
    | 'hasWebsite'
    | 'websiteUrl'
    | 'latestUrl'
    | 'latestError'
    | 'communitySlug'
    | 'campSlug'
    | 'campName'
  >,
  year: number,
) {
  if (
    year !== 2027 ||
    row.requiresRender ||
    row.pendingReview ||
    !row.hasSeasonDates ||
    !row.hasWebsite ||
    !row.websiteUrl ||
    row.websiteUrl !== row.latestUrl
  )
    return;
  const kind = classifyError(row.latestError);
  if (kind !== 'AMBIGUOUS_MATCH' && kind !== 'NO_ITEMS' && kind !== 'EXTRACTION_FAILED') return;
  return dateProgram(row.websiteUrl, row.communitySlug, row.campSlug, row.campName);
}
