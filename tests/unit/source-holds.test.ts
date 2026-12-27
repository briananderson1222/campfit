import { readFileSync } from 'node:fs';
import { it, expect, vi, afterEach } from 'vitest';
import { pausedHost, sourceHolds, sourcePaused } from '@/lib/security/source-holds';
import { createGuardedFetch } from '@/lib/security/egress-url-policy';

afterEach(() => { vi.unstubAllEnvs(); });

it('holds a domain and its children until explicitly removed', () => {
  const holds = sourceHolds('Example.ORG., staff.example.test');
  expect(sourcePaused('https://WWW.example.org./x?y=2', holds)).toBe(true);
  expect(pausedHost('notexample.org', holds)).toBe(false);
  expect(pausedHost('example.org.other.net', holds)).toBe(false);
  expect(pausedHost('example.test', holds)).toBe(false);
  expect(pausedHost('example.org', sourceHolds(''))).toBe(false);
  for (const value of ['https://example.org/', '*', 'org', 'example.org,', 'user@example.org']) {
    expect(() => sourceHolds(value)).toThrow(/Invalid source pause/);
  }
});

it('stops a direct or redirected hold before resolving that host', async () => {
  vi.stubEnv('CAMPFIT_PAUSED_HOSTS', 'paused.test');
  const resolver = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
  const read = createGuardedFetch({ profile: 'storedCrawlTarget', resolver,
    responseOracle: { responses: [{ status: 302, headers: { location: 'https://www.paused.test/' } }] } });
  await expect(read('https://paused.test/')).rejects.toMatchObject({ code: 'DENIED_HOST' });
  expect(resolver).not.toHaveBeenCalled();
  await expect(read('https://allowed.test/')).rejects.toMatchObject({ code: 'DENIED_HOST' });
  expect(resolver.mock.calls).toEqual([['allowed.test']]);
});

it('carries the same private hold setting to scheduled and backup reads', () => {
  for (const workflow of ['scrape', 'staff-crawls']) {
    const job = readFileSync('.github/workflows/' + workflow + '.yml', 'utf8');
    expect(job).toContain('CAMPFIT_PAUSED_HOSTS: ${{ secrets.CAMPFIT_PAUSED_HOSTS }}');
  }
});
