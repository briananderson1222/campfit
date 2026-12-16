import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { createGuardedTraverseFetchOptions } from '@/lib/security/egress-url-policy';
import { getPool } from '@/lib/db';
import { getAdminCampDetail } from '@/lib/admin/camp-repository';
import { getUncrawlableCamps } from '@/lib/admin/crawl-failure-repository';
import { parseRefreshSlugs } from '@/lib/admin/refresh-slugs';
import { dateProgram } from '@/lib/ingestion/date-programs';
import { checkProgram, type DateCaptures } from '@/lib/ingestion/program-date-check';
import { changedFormat, changedRoute } from '@/lib/ingestion/schedule-route';
import { incompleteScheduleStatus, schedulePending } from '@/lib/ingestion/schedule-response';
import { summerYear } from '@/lib/types';

// Inspect a held schedule on the worker's network without touching crawl state.
// Only report fixed categories and counts, never page content or backend errors.
const log = console.log.bind(console);
function captureIssue(error: string | null | undefined) {
  if (error === schedulePending) return 'pending';
  if (error === changedRoute) return 'redirect';
  if (error === changedFormat) return 'document';
  const status = incompleteScheduleStatus(error ?? '');
  if (status !== undefined) return status === 206 ? 'partial' : 'empty';
}

async function inspect() {
  const limit = Number(process.env.REFRESH_LIMIT);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30 || summerYear(new Date()) !== 2027)
    throw new Error('Invalid inspection');
  const campSlugs = parseRefreshSlugs(process.env.REFRESH_CAMP_SLUGS, 'check-dates', limit)!;
  const rows = await getUncrawlableCamps({ campSlugs, limit: limit + 1 });
  if (rows.length > limit) throw new Error('Ambiguous selection');
  const pages: DateCaptures = new Map();
  const store = createInMemorySnapshotStore();
  for (const [i, slug] of campSlugs.entries()) {
    const selected = rows.filter((row) => row.campSlug === slug);
    const row = selected[0];
    const websiteUrl = row?.websiteUrl;
    const program = websiteUrl && dateProgram(websiteUrl, row.communitySlug, slug, row.campName);
    if (
      selected.length !== 1 ||
      !program ||
      !websiteUrl ||
      websiteUrl !== row.latestUrl ||
      !row.isPublic ||
      row.requiresRender ||
      row.pendingReview ||
      !row.hasSeasonDates
    ) {
      log('Date inspection', i + 1, 'ineligible');
      process.exitCode = 1;
      continue;
    }
    const current = await getAdminCampDetail(row.campId);
    if (
      !current ||
      current.websiteUrl !== websiteUrl ||
      current.slug !== slug ||
      current.name !== row.campName ||
      current.communitySlug !== row.communitySlug
    )
      throw new Error('Changed');
    const result = await checkProgram(
      {
        campId: row.campId,
        websiteUrl,
        current,
        stageAdditions: current,
        fetchOptions: createGuardedTraverseFetchOptions(undefined, 'storedCrawlTarget'),
        store,
        onCapture: (details) => log('Schedule capture', i + 1, JSON.stringify(details)),
      },
      program,
      pages,
    );
    const reason = result.ok
      ? result.proposedChanges.schedules
        ? 'additions'
        : 'match'
      : (captureIssue(result.error) ??
        (!result.snapshot?.ref
          ? 'capture'
          : current.city !== program.city
            ? 'city'
            : program.reader === 'venues' && !result.scheduleDocuments?.length
              ? 'venue index'
              : 'schedule'));
    log(
      'Date inspection',
      JSON.stringify({
        position: i + 1,
        reader: program.reader,
        reason,
        linked: result.scheduleDocuments?.length ?? 0,
        dates: result.rawExtraction.dates,
        additions: result.rawExtraction.additions,
        previous: captureIssue(row.latestError) ?? 'other',
      }),
    );
    if (!result.ok) process.exitCode = 1;
  }
}
if (process.env.GITHUB_ACTIONS === 'true') console.log = console.warn = console.error = () => {};
inspect()
  .catch(() => {
    log('Date inspection unavailable');
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
