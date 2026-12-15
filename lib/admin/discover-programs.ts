import { discoverCampsFromUrl } from '@/lib/ingestion/llm-discovery';
import { crawlModel, crawlStore, crawlSettings, CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { parseDomain } from '@/lib/admin/onboarding-validation';
import { EgressUrlPolicyError, evaluateEgressUrl } from '@/lib/security/egress-url-policy';
import { storeDiscoveredPrograms } from '@/lib/admin/crawl-onboarding-repository';

function domainToName(domain: string): string {
  const base = domain.split('.')[0];
  return base.replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** Discover programs before starting a targeted crawl, including a provider's first crawl. */
export async function discoverPrograms(url: string, communitySlug: string, existingProviderId?: string) {
  try {
    await evaluateEgressUrl(url, 'operatorDiscovery');
  } catch (error) {
    if (error instanceof EgressUrlPolicyError) {
      return { error: 'URL is not permitted for server-side discovery.', status: 422 } as const;
    }
    return { error: 'URL could not be validated for server-side discovery.', status: 422 } as const;
  }

  const domain = parseDomain(url);
  if (!domain) return { error: 'Invalid URL', status: 400 } as const;

  let discoveryDeps;
  try {
    discoveryDeps = { provider: crawlModel().provider, store: crawlStore() };
    await crawlSettings();
  } catch (error) {
    if (error instanceof CrawlSetupError) return { error: error.message, status: 503 } as const;
    throw error;
  }
  const discovery = await discoverCampsFromUrl(url, { ...discoveryDeps, egressProfile: 'operatorDiscovery' }).catch(() => null);
  if (!discovery || discovery.error) {
    return { error: 'Could not read programs from this page. Retry or check the provider link.', status: 422 } as const;
  }
  if (!discovery.stubs.length) {
    return { error: 'No camps found on that page. Try the camp\'s programs or schedule page.', status: 422 } as const;
  }

  try {
    return await storeDiscoveredPrograms({
      domain, name: domainToName(domain), url, communitySlug, existingProviderId, stubs: discovery.stubs,
    });
  } catch (error) {
    console.error('[onboard-url] could not save programs:', error);
    return { error: 'Could not save programs. Please retry discovery.', status: 500 } as const;
  }
}
