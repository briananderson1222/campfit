/**
 * Who may use the household planner on this request: signed in, and inside
 * the CAMPFIT_HOUSEHOLD_PLANNER rollout. Off answers null before any read.
 */
import type { Account } from './auth/account';
import { householdRollout, householdShows } from './household-repository';
import { prepViewer } from './registration-prep-repository';
import type { Rollout, RolloutViewer } from './rollout';
import { currentAccount } from './auth/server';

export type HouseholdAccess = { user: Account; viewer: RolloutViewer; rollout: Rollout };

/** 'off' while the switch is off or the viewer is outside the rollout, 'signin' when signed out. */
export async function householdAccess(known?: Account | null): Promise<HouseholdAccess | 'off' | 'signin'> {
  const rollout = householdRollout();
  if (rollout.mode === 'off') return 'off';
  const user = known === undefined ? await currentAccount() : known;
  if (!user) return 'signin';
  // Staff detection only matters in staff mode.
  const viewer = rollout.mode === 'on' && !rollout.communities ? { staff: false, userId: user.id } : await prepViewer(user);
  return householdShows(rollout, viewer) ? { user, viewer, rollout } : 'off';
}
