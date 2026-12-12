import { discoverCampsFromUrl } from '@/lib/ingestion/llm-discovery';
import { resolveExtractionProvider } from '@/lib/ingestion/resolve-extraction-provider';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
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

  // Run discovery on the URL
  let discoveryDeps: { provider: ReturnType<typeof resolveExtractionProvider>['provider']; store: ReturnType<typeof createCampfitSnapshotStore> };
  try {
    discoveryDeps = { provider: resolveExtractionProvider().provider, store: createCampfitSnapshotStore() };
  } catch (error) {
    console.error('[onboard-url] discovery provider unavailable:', error);
    return { error: 'Discovery provider is unavailable.', status: 422 } as const;
  }
  const discovery = await discoverCampsFromUrl(url, { ...discoveryDeps, egressProfile: 'operatorDiscovery' }).catch(() => null);
  if (!discovery) {
    return { error: 'No camps found on that page. Try the camp\'s programs or schedule page.', status: 422 } as const;
  }
  if (discovery.error) {
    return { error: 'Discovery failed for that URL', status: 422 } as const;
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
