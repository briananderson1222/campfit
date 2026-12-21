// The registration-season Premium preview: every signed-in family has Premium
// free from Jan 1 through Feb 28 2027, Mountain Time. It is computed from the
// clock on every call and never written to an account, so it ends by itself on
// Mar 1 and leaves tier, Stripe, referrals and saves exactly as they were.
//
// On: Vercel production (VERCEL_ENV=production), or a production build or
// runtime with no VERCEL_ENV, unless it is private dev. CAMPFIT_REGISTRATION_PREVIEW
// set to 1 turns it on anywhere (tests, dev) and 0 turns it off anywhere.
// Private dev stays off by default. Read at runtime, never build-inlined.

/** Jan 1 2027 00:00 in Denver (MST, UTC-7). Inclusive. */
export const PREVIEW_START = '2027-01-01T07:00:00.000Z';
/** Mar 1 2027 00:00 in Denver (MST, UTC-7). Exclusive: Feb 28 is the last day. */
export const PREVIEW_END = '2027-03-01T07:00:00.000Z';

export type PreviewPhase = 'upcoming' | 'active' | 'off';

const START_MS = Date.parse(PREVIEW_START);
const END_MS = Date.parse(PREVIEW_END);

// Indirect lookup so no bundler can inline a build-time value.
function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/** Whether the preview applies in this deployment at all (before checking the clock). */
export function previewEnabled(): boolean {
  const flag = env('CAMPFIT_REGISTRATION_PREVIEW');
  if (flag === '1') return true;
  if (flag === '0') return false;
  if (env('CAMPFIT_PRIVATE_DEV') === '1' || env('NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV') === '1') return false;
  const vercel = env('VERCEL_ENV');
  if (vercel) return vercel === 'production';
  return env('NODE_ENV') === 'production';
}

export function previewPhase(now: Date = new Date()): PreviewPhase {
  if (!previewEnabled()) return 'off';
  const t = now.getTime();
  if (Number.isNaN(t)) return 'off';
  if (t < START_MS) return 'upcoming';
  if (t < END_MS) return 'active';
  return 'off';
}

export function previewActive(now: Date = new Date()): boolean {
  return previewPhase(now) === 'active';
}
