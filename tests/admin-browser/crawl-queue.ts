import type { Page } from '@playwright/test';

/** What a crawl route answers. The request's id doubles as its run's id here. */
export const inLine = (run: string) => ({ status: 202, json: { waiting: { id: run, count: 1 } } });

/** Stands in for the worker: every queued crawl has started its run. */
export const crawlsStart = (page: Page) => page.route('**/api/admin/crawl/request/*', (route) =>
  route.fulfill({ json: { runId: new URL(route.request().url()).pathname.split('/').pop(), started: true, finished: false, error: null } }));
