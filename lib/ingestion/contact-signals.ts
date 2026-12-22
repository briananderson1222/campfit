import { load } from 'cheerio';

// Published contact details on a provider's own page. Pure: no network, no
// model. It reads plain mailto links and visible text only, and never decodes
// an address a site has chosen to hide from automated readers.

export type ContactSignals = { emails: string[]; contactPages: string[] };

const EMAIL = /[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
// Inboxes that cannot answer a question about a camp.
const WRONG_INBOX = /^(?:no-?reply|do-?not-?reply|privacy|legal|abuse|webmaster|postmaster|jobs?|careers?|hr|press|media|donat\w*|giving|development|billing|accounting|unsubscribe|ada-?coordinator|accessibility|web-?(?:marketing|team|admin)|marketing|corporate|\w*communications|pr|your-?name|name|email|user|example)(?:[+._-]|$)/i;
const WRONG_DOMAIN = /(?:^|\.)(?:example\.(?:com|org)|domain\.com|email\.com|sentry\.io|wixpress\.com|squarespace\.com|godaddy\.com)$|\.(?:png|jpe?g|gif|svg|webp|css|js)$/i;
const CAMP_INBOX = /^(?:summer)?camps?\b|^(?:youth|programs?|education|registration|register|enrollment)\b/i;
const ROLE_INBOX = /^(?:info|contact|hello|hi|office|admin|mail|support|help|questions|ask|team|frontdesk|studio)\b/i;

const bare = (host: string) => host.replace(/^www\./, '').toLowerCase();
const related = (a: string, b: string) => a === b || a.endsWith('.' + b) || b.endsWith('.' + a);

/** Best inbox first: the provider's own domain, then a camp or general inbox over a person's. */
export function contactSignals(html: string, pageUrl: string): ContactSignals {
  const page = new URL(pageUrl);
  const site = bare(page.hostname);
  const $ = load(html);
  $('script,style,noscript,template,svg,iframe').remove();
  const found = new Map<string, { linked: boolean; at: number }>();
  const add = (raw: string, linked: boolean) => {
    const email = raw.trim().toLowerCase().replace(/^[._+-]+|[.]+$/g, '');
    const [inbox, domain] = email.split('@');
    if (!inbox || !domain || email.length > 254 || WRONG_INBOX.test(inbox) || WRONG_DOMAIN.test(domain)) return;
    const seen = found.get(email);
    if (seen) seen.linked ||= linked;
    else found.set(email, { linked, at: found.size });
  };
  $('a[href^="mailto:" i]').each((_, el) => {
    let to = $(el).attr('href')!.slice(7).split('?')[0];
    try { to = decodeURIComponent(to); } catch { /* keep the raw text */ }
    // One recipient only. A list is not an address.
    if ((to.match(EMAIL) ?? []).length === 1 && new RegExp('^' + EMAIL.source + '$', 'i').test(to.trim())) add(to, true);
  });
  $('br,p,div,li,td,span,a,h1,h2,h3,h4').after(' ');
  for (const match of $('body').text().match(EMAIL) ?? []) add(match, false);

  const score = (email: string) => {
    const [inbox, domain] = email.split('@');
    return (related(domain, site) ? 8 : 0) + (CAMP_INBOX.test(inbox) ? 5 : ROLE_INBOX.test(inbox) ? 3 : 0) + (found.get(email)!.linked ? 1 : 0);
  };
  const pages = new Set<string>();
  $('a[href]').each((_, el) => {
    if (!/\bcontact\b/i.test($(el).text() + ' ' + $(el).attr('href')!.replace(/[-_/]/g, ' '))) return;
    try {
      const url = new URL($(el).attr('href')!, page);
      url.hash = '';
      if (url.protocol === 'https:' && !url.username && related(bare(url.hostname), site) && url.href !== page.href) pages.add(url.href);
    } catch { /* not a link */ }
  });
  return {
    emails: [...found.keys()].sort((a, b) => score(b) - score(a) || found.get(a)!.at - found.get(b)!.at),
    contactPages: [...pages].sort((a, b) => a.length - b.length).slice(0, 3),
  };
}
