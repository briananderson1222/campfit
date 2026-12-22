import { pageActivity } from './public-metrics';

/** Public by design: it is in every ad request and in public/ads.txt. */
export const AD_CLIENT = 'ca-pub-8332505769102683';

/** Home, community and camp pages. Never planning, account, legal or comparison pages. */
export function adPage(path: string) {
  const page = pageActivity(path);
  return page === 'home' || page === 'directory' || page === 'detail';
}
