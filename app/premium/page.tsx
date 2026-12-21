import { publicMetadata } from '@/lib/seo/public-metadata';
import { createClient } from '@/lib/supabase/server';
import { savePlan } from '@/lib/tier';
import { householdAccess } from '@/lib/household-access';
import { householdRollout } from '@/lib/household-repository';
import { availabilitySwitches } from '@/lib/session-availability';
import { availabilityViewer } from '@/lib/session-availability-repository';
import { guestExtras, memberExtras } from '@/components/premium/extras';
import { PremiumPage } from '@/components/premium/premium-page';

export const metadata = publicMetadata('/premium', 'Free & Premium',
  'What CampFit Free includes, and what Premium adds for families planning camp.');

/**
 * Public. Premium features are listed only when this viewer can use them:
 * guests when the switches are on sitewide (environment only, no private read),
 * signed-in parents through householdAccess and the availability switches.
 */
export default async function Premium() {
  const { data: { user } } = await (await createClient()).auth.getUser().catch(() => ({ data: { user: null } }));
  const switches = availabilitySwitches();
  if (!user) return <PremiumPage signedIn={false} extras={guestExtras(householdRollout(), switches)} />;
  const [freeSaveLimit, access] = await Promise.all([
    savePlan(user.id).then(plan => plan.freeSaveLimit, () => undefined),
    householdAccess(user).catch(() => 'off' as const),
  ]);
  const household = typeof access !== 'string';
  const alertsOn = switches.alerts.mode !== 'off' && switches.display.mode !== 'off';
  const viewer = household && alertsOn ? await availabilityViewer(user) : null;
  return <PremiumPage signedIn freeSaveLimit={freeSaveLimit} extras={memberExtras(household, switches, viewer)} />;
}
