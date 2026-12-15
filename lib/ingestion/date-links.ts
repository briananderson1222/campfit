export const portals = [
  'www.hisawyer.com',
  'www.activityhero.com',
  'anc.apm.activecommunities.com',
  'app.iclasspro.com',
  'registration.campbrainregistration.com',
];
export const privatePath =
  /login|sign[-_]?in|account|checkout|cart|logout|admin|payment|password|invite|token|reset|auth|cancel|delete|unsubscribe|reserve|confirm|purchase|submit|[a-z0-9]{32}/i;
export const ultra =
  /^https:\/\/www\.ultracamp\.com\/info\/upcomingSessions\.aspx\?idCamp=\d{1,7}&campCode=[A-Z0-9]{2,8}&lnkSubCategory2=[A-Za-z0-9+_-]{2,95}$/;
export function bookingPage(href: string) {
  if (ultra.test(href)) return true;
  const u = URL.parse(href);
  return (
    !!u &&
    u.href === href &&
    portals.includes(u.hostname) &&
    u.protocol === 'https:' &&
    !u.port &&
    !u.username &&
    !u.password &&
    !u.search &&
    !u.hash &&
    /^\/[a-z0-9_/-]{2,200}$/i.test(u.pathname) &&
    !privatePath.test(u.pathname)
  );
}

export function discoveryRoot(value: string | null) {
  const url = value && URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 1500)
    return null;
  url.hash = '';
  for (const key of ['usp', 'fbclid', 'utm_source', 'utm_campaign', 'utm_medium'])
    url.searchParams.delete(key);
  if (url.search || privatePath.test(url.pathname)) return null;
  return url.href;
}
