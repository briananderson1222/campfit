/**
 * scripts/staff-crawls.ts — reads the crawls and model tests staff start.
 *
 * The website only queues them (lib/admin/staff-crawl.ts). This reads them with
 * a browser at hand.
 *
 *   staff-crawls.ts --watch   the worker: looks every ten seconds, for good
 *   staff-crawls.ts           the GitHub backup: takes what the worker has left
 *                             waiting too long, then stops
 *
 * Public logs get aggregate counts only (docs/public-workflow-privacy.md).
 * Camps, people and errors stay in the database for the admin pages.
 */
import { BACKUP_MINUTES } from '@/lib/admin/staff-crawl';
import { readNextEvaluation, readNextStaffCrawl } from '@/lib/admin/staff-crawl-worker';
import { tryCreateCampfitRenderImpl } from '@/lib/ingestion/render-fetch';
import { getPool } from '@/lib/db';
import { loadLocalEnv } from './load-env';
import { enterPublicReporting } from './public-report';

const report = enterPublicReporting();
loadLocalEnv();

const watch = process.argv.includes('--watch');
const LOOK_EVERY_MS = 10_000;
let stopping = false;
let wake = () => {};
// Finish the crawl in hand, take no more. A crawl cut short is offered again.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { stopping = true; wake(); });
const pause = () => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, LOOK_EVERY_MS);
  wake = () => { clearTimeout(timer); resolve(); };
});

async function main() {
  const renderImpl = tryCreateCampfitRenderImpl();
  if (!renderImpl) {
    // Leave the requests waiting. Another worker may have a browser.
    report('Staff crawls', JSON.stringify({ browser: false }));
    process.exitCode = 1;
    return;
  }
  if (!watch) {
    const totals = { requests: 0, camps: 0, read: 0, failed: 0 };
    for (let left = 5; left > 0; left--) {
      const done = await readNextStaffCrawl({ fetchOptions: { renderImpl }, waited: BACKUP_MINUTES });
      if (!done) break;
      totals.requests++;
      totals.camps += done.camps;
      totals.read += done.read;
      totals.failed += done.failed;
    }
    report('Staff crawls', JSON.stringify(totals));
    return;
  }
  report('Staff crawls', 'watching');
  let lost = false;
  while (!stopping) {
    try {
      // One of each, so a long model test never holds up a crawl for long.
      const crawl = await readNextStaffCrawl({ fetchOptions: { renderImpl } });
      if (crawl) report('Staff crawl', JSON.stringify(crawl));
      const tested = !stopping && await readNextEvaluation();
      if (tested) report('Model test', 'step read');
      if (lost) report('Staff crawls', 'queue reachable again');
      lost = false;
      if (!crawl && !tested && !stopping) await pause();
    } catch {
      if (!lost) report('Staff crawls', 'queue unreachable, still trying');
      lost = true;
      if (!stopping) await pause();
    }
  }
  report('Staff crawls', 'stopped');
}

main()
  .catch(() => {
    report('Staff crawls failed');
    process.exitCode = 1;
  })
  .finally(() => getPool().end().catch(() => undefined));
