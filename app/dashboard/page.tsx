import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { checkoutPriceId } from "@/lib/stripe";
import { savePlan } from "@/lib/tier";
import { DashboardClient } from "@/components/dashboard-client";
import { getSavedCamps } from "@/lib/save-repository";

export const metadata = { robots: { index: false, follow: false } };

export default async function DashboardPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/login");
  }

  const [savedCamps, plan] = await Promise.all([getSavedCamps(user.id), savePlan(user.id)]);

  return (
    <DashboardClient
      initialSaves={savedCamps}
      userEmail={user.email ?? ""}
      isPremium={plan.isPremium}
      canUpgrade={Boolean(checkoutPriceId())}
      freeSaveLimit={plan.freeSaveLimit}
    />
  );
}
