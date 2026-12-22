/**
 * Server-side rollout switches for pilot features. No server imports, so the
 * rules can be unit tested, but read the environment only on the server:
 * none of these variables is NEXT_PUBLIC, and a change needs a redeploy.
 *
 * A switch has three modes:
 *   off   — the default, and the reading of anything unrecognised. The
 *           feature reads nothing, writes nothing and shows nothing.
 *   staff — staff (admins and community moderators) can author and preview.
 *           Accounts named in <PREFIX>_ACCOUNTS see it too, within the scope
 *           below. Nobody else does.
 *   on    — every visitor sees it, within the scope below.
 *
 * Scope: <PREFIX>_LISTINGS (camp IDs) and <PREFIX>_COMMUNITIES (community
 * slugs), comma separated. Unset or empty means every listing. When either is
 * set, a listing is in scope if it is named in either. Staff always see
 * everything the feature would show, marked as a preview.
 */
import { isProduction } from './host';

export type RolloutMode = 'off' | 'staff' | 'on';

export type Rollout = {
  mode: RolloutMode;
  listings: ReadonlySet<string> | null;
  communities: ReadonlySet<string> | null;
  accounts: ReadonlySet<string>;
};

export type RolloutViewer = { staff: boolean; userId: string | null };
export const ANONYMOUS: RolloutViewer = { staff: false, userId: null };

type Env = Record<string, string | undefined>;

export function rolloutMode(raw: string | undefined): RolloutMode {
  const mode = raw?.trim().toLowerCase();
  return mode === 'staff' || mode === 'on' ? mode : 'off';
}

function list(raw: string | undefined): Set<string> | null {
  const items = (raw ?? '').split(',').map((item) => item.trim()).filter((item) => item && item.length <= 200);
  return items.length ? new Set(items) : null;
}

// The live site includes the parent and provider tools. A configured
// switch always wins. Feed ingestion, alerts and outbound reminders remain off.
const publicFeatures = new Set([
  'CAMPFIT_HOUSEHOLD_PLANNER', 'CAMPFIT_CARE_QUOTES', 'CAMPFIT_REGISTRATION_PREP',
  'CAMPFIT_REGISTRATION_EVENTS', 'CAMPFIT_PROVIDER_SEASON', 'CAMPFIT_PROVIDER_INSIGHTS',
  'CAMPFIT_PROVIDER_INSIGHTS_COLLECT', 'CAMPFIT_AVAILABILITY',
]);

export function readRollout(prefix: string, env: Env = process.env): Rollout {
  return {
    mode: rolloutMode(env[prefix] ?? (isProduction(env) && publicFeatures.has(prefix) ? 'on' : undefined)),
    listings: list(env[prefix + '_LISTINGS']),
    communities: list(env[prefix + '_COMMUNITIES']),
    accounts: list(env[prefix + '_ACCOUNTS']) ?? new Set(),
  };
}

export function inRolloutScope(rollout: Rollout, listing: { id: string; communitySlug: string }): boolean {
  if (!rollout.listings && !rollout.communities) return true;
  return Boolean(rollout.listings?.has(listing.id) || rollout.communities?.has(listing.communitySlug));
}

/** Whether this viewer sees the feature on this listing. */
export function rolloutShows(rollout: Rollout, viewer: RolloutViewer, listing: { id: string; communitySlug: string }): boolean {
  if (rollout.mode === 'off') return false;
  if (viewer.staff) return true;
  if (rollout.mode === 'staff' && !(viewer.userId && rollout.accounts.has(viewer.userId))) return false;
  return inRolloutScope(rollout, listing);
}

/** Shown to this viewer only because they are staff: say it is a preview. */
export function rolloutPreview(rollout: Rollout, viewer: RolloutViewer, listing: { id: string; communitySlug: string }): boolean {
  return rolloutShows(rollout, viewer, listing) && !rolloutShows(rollout, { ...viewer, staff: false }, listing);
}
