/**
 * Which Premium features /premium may list for a viewer. Pure: the page passes
 * in the switches and, for signed-in parents only, the viewer.
 */
import type { Rollout, RolloutViewer } from '@/lib/rollout';

type Switches = { alerts: Rollout; display: Rollout };

/** Everyone, everywhere: on, with no listing or community limits. */
export const sitewide = (rollout: Rollout) => rollout.mode === 'on' && !rollout.communities && !rollout.listings;

/** This viewer sees the feature somewhere (the same switch rules as camp pages). */
export const reaches = (rollout: Rollout, viewer: RolloutViewer) => rollout.mode === 'on'
  || (rollout.mode === 'staff' && (viewer.staff || (!!viewer.userId && rollout.accounts.has(viewer.userId))));

/** Guests: only what every visitor anywhere would get. */
export function guestExtras(household: Rollout, switches: Switches) {
  const plan = sitewide(household);
  return { household: plan, bulkWatch: plan && sitewide(switches.alerts) && sitewide(switches.display) };
}

/** Signed in: household from householdAccess; bulk watch also needs alerts and display for this viewer. */
export function memberExtras(household: boolean, switches: Switches, viewer: RolloutViewer | null) {
  return { household, bulkWatch: household && !!viewer && reaches(switches.alerts, viewer) && reaches(switches.display, viewer) };
}
