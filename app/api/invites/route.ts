import { isParentRequest } from "@/lib/parent-request";
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getInviteCode } from '@/lib/referrals';
import { upsertSaveUser } from '@/lib/save-repository';

export async function POST(request: Request) {
  if (!isParentRequest(request)) return NextResponse.json({ error: "Use CampFit to make this change." }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ code: null });
  await upsertSaveUser({ id: user.id, email: user.email, name: user.user_metadata?.name ?? '' });
  return NextResponse.json({ code: await getInviteCode(user.id) });
}
