// The work behind scripts/staff-crawls.ts. Kept here so tests can run it
// against a real queue without a browser.
import { getPool } from '@/lib/db';
import { runCrawlPipeline, type CrawlOptions } from '@/lib/ingestion/crawl-pipeline';
import { CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { logAndMapPublicEgressError } from '@/lib/security/public-egress-error';
import { CrawlSchemaOutdatedError, getCrawlRun } from './crawl-repository';
import { runEvaluation } from './evals';
import { setIntakeRun } from './link-intake';
import { beatStaffCrawl, claimStaffCrawl, finishStaffCrawl, recordStaffCrawlRun, staffCrawlOptions } from './staff-crawl';

export type CrawlTotals = { camps: number; read: number; failed: number };

/** Read the oldest waiting request. Undefined when nothing waits. */
export async function readNextStaffCrawl(
  opts: { fetchOptions?: CrawlOptions['fetchOptions']; waited?: number; beatMs?: number } = {},
): Promise<CrawlTotals | undefined> {
  const request = await claimStaffCrawl(opts.waited);
  if (!request) return undefined;
  const beat = setInterval(() => void beatStaffCrawl(request.id).catch(() => undefined), opts.beatMs ?? 60_000);
  const { intake } = request.options;
  const started = async (run: string) => {
    await recordStaffCrawlRun(request.id, run);
    if (intake) await setIntakeRun(intake, run);
  };
  try {
    const run = await runCrawlPipeline({
      ...staffCrawlOptions(request), fetchOptions: opts.fetchOptions,
      onProgress: (event) => {
        if (event.type === 'started') void started(event.runId).catch(() => undefined);
      },
    });
    await started(run.id);
    await finishStaffCrawl(request.id);
    // A camp whose page would not open (a 403, say) is an error on the run, not a read.
    // The pipeline hands back the run as it began. Its errors are on the stored one.
    const { errorLog } = await getCrawlRun(run.id) ?? run;
    const failed = new Set(errorLog.map((entry) => entry.campId).filter((id) => request.camps.includes(id))).size;
    return { camps: request.camps.length, read: request.camps.length - failed, failed };
  } catch (error) {
    // An operator-fixable fault says what to do. Any other error may hold
    // addresses or secrets, so staff get a fixed message and the log the rest.
    const reason = error instanceof CrawlSetupError || error instanceof CrawlSchemaOutdatedError
      ? error.message : logAndMapPublicEgressError('[staff-crawls]', error);
    await finishStaffCrawl(request.id, reason).catch(() => undefined);
    return { camps: request.camps.length, read: 0, failed: request.camps.length };
  } finally {
    clearInterval(beat);
  }
}

/** Take the next step of the oldest unfinished model test. False when none waits. */
export async function readNextEvaluation(): Promise<boolean> {
  const { rows: [next] } = await getPool().query<{ id: string }>(
    `SELECT id FROM "EvalRun" WHERE status='QUEUED' OR (status='RUNNING' AND started < now() - interval '6 minutes')
      ORDER BY created LIMIT 1`);
  return next ? await runEvaluation(next.id) !== false : false;
}
