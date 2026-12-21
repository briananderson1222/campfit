import { listedArea, stateFor, areaName } from './communities';
import { PREVIEW_END, PREVIEW_START } from './registration-preview';

// The first promotion day and both preview boundaries use Mountain time.
export const PROMOTION_START = '2026-12-20T07:00:00.000Z';
export const CAMPAIGN = 'registration_2027';
export const channels = {
  pta: { name: 'School newsletter', medium: 'email' },
  parent_group: { name: 'Parent group', medium: 'social' },
  provider: { name: 'Camp provider', medium: 'referral' },
  partner: { name: 'Community partner', medium: 'referral' },
  email: { name: 'Email', medium: 'email' },
  social: { name: 'Social', medium: 'social' },
} as const;
export const sources = ['onsite', 'email', 'partner', 'social', 'link', 'pta', 'parent_group', 'provider'] as const;
export type Source = typeof sources[number];
export const touchLifetime = 24 * 60 * 60 * 1000;

export function directoryArea(pathname: string) {
  const area = /^\/c\/([a-z-]+)(?:\/|$)/.exec(pathname)?.[1];
  return area && listedArea(area) ? area : null;
}

export function signupPeriod(created: string) {
  const t = Date.parse(created);
  if (!(t >= Date.parse(PROMOTION_START) && t < Date.parse(PREVIEW_END))) return null;
  return t < Date.parse(PREVIEW_START) ? 'prelaunch' : 'preview';
}

export function campaignSource(params: URLSearchParams): Source | null {
  if (params.get('utm_campaign') !== CAMPAIGN) return null;
  const src = params.get('utm_source');
  return src && Object.prototype.hasOwnProperty.call(channels, src) ? src as keyof typeof channels : 'link';
}

// A browser-reported first touch is a marketing signal only. The creation
// date comes from Auth, never from user-editable metadata or first save.
export function signupSource(marker: string | null, created: string, now: number): Source | null {
  const match = marker?.match(/^([a-z_]+)\.(\d{13})(?:\.([a-z-]+))?$/);
  if (!match || (match[3] && !listedArea(match[3])) || !sources.includes(match[1] as Source)) return null;
  const time = Number(match[2]);
  const joined = Date.parse(created);
  if (!signupPeriod(created) || time < Date.parse(PROMOTION_START) || time > joined ||
    joined > now || now - time >= touchLifetime) return null;
  return match[1] as Source;
}

export type Signup = { createdAt: string; confirmed: boolean; campaign: Source | null; campaignArea?: string | null };
export function matchesSignup(user: Signup, filter: string | undefined) {
  const period = signupPeriod(user.createdAt);
  switch (filter) {
    case 'campaign': return !!period && user.confirmed && !!user.campaign;
    case 'prelaunch': case 'preview': return user.confirmed && period === filter;
    default: return true;
  }
}

export function signupTotals(users: Signup[]) {
  const count = (filter: string) => users.filter(user => matchesSignup(user, filter)).length;
  const linked = users.filter(user => matchesSignup(user, 'campaign'));
  const groups = new Map<string, number>();
  for (const user of linked) {
    const area = user.campaignArea;
    const label = area && listedArea(area) ? areaName(area) + ', ' + stateFor(area) : 'No directory';
    groups.set(label, (groups.get(label) ?? 0) + 1);
  }
  return {
    directories: [...groups].sort((a,b) => b[1] - a[1]),
    prelaunch: count('prelaunch'), preview: count('preview'), campaign: linked.length,
    sources: sources.map(source => ({ source, count: linked.filter(u => u.campaign === source).length })).filter(s => s.count),
  };
}
