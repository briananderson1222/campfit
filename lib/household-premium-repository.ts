/**
 * Server side of Premium household planning (docs/household-planner.md#premium).
 * Every rule stays where it already lives: the household rollout decides who
 * plans, getUserTier decides Premium, sessionAvailabilityFor decides what
 * status a viewer may see, and setWatch decides whether a reopen alert may
 * start. Sending stays with the alert job and its shadow switch.
 */
import type { Account } from './auth/account';
import { inSeason } from './household-plan';
import type { Signals } from './household-premium';
import type { RolloutViewer } from './rollout';
import { availabilitySwitches, type AvailabilitySwitches } from './session-availability';
import { AvailabilityInvalid, availabilityViewer, sessionAvailabilityFor, setWatch } from './session-availability-repository';
import { getSavedCamps } from './save-repository';
import { getUserTier } from './tier';

export const MAX_WATCHES_PER_REQUEST = 40;

type SavedForSignals = { camp: { id: string; communitySlug: string; schedules: { id: string; startDate: string }[] } }[];

/** Whether this account has Premium. Any read failure answers no: Free stays Free. */
export async function isPremium(userId: string): Promise<boolean> {
  try {
    return (await getUserTier(userId)) === 'PREMIUM';
  } catch (err) {
    console.error('[household] tier read failed', err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Observed status of the saved sessions in this season, as the camp pages
 * would show it to this viewer. Empty while the display switch is off, and
 * no read at all in that case. A test source shows to staff only.
 */
export async function householdSignals(user: Pick<Account, 'id' | 'email'>, saves: SavedForSignals, season: number,
  opts: { switches?: AvailabilitySwitches; viewer?: RolloutViewer; now?: Date } = {}): Promise<Signals> {
  const switches = opts.switches ?? availabilitySwitches();
  if (switches.display.mode === 'off') return {};
  const camps = new Map<string, { camp: { id: string; communitySlug: string }; ids: string[] }>();
  for (const { camp } of saves) {
    const ids = camp.schedules.filter((s) => inSeason(s.startDate, season)).map((s) => s.id);
    if (ids.length) camps.set(camp.id, { camp: { id: camp.id, communitySlug: camp.communitySlug }, ids });
  }
  if (!camps.size) return {};
  const viewer = opts.viewer ?? await availabilityViewer({ id: user.id, email: user.email ?? null });
  const signals: Signals = {};
  const results = await Promise.all([...camps.values()].map(({ camp, ids }) => sessionAvailabilityFor(camp, ids, viewer, { switches, now: opts.now })));
  for (const result of results) {
    if (!result) continue;
    for (const [session, view] of Object.entries(result.views)) {
      signals[session] = { kind: view.kind, watchable: Boolean(result.alerts && result.alerts.signedIn && view.alertable), watch: result.alerts?.watches[session] ?? null };
    }
  }
  return signals;
}

export type WatchOutcome = 'ACTIVE' | 'PAUSED' | 'unavailable' | 'not-saved';

/**
 * Start reopen alerts on several saved sessions at once. Only sessions of
 * the account's own saved camps; each one still passes every setWatch check
 * (live feed source, alerts and display in scope, not started). Already
 * watched stays as it is. One at a time to keep the load low.
 */
export async function watchSavedSessions(user: Pick<Account, 'id' | 'email'>, sessions: string[],
  opts: { switches?: AvailabilitySwitches; now?: Date } = {}): Promise<Record<string, WatchOutcome>> {
  const switches = opts.switches ?? availabilitySwitches();
  const saved = new Set((await getSavedCamps(user.id)).flatMap((s) => s.camp.schedules.map((x) => x.id)));
  const viewer = await availabilityViewer({ id: user.id, email: user.email ?? null });
  const results: Record<string, WatchOutcome> = {};
  for (const session of sessions) {
    if (!saved.has(session)) { results[session] = 'not-saved'; continue; }
    try {
      const state = await setWatch(viewer, session, 'watch', { switches, now: opts.now });
      results[session] = state === 'STOPPED' ? 'unavailable' : state;
    } catch (err) {
      if (!(err instanceof AvailabilityInvalid)) throw err;
      results[session] = 'unavailable';
    }
  }
  return results;
}
