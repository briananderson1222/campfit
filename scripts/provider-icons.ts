import { fetchSource } from '@kontourai/traverse/fetch';
import { getPool } from '@/lib/db';
import { captureProviderIcons, ICON_MAX_BYTES } from '@/lib/provider-icons';
import { CAMPFIT_FETCH_USER_AGENT } from '@/lib/ingestion/crawler-identity';
import { createGuardedFetch, createGuardedTraverseFetchOptions } from '@/lib/security/egress-url-policy';
import { enterPublicReporting, publicErrorCode } from './public-report';

// Never print site content, URLs or identifiers to public CI. Counts only.
const log = enterPublicReporting();
const fetchImage = createGuardedFetch({ profile: 'discoveredLink', maxBytes: ICON_MAX_BYTES });

async function main() {
  const limit = Number(process.env.ICON_LIMIT ?? 40);
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new Error('Invalid limit');
  if (process.env.DRY_RUN !== 'false') {
    log('Provider icons', JSON.stringify({ dry: true, limit }));
    return;
  }
  const counts = await captureProviderIcons(
    {
      // The home page is read like any provider page: robots.txt applies.
      async page(url) {
        const { snapshot, error } = await fetchSource(
          { id: 'provider-icon', url, userAgent: CAMPFIT_FETCH_USER_AGENT, timeoutMs: 12000, retries: 0, respectRobots: true },
          createGuardedTraverseFetchOptions(undefined, 'storedCrawlTarget'),
        );
        return !error && snapshot?.status === 200 && snapshot.contentType === 'html' ? snapshot.body : undefined;
      },
      async image(url) {
        const response = await fetchImage(url, {
          headers: { 'user-agent': CAMPFIT_FETCH_USER_AGENT, accept: 'image/*' },
          signal: AbortSignal.timeout(12000),
        });
        if (response.status !== 200) return;
        const bytes = new Uint8Array(await response.arrayBuffer());
        return bytes.length <= ICON_MAX_BYTES ? bytes : undefined;
      },
    },
    limit,
  );
  log('Provider icons', JSON.stringify(counts));
}

main()
  .catch((error) => {
    log('Provider icons failed', publicErrorCode(error));
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
