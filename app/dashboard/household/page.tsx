import { notFound, redirect } from 'next/navigation';
import { HouseholdPlanner } from '@/components/household-planner';
import { getDistinctCommunities } from '@/lib/camp-repository';
import { careRulesFor, careViewer } from '@/lib/care-quote-repository';
import { householdAccess } from '@/lib/household-access';
import { planOptions, type RulesByCamp } from '@/lib/household-plan';
import { householdSignals, isPremium } from '@/lib/household-premium-repository';
import { getHousehold } from '@/lib/household-repository';
import { routes } from '@/lib/routes';
import { getSavedCamps } from '@/lib/save-repository';
import { createClient } from '@/lib/supabase/server';
import { SUMMER_YEAR } from '@/lib/types';

export const metadata = { title: 'Household plan', robots: { index: false, follow: false } };

// Private household planning (docs/household-planner.md). Not found while
// CAMPFIT_HOUSEHOLD_PLANNER is off or the account is outside the rollout.
export default async function HouseholdPage() {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) redirect('/auth/login?next=' + encodeURIComponent('/dashboard/household'));
  const access = await householdAccess(user);
  if (typeof access === 'string') notFound();

  const saves = await getSavedCamps(user.id);
  const state = await getHousehold(user.id, SUMMER_YEAR, { rollout: access.rollout, staff: access.viewer.staff }).catch((err) => {
    console.error('[household] read failed', err instanceof Error ? err.message : err);
    return null;
  });
  if (!state) {
    return <main className="max-w-5xl mx-auto px-4 py-8"><p role="alert">Household planning is not available right now. Your saved camps are unchanged.</p></main>;
  }
  // Reviewed care sheets, when the care quote switch shows them (docs/care-quotes.md). Without one a quote is tuition only and never complete.
  const care = await careRulesFor(saves.map((s) => s.campId), () => careViewer(user));
  const rules: RulesByCamp = Object.fromEntries(Object.entries(care).map(([id, listing]) => [id, listing.seasons.find((r) => r.season === SUMMER_YEAR) ?? null]));
  // "Find camps" only ever opens a community with published camps; the planner picks one from the chosen calendars.
  const markets = (await getDistinctCommunities().catch(() => [])).map((c) => c.communitySlug);
  // Premium extras (docs/household-planner.md#premium): decided here, never in the browser.
  // Availability is what camp pages already show this viewer; a failed read shows none.
  const premium = await isPremium(user.id)
    ? { signals: await householdSignals(user, saves, SUMMER_YEAR).catch((err) => {
        console.error('[household] availability read failed', err instanceof Error ? err.message : err);
        return {};
      }) }
    : null;
  const saved = [...new Set(saves.map((s) => s.camp.communitySlug))];
  const findHref = saved.length === 1 && markets.includes(saved[0]) ? routes.community(saved[0]) : routes.home();

  return (
    <main className="max-w-5xl mx-auto px-4 py-6 sm:py-8">
      <HouseholdPlanner season={SUMMER_YEAR} options={planOptions(saves, SUMMER_YEAR)} calendars={state.calendars}
        initial={state.household} rules={rules} markets={markets} findHref={findHref} premium={premium} />
    </main>
  );
}
