import { fetchSource } from '@kontourai/traverse/fetch';
import { getPool } from '@/lib/db';
import { captureImageLinks } from '@/lib/listing-images';
import { CAMPFIT_FETCH_USER_AGENT } from '@/lib/ingestion/crawler-identity';
import { createGuardedTraverseFetchOptions } from '@/lib/security/egress-url-policy';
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
  const counts = await captureImageLinks(
    {
      // Read like any provider page: robots.txt applies. No picture is requested.
      async page(url) {
        const { snapshot, error } = await fetchSource(
          { id: 'listing-image-link', url, userAgent: CAMPFIT_FETCH_USER_AGENT, timeoutMs: 12000, retries: 0, respectRobots: true },
          createGuardedTraverseFetchOptions(undefined, 'storedCrawlTarget'),
        );
        return !error && snapshot?.status === 200 && snapshot.contentType === 'html' ? snapshot.body : undefined;
      },
    },
    limit,
  );
  log('Listing picture links', JSON.stringify(counts));
}

main()
  .catch((error) => {
    log('Listing picture links failed', publicErrorCode(error));
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
