import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { browserNote } from '@/app/admin/use-crawl';
import { WAITING_SQL } from '@/lib/admin/browser-crawl';

it('tells staff where a browser crawl went and when it starts', () => {
  expect(browserNote({ id: 'x', count: 1, dispatched: true }, false))
    .toBe('This camp’s pages need a browser, so the browser crawler on GitHub reads it. It is starting now and takes a few minutes.');
  expect(browserNote({ id: 'x', count: 2, dispatched: false }, true))
    .toBe('2 of these camps need a browser, so they went to the browser crawler on GitHub. It starts within ten minutes. Their run appears under Crawls.');
});

it('keeps the workflow’s quick check in step with the queue', () => {
  const workflow = readFileSync('.github/workflows/browser-crawls.yml', 'utf8');
  const query = WAITING_SQL.replace(/\s+/g, ' ').replace(/"/g, '\\"');
  expect(workflow.replace(/\s+/g, ' ')).toContain(query);
  expect(workflow).toContain('scripts/browser-crawls.ts');
  expect(workflow).toContain("cron: \"*/10 * * * *\"");
});
