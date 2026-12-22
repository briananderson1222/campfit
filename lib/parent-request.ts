import { siteHost } from './host';

/** Account changes are only initiated by CampFit pages. Older browsers
 * without fetch metadata must still submit a matching Origin. */
export function isParentRequest(request: Request) {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return false;
  try {
    const url = new URL(origin);
    return url.host === siteHost(request.headers) && url.protocol === new URL(request.url).protocol;
  } catch {
    return false;
  }
}
