import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { waitingNote } from '@/app/admin/use-crawl';
import { retryCrawl } from '@/components/admin/retry-crawl';
import { OVERDUE_SQL, staffCrawlOptions } from '@/lib/admin/staff-crawl';

afterEach(() => vi.unstubAllGlobals());

it('says a crawl is in line, and owns up when that takes too long', () => {
  expect(waitingNote(0)).toBe('In line. The crawl usually starts within a few seconds.');
  expect(waitingNote(61)).toMatch(/may be busy or offline\. This crawl keeps its place/);
});

it('keeps the backup workflow’s quick check in step with the queue', () => {
  const workflow = readFileSync('.github/workflows/staff-crawls.yml', 'utf8');
  const query = OVERDUE_SQL.replace(/\s+/g, ' ').replace(/"/g, '\\"');
  expect(workflow.replace(/\s+/g, ' ')).toContain(query);
  expect(workflow).toContain('scripts/staff-crawls.ts');
});

it('turns a request into the crawl it asks for', () => {
  const request = { camps: ['c1'], actor: 'staff@campfit.test' };
  const plain = staffCrawlOptions({ ...request, options: {} });
  expect(plain).toMatchObject({ triggeredBy: 'staff@campfit.test', trigger: 'MANUAL', campIds: ['c1'] });
  expect(plain.retryUrls).toBeUndefined();
  const dates = staffCrawlOptions({ ...request, options: { forceExtract: false, retry: { url: 'https://camp.example/', extraction: false, dates: true } } });
  expect([...dates.retryUrls!]).toEqual([['c1', 'https://camp.example/']]);
  expect(dates.dateChecks!.ids.has('c1')).toBe(true);
  expect(dates).toMatchObject({ retryExtraction: false, forceExtract: false });
  expect(staffCrawlOptions({ ...request, options: { discover: true, discoveryRoots: { p1: 'https://camp.example/all' }, model: 'glm-5.4', dueOnly: true } }))
    .toMatchObject({ discover: true, providerDiscoveryRoots: { p1: 'https://camp.example/all' }, model: 'glm-5.4', dueOnly: true });
});

it('follows a retry to its run, through a missed check, and reports why one could not run', async () => {
  const answer = (body: object, ok = true) => ({ ok, json: async () => body });
  const fetcher = vi.fn()
    .mockResolvedValueOnce(answer({ waiting: { id: 'r1' } }))
    .mockResolvedValueOnce(answer({ runId: null, error: null }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(answer({ runId: 'run-9', error: null }));
  vi.stubGlobal('fetch', fetcher);
  expect(await retryCrawl('c1', 'old', 'https://camp.example/', 'full', 1)).toBe('/admin/crawls?runId=run-9');
  expect(fetcher.mock.calls[1]![0]).toBe('/api/admin/crawl/request/r1');
  fetcher.mockResolvedValueOnce(answer({ waiting: { id: 'r2' } })).mockResolvedValueOnce(answer({ runId: null, error: 'Snapshot storage is unavailable.' }));
  await expect(retryCrawl('c1', 'old', 'https://camp.example/', 'full', 1)).rejects.toThrow('Snapshot storage is unavailable.');
  fetcher.mockResolvedValueOnce(answer({ error: 'Reload the queue before retrying.' }, false));
  await expect(retryCrawl('c1', 'old', 'https://camp.example/', 'full', 1)).rejects.toThrow('Reload the queue');
});
