import { Digest } from './digest';
import { getFollows } from '@/lib/follow-repository';
import { FollowedSearches } from '@/components/follows';
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { checkoutPriceId } from "@/lib/stripe";
import { savePlan } from "@/lib/tier";
import { DashboardClient } from "@/components/dashboard-client";
import { getSavedCamps } from "@/lib/save-repository";

export const metadata = { robots: { index: false, follow: false } };

export default async function DashboardPage({searchParams}: {searchParams:Promise<{digest?:string}>}) {
  const {digest} = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/login");
  }

  const [savedCamps, plan, follows] = await Promise.all([getSavedCamps(user.id), savePlan(user.id), getFollows(user.id)]);

  return (
    <DashboardClient
      initialSaves={savedCamps}
      watched={follows.flatMap(f=>f.items.filter(item=>item.updates).map(item=>item.id))}
      following={<FollowedSearches key={user.id} follows={follows} digest={<Digest member={user.id} confirmed={!!user.email_confirmed_at} status={digest}/>} />}
      userEmail={user.email ?? ""}
      isPremium={plan.isPremium}
      canUpgrade={Boolean(checkoutPriceId())}
      freeSaveLimit={plan.freeSaveLimit}
    />
  );
}
