import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { startCheckout } from "@/lib/billing-checkout";
import type { BillingPlan } from "@/lib/billing-config";

const NO_STORE = { "Cache-Control": "no-store" };

/** Body {plan: 'monthly' | 'season'}. An empty body means monthly, as before plans existed. */
async function readPlan(request?: Request): Promise<BillingPlan | null> {
  const text = request ? await request.text() : "";
  if (!text.trim()) return "monthly";
  try {
    const plan = (JSON.parse(text) as { plan?: unknown } | null)?.plan ?? "monthly";
    return plan === "monthly" || plan === "season" ? plan : null;
  } catch {
    return null;
  }
}

export async function POST(request?: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers: NO_STORE });
  }
  const plan = await readPlan(request);
  if (!plan) {
    return NextResponse.json({ error: "Choose a monthly or season plan." }, { status: 400, headers: NO_STORE });
  }
  const result = await startCheckout(
    { id: user.id, email: user.email ?? "", name: user.user_metadata?.name ?? "" },
    plan,
  );
  return NextResponse.json(result.body, { status: result.status, headers: NO_STORE });
}
