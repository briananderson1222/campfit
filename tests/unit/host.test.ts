import { afterEach, expect, it, vi } from 'vitest';
import { siteHost, visitorAddress, visitorCountry } from '@/lib/host';
import { isParentRequest } from '@/lib/parent-request';

afterEach(() => vi.unstubAllEnvs());

const headers = new Headers({
  host: 'campfit.run.example', 'cf-ipcountry': 'DE', 'cf-connecting-ip': '198.51.100.1',
  'x-campfit-host': 'camp.fit', 'x-campfit-country': 'US', 'x-campfit-ip': '203.0.113.7',
});

it('reads the visitor from the headers this host is told to trust, and no others', () => {
  expect([siteHost(headers), visitorCountry(headers), visitorAddress(headers)]).toEqual(['campfit.run.example', 'DE', '198.51.100.1']);
  vi.stubEnv('CAMPFIT_HOST_HEADER', 'x-campfit-host');
  vi.stubEnv('CAMPFIT_COUNTRY_HEADER', 'x-campfit-country');
  vi.stubEnv('CAMPFIT_CLIENT_IP_HEADER', 'x-campfit-ip');
  expect([siteHost(headers), visitorCountry(headers), visitorAddress(headers)]).toEqual(['camp.fit', 'US', '203.0.113.7']);
});

it('accepts a CampFit page only from the address the visitor asked for', () => {
  const from = (origin: string) => isParentRequest(new Request('https://campfit.run.example/api/growth', {
    method: 'POST', headers: { origin, host: 'campfit.run.example', 'x-campfit-host': 'camp.fit' } }));
  expect(from('https://camp.fit')).toBe(false);
  vi.stubEnv('CAMPFIT_HOST_HEADER', 'x-campfit-host');
  expect(from('https://camp.fit')).toBe(true);
  expect(from('https://campfit.run.example')).toBe(false);
  expect(from('https://example.org')).toBe(false);
});
