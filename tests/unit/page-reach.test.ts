import { expect, it } from 'vitest';
import { pageReach } from '@/lib/ingestion/page-reach';

it('says whether a read loaded the camp’s main page, from how it ended', () => {
  expect(pageReach(null)).toBe('reached');
  expect(pageReach('http-error: HTTP 404 from https://camp.example/2027')).toBe('missing');
  expect(pageReach('http-error: HTTP 410 from https://camp.example/2027')).toBe('missing');
  expect(pageReach('http-error: HTTP 503 from https://camp.example/')).toBe('down');
  expect(pageReach('timeout: no response in 20000ms')).toBe('down');
  expect(pageReach('network: getaddrinfo ENOTFOUND camp.example')).toBe('down');
  // The page loaded; what failed came after.
  expect(pageReach('No usable answer. The model ran out of time.')).toBe('reached');
  expect(pageReach('traverse-recrawl:ambiguous-multi-item: page has 4 items and 0 name-matched "x"')).toBe('reached');
  // Says nothing about whether a family can open the page.
  expect(pageReach('http-error: HTTP 403 from https://camp.example/')).toBeUndefined();
  expect(pageReach('robots-denied: disallowed')).toBeUndefined();
  expect(pageReach('not-attempted: this crawl ran out of time before reading this listing. Crawl it again.')).toBeUndefined();
  expect(pageReach("http-error: One of this camp's pages could not be read (https://camp.example/dates): HTTP 404 from https://camp.example/dates")).toBeUndefined();
});
