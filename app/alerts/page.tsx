import { notFound, redirect } from 'next/navigation';
import { HouseholdPremiumTeaser } from '@/components/household-premium';
import { SessionWatchList } from '@/components/session-watch-list';
import { householdAccess } from '@/lib/household-access';
import { isPremium } from '@/lib/household-premium-repository';
import { availabilitySwitches } from '@/lib/session-availability';
import { availabilityViewer, listWatches } from '@/lib/session-availability-repository';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reopen alerts', robots: { index: false, follow: false } };

/** A family's reopened-session alerts: pause, resume or stop each one. */
export default async function AlertsPage() {
  if (availabilitySwitches().alerts.mode === 'off') notFound();
  const viewer = await availabilityViewer();
  if (!viewer.userId) redirect('/auth/login?next=/alerts');
  const watches = await listWatches(viewer.userId).catch(() => []);
  // Free families who can use the household planner hear about one-click watching there (Premium).
  const access = await householdAccess().catch(() => 'off' as const);
  const teaser = typeof access !== 'string' && !await isPremium(viewer.userId);
  return (
    <main className="mx-auto max-w-2xl px-4 py-6">
      <SessionWatchList watches={watches} />
      {teaser && <div className="mt-4"><HouseholdPremiumTeaser where="alerts" /></div>}
    </main>
  );
}
