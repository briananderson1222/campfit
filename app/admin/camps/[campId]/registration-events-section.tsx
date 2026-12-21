import { getStaffEvents, registrationEventsRollout, registrationRemindersRollout } from '@/lib/registration-events-repository';
import { inRolloutScope } from '@/lib/rollout';
import { denverDate, type Camp } from '@/lib/types';
import { RegistrationEventsPanel } from './registration-events';

/**
 * Staff registration dates for the admin camp page, loaded by the page itself
 * (a plain async loader, not an async component, so the page renders in one
 * synchronous pass). Reads nothing and returns null while its switch is off.
 */
export async function loadRegistrationEventsSection(camp: Pick<Camp, 'id' | 'communitySlug' | 'campType' | 'campTypes'> & { archivedAt?: string | Date | null }) {
  const rollout = registrationEventsRollout();
  if (rollout.mode === 'off') return null;
  const today = denverDate();
  const data = await getStaffEvents(camp.id, today).catch((err) => {
    console.error('[admin/camps] getStaffEvents failed:', err instanceof Error ? err.message : err);
    return 'unavailable' as const;
  });
  if (data === null) return null;
  const scope = { id: camp.id, communitySlug: camp.communitySlug };
  const inScope = inRolloutScope(rollout, scope);
  const reminders = registrationRemindersRollout();
  return (
    <RegistrationEventsPanel
      campId={camp.id}
      program={{ campType: camp.campType, campTypes: camp.campTypes ?? [] }}
      data={data}
      audience={rollout.mode === 'on' && inScope ? 'families' : rollout.mode === 'staff' && rollout.accounts.size > 0 && inScope ? 'pilot' : 'staff'}
      reminders={reminders.mode === 'off' || !inRolloutScope(reminders, scope) ? 'off' : reminders.mode === 'on' ? 'families' : 'pilot'}
      archived={Boolean(camp.archivedAt)}
      today={today}
    />
  );
}
