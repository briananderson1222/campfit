import { afterEach, expect, it, vi } from 'vitest';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { checkProviderPage } from '@/lib/ingestion/provider-drift';
import { runTraversePipelineForSource } from '@/lib/ingestion/traverse-pipeline';
import { createStubProvider } from '../fixtures/traverse/stub-provider';

afterEach(() => vi.unstubAllEnvs());

const page = '<html><body><main><h1>Winter Camp</h1><p>A week of fictional outdoor activities and guided painting for ages six through eight.</p><p>Fictional Town</p></main></body></html>';
function fixture(scenario: string, status: number) {
  const src = { key: 'fictional', name: 'Winter Camp', url: `https://${scenario}.example.org/list` };
  const resolver = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
  const rule = {
    urlSuffix: '/robots.txt', status, headers: { 'content-type': 'text/plain' },
    body: 'User-agent: *\nDisallow: ' + (scenario === 'deny' ? '/list' : ''),
    ...(scenario === 'network' ? { error: true } : {}),
  };
  const fetchOptions = {
    sleep: async () => {}, robotsCache: new Map(), politenessState: new Map(),
    egressResolver: resolver, deferOnRobotsFailure: false,
    egressResponseOracle: { responses: [rule, { urlSuffix: '/list', status: 200, body: page, headers: { 'content-type': 'text/html' } }] },
  };
  const provider = createStubProvider([
    { fieldPath: 'items[0].name', candidateValue: 'Winter Camp', needle: 'Winter Camp' },
    { fieldPath: 'items[0].city', candidateValue: 'Fictional Town', needle: 'Fictional Town' },
  ], { model: 'fixture' });
  const sink = vi.fn(async () => 'fixture');
  return { src, resolver, deps: { provider, sink, log: () => {}, store: createInMemorySnapshotStore(), fetchOptions } };
}

it.each([
  ['allow', 200, true], ['missing', 404, true], ['deny', 200, false], ['overload', 429, false],
  ['server', 503, false], ['network', 200, false], ['paused', 200, false],
] as const)('checks rules before extraction for %s', async (scenario, status, allowed) => {
  vi.stubEnv('CAMPFIT_PAUSED_HOSTS', 'paused.example.org');
  const { src, resolver, deps } = fixture(scenario, status);
  const result = await runTraversePipelineForSource(src, deps);
  expect(result.ok).toBe(allowed);
  expect(deps.sink).toHaveBeenCalledTimes(allowed ? 1 : 0);
  if (!allowed) {
    expect(result.providerCalls).toBe(0);
    expect(result.snapshotRef).toBeNull();
    expect(resolver).toHaveBeenCalledTimes(scenario === 'paused' ? 0 : 1);
  }
});

it('does not accept a change check on an unavailable rules file', async () => {
  const { src, deps, resolver } = fixture('drift', 503);
  const gate = await checkProviderPage(src, deps.store, deps.fetchOptions);
  expect(gate.result).toMatchObject({ kind: 'error', error: { robotsUnavailable: true } });
  expect(resolver).toHaveBeenCalledTimes(1);
});

it('stops a bounded crawl before reading its seed on a rules error', async () => {
  const { src, deps, resolver } = fixture('crawl', 503);
  const result = await runTraversePipelineForSource({ ...src, maxPages: 2, maxDepth: 1 }, deps);
  expect(result).toMatchObject({ ok: false, providerCalls: 0, snapshotRef: null });
  expect(resolver).toHaveBeenCalledTimes(1);
  expect(deps.sink).not.toHaveBeenCalled();
});

it.each([200, 503])('keeps the first page and flags a blocked follow-up after rules refresh (%i)', async status => {
  const { src, deps, resolver } = fixture('partial', 200);
  const responses = deps.fetchOptions.egressResponseOracle.responses;
  responses[1].body = page.replace('</main>', '<a href="/details">Details</a></main>');
  responses.push({ ...responses[0], status, body: 'User-agent: *\nDisallow: /details' });
  const result = await runTraversePipelineForSource({ ...src, maxPages: 2, maxDepth: 1 }, {
    ...deps,
    // Expire the first decision after resolving the listing request.
    fetchOptions: { ...deps.fetchOptions, now: () => resolver.mock.calls.length >= 2 ? 24 * 3_600_000 : 0 },
  });
  expect(result).toMatchObject({ ok: false, itemCount: 1, routedProposalIds: ['fixture'] });
  expect(result.fetchError).toBe(status === 200 ? 'Blocked by robots.txt' : 'Could not confirm robots.txt rules');
  expect(resolver).toHaveBeenCalledTimes(3);
  expect(deps.sink).toHaveBeenCalledTimes(1);
});

it('does not route a shell after the next rules check fails before rendering', async () => {
  const { src, deps, resolver } = fixture('shell', 200);
  const [rules, listing] = deps.fetchOptions.egressResponseOracle.responses;
  listing.body = `<html><body><!-- ${'x'.repeat(800)} --><h1>Winter Camp</h1><div id="root"></div></body></html>`;
  let time = 0;
  const extract = deps.provider.extract.bind(deps.provider);
  deps.provider.extract = async input => {
    time = 24 * 3_600_000;
    rules.status = 503;
    return extract(input);
  };
  const renderImpl = vi.fn(async () => ({ html: page }));
  const result = await runTraversePipelineForSource(src, {
    ...deps, fetchOptions: { ...deps.fetchOptions, now: () => time, renderImpl },
  });
  expect(result.ok).toBe(false);
  expect(result.fetchError).toContain('robots.txt');
  expect(result.shellEscalation).toMatchObject({ renderRetried: true, renderRetryFailed: true });
  expect(result.providerCalls).toBe(1);
  expect(resolver).toHaveBeenCalledTimes(3);
  expect(renderImpl).not.toHaveBeenCalled();
  expect(deps.sink).not.toHaveBeenCalled();
});
