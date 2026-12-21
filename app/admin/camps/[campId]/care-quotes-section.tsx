import { careQuotesRollout, careSessions, getStaffSheets } from '@/lib/care-quote-repository';
import { careSeasons } from '@/lib/care-sheet';
import { inRolloutScope } from '@/lib/rollout';
import { denverDate, type Camp } from '@/lib/types';
import { CareQuotesPanel } from './care-quotes';

/**
 * Staff care and fee rules for the admin camp page, loaded by the page itself
 * (a plain async loader, not an async component, so the page renders in one
 * synchronous pass). Reads nothing and returns null while CAMPFIT_CARE_QUOTES is off.
 */
export async function loadCareQuotesSection(camp: Pick<Camp, 'id' | 'communitySlug' | 'pricing'> & { archivedAt?: string | Date | null }) {
  const rollout = careQuotesRollout();
  if (rollout.mode === 'off') return null;
  const today = denverDate();
  const [sheets, sessions] = await Promise.all([
    getStaffSheets(camp.id).catch((err) => {
      console.error('[admin/camps] getStaffSheets failed:', err instanceof Error ? err.message : err);
      return 'unavailable' as const;
    }),
    careSessions(camp.id).catch(() => []),
  ]);
  const inScope = inRolloutScope(rollout, { id: camp.id, communitySlug: camp.communitySlug });
  return (
    <CareQuotesPanel
      campId={camp.id}
      sheets={sheets}
      sessions={sessions}
      // The admin loader returns decimal amounts as strings.
      pricing={camp.pricing.map((p) => ({ ...p, amount: Number(p.amount) }))}
      seasons={careSeasons(today)}
      audience={rollout.mode === 'on' && inScope ? 'families' : rollout.mode === 'staff' && rollout.accounts.size > 0 && inScope ? 'pilot' : 'staff'}
      archived={Boolean(camp.archivedAt)}
      today={today}
    />
  );
}
