/**
 * Who may use the household planner on this request: signed in, and inside
 * the CAMPFIT_HOUSEHOLD_PLANNER rollout. Off answers null before any read.
 */
import type { User } from '@supabase/supabase-js';
import { householdRollout, householdShows } from './household-repository';
import { prepViewer } from './registration-prep-repository';
import type { Rollout, RolloutViewer } from './rollout';
import { createClient } from './supabase/server';

export type HouseholdAccess = { user: User; viewer: RolloutViewer; rollout: Rollout };

/** 'off' while the switch is off or the viewer is outside the rollout, 'signin' when signed out. */
export async function householdAccess(known?: User | null): Promise<HouseholdAccess | 'off' | 'signin'> {
  const rollout = householdRollout();
  if (rollout.mode === 'off') return 'off';
  const user = known === undefined ? (await (await createClient()).auth.getUser()).data.user : known;
  if (!user) return 'signin';
  // Staff detection only matters in staff mode.
  const viewer = rollout.mode === 'on' && !rollout.communities ? { staff: false, userId: user.id } : await prepViewer(user);
  return householdShows(rollout, viewer) ? { user, viewer, rollout } : 'off';
}
