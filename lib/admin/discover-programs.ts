import type { ExtractionProvider } from '@kontourai/traverse';
import type { FetchSourceOptions } from '@kontourai/traverse/fetch';
import { discoverCampsFromUrl, type DiscoveredCampStub, type DiscoveredPage, type DiscoveryResult } from '@/lib/ingestion/llm-discovery';
import { siteNameFromTitle } from '@/lib/ingestion/page-identity';
import { crawlModel, crawlStore, crawlSettings, CrawlSetupError } from '@/lib/ingestion/crawl-setup';
import { parseDomain } from '@/lib/admin/onboarding-validation';
import { EgressUrlPolicyError, evaluateEgressUrl } from '@/lib/security/egress-url-policy';
import { storeDiscoveredPrograms } from '@/lib/admin/crawl-onboarding-repository';
import { linkKey } from './link-text';
import { summerYear } from '@/lib/types';

/** A listing names many camps, and each name costs output. Twice the usual budget. */
const INTAKE_RESPONSE_LIMIT = 4096;

function domainToName(domain: string): string {
  const base = domain.split('.')[0];
  return base.replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * What to call a provider CampFit has not seen before. The site's declared
 * name comes first, then the part of the page title that spells the domain,
 * then the name the model quoted from the page. The bare domain is last.
 */
export function providerNameFor(domain: string, page?: DiscoveredPage): string {
  return page?.siteName
    || siteNameFromTitle(page?.title, domain)
    || page?.providerName?.name
    || domainToName(domain);
}

// A sign-up or meeting link is not a page about the camp. Crawl the listing instead.
const SIGN_UP = /zoom\.us|forms\.gle|docs\.google\.com\/forms|campintouch\.com|\/(register|registration|signup|sign-up|enroll|enrollment|apply|application|login|checkout|cart)(\/|$|\?|#)/i;

function similar(a: string, b: string): boolean {
  const tidy = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const left = tidy(a), right = tidy(b);
  return !!left && !!right && (left === right || left.includes(right) || right.includes(left));
}

/**
 * A page often names a camp twice: once in its menu and again in the body,
 * as "Baseball Camp" and "Baseball". Two names with one page are one camp,
 * and a name without a page that repeats a linked camp adds nothing.
 */
function distinct(stubs: DiscoveredCampStub[]): DiscoveredCampStub[] {
  const pages = new Set<string>();
  const linked = stubs.filter(stub => {
    if (!stub.detailUrl) return false;
    const key = linkKey(stub.detailUrl);
    if (pages.has(key)) return false;
    pages.add(key);
    return true;
  });
  const kept = new Set(linked);
  const names = new Set<string>();
  return stubs.filter(stub => {
    if (kept.has(stub)) return true;
    const name = stub.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (stub.detailUrl || names.has(name) || linked.some(other => similar(other.name, stub.name))) return false;
    names.add(name);
    return true;
  });
}

/**
 * The camps a page stands for. A page about one camp becomes that camp, read
 * from the page itself. A listing becomes each camp it names. A page about one
 * camp that also links to a sibling camp with its own page becomes both.
 */
export function campsOnPage(url: string, discovery: Pick<DiscoveryResult, 'stubs' | 'page' | 'sourceRef'>): { kind: 'camp' | 'listing'; stubs: DiscoveredCampStub[] } {
  const stubs = distinct(discovery.stubs.map(stub => {
    const signUp = stub.detailUrl && SIGN_UP.test(stub.detailUrl);
    return signUp ? { ...stub, detailUrl: null, detailUrlExcerpt: null, detailUrlLocator: null } : stub;
  }));
  const single = discovery.page?.campName;
  if (!single || !discovery.sourceRef) return { kind: 'listing', stubs };
  const own: DiscoveredCampStub = {
    name: single.name, detailUrl: null, snippet: null,
    excerpt: single.excerpt, locator: single.locator,
    nameExcerpt: single.excerpt, nameLocator: single.locator,
    detailUrlExcerpt: null, detailUrlLocator: null,
    sourceUrl: stubs[0]?.sourceUrl ?? url, sourceRef: discovery.sourceRef,
  };
  const siblings = stubs.filter(stub =>
    stub.detailUrl && linkKey(stub.detailUrl) !== linkKey(url) && !similar(stub.name, single.name));
  return { kind: 'camp', stubs: [own, ...siblings] };
}

export interface DiscoverProgramsOptions {
  existingProviderId?: string;
  /** A browser, where one is available. The website has none. */
  fetchOptions?: FetchSourceOptions;
}

type Reader = (opts: { rendered: boolean; second: boolean }) => Promise<DiscoveryResult | null>;

/**
 * Reads one handed-over page as many times as it takes to trust the answer:
 * once plainly, once in a browser when the plain read shows nothing and a
 * browser exists, and once more when a listing came back short.
 */
/**
 * The season a page says it is for, when that season is over: the latest year
 * its address, title or heading names, if that is before this season. A page
 * that names no year, or names this season or a later one, is current.
 */
export function pastSeason(url: string, page: Pick<DiscoveredPage, 'title' | 'heading'> | undefined, now: Date): number | null {
  let path = '';
  try { path = decodeURIComponent(new URL(url).pathname); } catch { path = ''; }
  const years = [path, page?.title ?? '', page?.heading ?? ''].join(' ').match(/(?<!\d)20\d{2}(?!\d)/g)?.map(Number) ?? [];
  if (!years.length) return null;
  const latest = Math.max(...years);
  return latest < summerYear(now) ? latest : null;
}

/**
 * What to tell staff when a site's robots rules refuse the link. A web host
 * serves every site at an address of its own beside the site's real one
 * ("camp.wpenginepowered.com"), and closes that copy to crawlers. Pages often
 * link their files there. The same file on the site's own address is open.
 */
export function refusedMessage(url: string): string {
  let host = '';
  try { host = new URL(url).hostname; } catch { host = ''; }
  const hosted = /\.(?:wpenginepowered\.com|wpengine\.com|kinsta\.cloud|pantheonsite\.io)$/i.test(host);
  return hosted
    ? `This link is on the site's hosting address (${host}), which tells crawlers to stay out. Use the same link on the camp's own address instead: replace ${host} with the camp's website, such as www.example.org.`
    : 'This site tells crawlers not to read this page, so CampFit will not. Add the camp by hand from the page, or use another page of the site.';
}

export async function readPrograms(url: string, read: Reader, browser: boolean, now = new Date()) {
  const nothing = (result: DiscoveryResult | null) =>
    !!result && !result.error && !result.stubs.length && !result.page?.campName;

  let rendered = false;
  let discovery = await read({ rendered, second: false });
  // Some pages only show their camps after JavaScript runs.
  // A PDF has no scripts to run, so a browser would read the same text.
  if (browser && discovery && !discovery.page?.fromPdf && (discovery.needsBrowser || nothing(discovery))) {
    rendered = true;
    discovery = await read({ rendered, second: false }) ?? discovery;
  }
  if (discovery?.refused) return { error: refusedMessage(url), status: 422 } as const;
  if (discovery?.noText) {
    return { error: 'This link is a file with no text to read, such as an image or a scanned PDF. Open it and add the camp by hand, or add a screenshot of it as a source on the camp.', status: 422 } as const;
  }
  if (!discovery || discovery.error) {
    return { error: 'Could not read programs from this page. Retry or check the provider link.', status: 422 } as const;
  }
  if (discovery.needsBrowser) {
    return { error: 'This page only shows its camps in a browser.', status: 422, needsBrowser: true } as const;
  }
  // A long listing is where a model drops names: a cut-off answer, or a name
  // it cannot point to on the page. Look once more and keep what either found.
  if (discovery.stubs.length && (discovery.incomplete || discovery.unverifiedNames)) {
    const again = await read({ rendered, second: true }).catch(() => null);
    if (again && !again.error && again.stubs.length) {
      discovery = {
        ...discovery,
        stubs: [...discovery.stubs, ...again.stubs],
        page: { ...again.page, ...discovery.page },
        incomplete: discovery.incomplete && again.incomplete ? discovery.incomplete : undefined,
      };
    }
  }
  const page = campsOnPage(url, discovery);
  // A listing of a season that is over would be drafted as that many finished
  // camps. Say which season it is and leave the directory alone.
  const season = pastSeason(url, discovery.page, now);
  if (season && page.kind === 'listing' && page.stubs.length > 1) {
    return {
      error: `This page lists the ${season} season, which is over. Hand over the provider's page for ${summerYear(now)}, or add the camp by hand.`,
      status: 422,
    } as const;
  }
  if (!page.stubs.length && discovery.page?.fromPdf) {
    return {
      error: 'This PDF was read, and it names no separately registered camps. If it is one camp\'s schedule or price grid, add it to that camp\'s source pages and crawl the camp.',
      status: 422,
    } as const;
  }
  if (!page.stubs.length) {
    return { error: 'No camps found on that page. Try the camp\'s programs or schedule page.', status: 422, needsBrowser: !browser } as const;
  }
  return { page, discovery };
}

/** Discover programs before starting a targeted crawl, including a provider's first crawl. */
export async function discoverPrograms(url: string, communitySlug: string, existing?: string | DiscoverProgramsOptions) {
  const options: DiscoverProgramsOptions = typeof existing === 'string' ? { existingProviderId: existing } : existing ?? {};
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

  let first: ExtractionProvider, store: ReturnType<typeof crawlStore>, retryModel: string | undefined;
  try {
    first = crawlModel(false, INTAKE_RESPONSE_LIMIT).provider;
    store = crawlStore();
    retryModel = (await crawlSettings()).retryModel;
  } catch (error) {
    if (error instanceof CrawlSetupError) return { error: error.message, status: 503 } as const;
    throw error;
  }
  const read: Reader = ({ rendered, second }) => discoverCampsFromUrl(url, {
    // The second look uses the retry model when Crawl settings name one.
    provider: second ? crawlModel(true, INTAKE_RESPONSE_LIMIT, retryModel).provider : first,
    store, egressProfile: 'operatorDiscovery', intake: true, fetchOptions: options.fetchOptions,
  }, rendered).catch(() => null);

  const found = await readPrograms(url, read, !!options.fetchOptions?.renderImpl);
  if (found.error !== undefined) return found;
  const { page, discovery } = found;

  try {
    const stored = await storeDiscoveredPrograms({
      domain, name: providerNameFor(domain, discovery.page), url, communitySlug,
      existingProviderId: options.existingProviderId, stubs: page.stubs,
    });
    if ('error' in stored) return stored;
    return {
      ...stored,
      outcome: { ...stored.outcome, pageKind: page.kind, ...(discovery.incomplete ? { incomplete: true } : {}) },
    };
  } catch (error) {
    console.error('[onboard-url] could not save programs:', error);
    return { error: 'Could not save programs. Please retry discovery.', status: 500 } as const;
  }
}
