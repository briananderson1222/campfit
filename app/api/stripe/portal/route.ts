import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { openPortal } from "@/lib/billing-checkout";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const result = await openPortal(user.id);
  return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
