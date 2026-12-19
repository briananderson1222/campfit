/**
 * scripts/browser-crawls.ts — the browser half of crawls staff start from
 * the website.
 *
 * The website cannot run a browser, so a crawl it starts for a camp whose
 * pages need one waits in "BrowserCrawl" (lib/admin/browser-crawl.ts). This
 * job opens a browser, reads each waiting request as the website would have,
 * records the crawl run on the request so the button that asked can follow
 * it, and settles the request.
 *
 * Public logs get aggregate counts only (docs/public-workflow-privacy.md).
 * Camps, people and errors stay in the database for the admin pages.
 */
import { claimBrowserCrawls, finishBrowserCrawl, recordBrowserCrawlRun } from '@/lib/admin/browser-crawl';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { tryCreateCampfitRenderImpl } from '@/lib/ingestion/render-fetch';
import { getPool } from '@/lib/db';
import { loadLocalEnv } from './load-env';
import { enterPublicReporting } from './public-report';

const report = enterPublicReporting();
loadLocalEnv();

async function main() {
  const limit = Math.min(Math.max(Number(process.env.BROWSER_CRAWL_LIMIT) || 5, 1), 20);
  const totals = { requests: 0, camps: 0, read: 0, failed: 0 };
  const renderImpl = tryCreateCampfitRenderImpl();
  if (!renderImpl) {
    // Leave the requests waiting. Reading them without a browser settles nothing.
    report('Browser crawls', JSON.stringify({ ...totals, browser: false }));
    process.exitCode = 1;
    return;
  }
  const requests = await claimBrowserCrawls(limit);
  totals.requests = requests.length;
  for (const request of requests) {
    totals.camps += request.camps.length;
    try {
      const run = await runCrawlPipeline({
        triggeredBy: request.actor, trigger: 'MANUAL', campIds: request.camps, discover: false,
        fetchOptions: { renderImpl },
        forceExtract: request.options.forceExtract ?? true,
        ...(request.options.replaceReview ? { replaceReview: request.options.replaceReview } : {}),
        onProgress: (event) => {
          if (event.type === 'started') void recordBrowserCrawlRun(request.id, event.runId).catch(() => undefined);
        },
      });
      await recordBrowserCrawlRun(request.id, run.id);
      await finishBrowserCrawl(request.id);
      // A camp whose page the browser could not open (a 403, say) is an
      // error on the run, not a read.
      const failed = new Set(run.errorLog.map((entry) => entry.campId).filter((id) => request.camps.includes(id))).size;
      totals.read += request.camps.length - failed;
      totals.failed += failed;
    } catch (error) {
      totals.failed += request.camps.length;
      // The admin sees why; the public log only counts it.
      await finishBrowserCrawl(request.id, `The browser crawler could not read these camps: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500))
        .catch(() => undefined);
    }
  }
  report('Browser crawls', JSON.stringify(totals));
}

main()
  .catch(() => {
    report('Browser crawls failed');
    process.exitCode = 1;
  })
  .finally(() => getPool().end().catch(() => undefined));
