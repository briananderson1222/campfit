import { fetchSource } from '@kontourai/traverse/fetch';
import { createGuardedTraverseFetchOptions } from '@/lib/security/egress-url-policy';
import { CAMPFIT_FETCH_USER_AGENT } from './crawler-identity';
import type { PageObservation } from '@/lib/admin/catalog-checks';

// Plain HTTP only. A blocked request, robots denial, timeout or login
// challenge cannot establish that a family will see a broken page.
export async function readCatalogPage(url: string): Promise<PageObservation> {
  const { snapshot, error } = await fetchSource(
    {
      id: 'listing-image-link',
      url,
      userAgent: CAMPFIT_FETCH_USER_AGENT,
      timeoutMs: 12000,
      retries: 0,
      respectRobots: true,
    },
    createGuardedTraverseFetchOptions(undefined, 'storedCrawlTarget'),
  );
  if (error?.kind === 'http-error' && (error.status === 404 || error.status === 410))
    return { status: 'missing' };
  if (error || snapshot?.status !== 200 || snapshot.contentType !== 'html') return { status: 'unknown' };
  return { status: 'read', html: snapshot.body };
}
