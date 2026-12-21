import { checkAdditionalPages, rememberPage } from '@/lib/admin/catalog-checks';
import { getPool } from '@/lib/db';
import { captureImageLinks } from '@/lib/listing-images';
import { readCatalogPage } from '@/lib/ingestion/read-catalog-page';
import { enterPublicReporting, publicErrorCode } from './public-report';

// Never print site content, URLs or identifiers to public CI. Counts only.
const log = enterPublicReporting();

async function main() {
  const limit = Number(process.env.IMAGE_LINK_LIMIT ?? 40);
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new Error('Invalid limit');
  if (process.env.DRY_RUN !== 'false') {
    log('Listing picture links', JSON.stringify({ dry: true, limit }));
    return;
  }
  let failedChecks = 0;
  const counts = await captureImageLinks(
    {
      // Read like any provider page: robots.txt applies. No picture is requested.
      async page(url) {
        const page = await readCatalogPage(url);
        // A failed observation write must not discard a usable image.
        await rememberPage(url, page).catch(() => { failedChecks++; });
        return page.html;
      },
    },
    limit,
  );
  log('Listing picture links', JSON.stringify({ ...counts, failedChecks }));
  // The daily job reuses the above reads, plus at most 24 distinct
  // registration or schedule pages. Manual picture jobs stay picture-only.
  if (process.env.CHECK_SCHEDULE_LINKS === 'true')
    log('Additional catalog pages', JSON.stringify(await checkAdditionalPages(readCatalogPage, Math.min(limit, 24))));
}

main()
  .catch((error) => {
    log('Listing picture links failed', publicErrorCode(error));
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
