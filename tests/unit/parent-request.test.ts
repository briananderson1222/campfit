import { it, expect } from 'vitest';
import { isParentRequest } from '@/lib/parent-request';

it('requires a same-origin parent action, including older browsers using Origin', () => {
  const allowed = (headers: Record<string, string>) => isParentRequest(new Request('https://camp.fit/api/saves', {
    headers: { host: 'camp.fit', ...headers }, method: 'POST',
  }));
  expect(allowed({ 'sec-fetch-site': 'same-origin' })).toBe(true);
  expect(allowed({ origin: 'https://camp.fit' })).toBe(true);
  expect(allowed({})).toBe(false);
  expect(allowed({ origin: 'null' })).toBe(false);
  expect(allowed({ 'sec-fetch-site': 'cross-site' })).toBe(false);
  expect(allowed({ 'sec-fetch-site': 'same-site' })).toBe(false);
});
