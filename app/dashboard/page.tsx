import { feedbackInvites } from '@/lib/parent-feedback-repository';
import { Digest } from './digest';
import { getFollows } from '@/lib/follow-repository';
import { FollowedSearches } from '@/components/follows';
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { savePlan } from "@/lib/tier";
import { DashboardClient } from "@/components/dashboard-client";
import { careRulesFor } from "@/lib/care-quote-repository";
import { lazyViewer } from "@/lib/lazy-viewer";
import { getSavedCamps } from "@/lib/save-repository";
import { householdAccess } from "@/lib/household-access";
import { prepViewer, registrationPrepFor } from "@/lib/registration-prep-repository";
import { registrationTimelineFor } from "@/lib/registration-events-repository";

export const metadata = { robots: { index: false, follow: false } };

export default async function DashboardPage({searchParams}: {searchParams:Promise<{digest?:string; upgraded?:string; checkout?:string}>}) {
  const {digest, upgraded, checkout} = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/login");
  }

  const [savedCamps, plan, follows] = await Promise.all([getSavedCamps(user.id), savePlan(user.id), getFollows(user.id)]);
  // Registration prep, care quotes and registration dates read nothing while
  // their switches are off, and share one role lookup for this request.
  const viewer = lazyViewer(() => prepViewer(user));
  const campIds = savedCamps.map((saved) => saved.campId);
  const [prep, care, registrationDates, feedbackCampIds] = await Promise.all([
    registrationPrepFor(campIds, viewer),
    careRulesFor(campIds, viewer),
    registrationTimelineFor(savedCamps.map((saved) => saved.camp), viewer),
    savedCamps.some(s => s.selectedSessions?.length) ? feedbackInvites(user.id) : [],
  ]);

  return (
    <DashboardClient
      feedbackCampIds={feedbackCampIds}
      initialSaves={savedCamps}
      household={typeof (await householdAccess(user)) !== "string"}
      care={care}
      prep={prep}
      registrationDates={registrationDates}
      watched={follows.flatMap(f=>f.items.filter(item=>item.updates).map(item=>item.id))}
      following={<FollowedSearches key={user.id} follows={follows} digest={<Digest member={user.id} confirmed={!!user.email_confirmed_at} status={digest}/>} />}
      userEmail={user.email ?? ""}
      isPremium={plan.isPremium}
      checkout={upgraded === "true" ? "upgraded" : checkout === "cancelled" ? "cancelled" : undefined}
      freeSaveLimit={plan.freeSaveLimit}
    />
  );
}
