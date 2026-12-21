import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getBillingStatus } from "@/lib/billing";

export const dynamic = "force-dynamic";

// Membership and offers (docs/billing.md). Safe for visitors: it returns no
// account, customer or Stripe identifiers, and is never cached.
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const status = await getBillingStatus(user?.id ?? null);
  return NextResponse.json(status, { headers: { "Cache-Control": "no-store, private" } });
}
