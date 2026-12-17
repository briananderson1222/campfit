/**
 * scripts/intake-links.ts — the browser half of staff link intake.
 *
 * The website reads a handed-over link without a browser. A page that only
 * shows its camps after JavaScript runs is saved as `queued` ("LinkIntake",
 * migration 045). This job opens each waiting link in Chromium, runs the same
 * intake the website runs, crawls the camps it drafts and settles the row.
 *
 * Public logs get aggregate counts only (docs/public-workflow-privacy.md).
 * Links, names and errors stay in the row for the admin pages.
 */
import { discoverPrograms } from '@/lib/admin/discover-programs';
import { settleIntake, waitingLinks } from '@/lib/admin/link-intake';
import { runCrawlPipeline } from '@/lib/ingestion/crawl-pipeline';
import { tryCreateCampfitRenderImpl } from '@/lib/ingestion/render-fetch';
import { getPool } from '@/lib/db';
import { loadLocalEnv } from './load-env';
import { enterPublicReporting } from './public-report';

const report = enterPublicReporting();
loadLocalEnv();

async function main() {
  const dry = process.env.DRY_RUN === 'true';
  const limit = Math.min(Math.max(Number(process.env.INTAKE_LIMIT) || 10, 1), 25);
  const waiting = await waitingLinks(limit);
  const totals = { waiting: waiting.length, added: 0, listed: 0, failed: 0, camps: 0, crawled: 0 };
  if (dry || !waiting.length) {
    report('Link intake', JSON.stringify({ dry, ...totals }));
    return;
  }
  const renderImpl = tryCreateCampfitRenderImpl();
  if (!renderImpl) {
    // Leave the links waiting. Reading them again without a browser settles nothing.
    report('Link intake', JSON.stringify({ ...totals, browser: false }));
    process.exitCode = 1;
    return;
  }
  const fetchOptions = { renderImpl };
  for (const link of waiting) {
    const discovery = await discoverPrograms(link.url, link.area, { fetchOptions })
      .catch(() => ({ error: 'The browser crawler could not read this page.', status: 500 } as const));
    if (discovery.error !== undefined) {
      // A setup problem is not about the link. Try it again on the next run.
      if (discovery.status === 503 || discovery.status === 500) continue;
      totals.failed += 1;
      // The crawler's browser loads a page's own files only, so a page built from another host's scripts stays blank.
      await settleIntake(link.id, { status: 'failed', detail: discovery.error + ' A browser could not read it either. Add the camp by hand from its page.' });
      continue;
    }
    const { newCampIds, outcome } = discovery;
    let run: string | undefined;
    if (newCampIds.length) {
      totals.camps += newCampIds.length;
      try {
        const result = await runCrawlPipeline({
          triggeredBy: link.actor, trigger: 'MANUAL', campIds: newCampIds, discover: false, fetchOptions,
        });
        run = result.id;
        totals.crawled += newCampIds.length;
      } catch {
        // The drafts exist and the daily refresh will read them.
      }
    }
    const status = newCampIds.length ? 'added' : 'listed';
    totals[status] += 1;
    await settleIntake(link.id, { status, provider: outcome.providerId, run, outcome });
  }
  report('Link intake', JSON.stringify(totals));
}

main()
  .catch(() => {
    report('Link intake failed');
    process.exitCode = 1;
  })
  .finally(() => getPool().end().catch(() => undefined));
