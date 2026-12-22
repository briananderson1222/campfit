import { isParentRequest } from "@/lib/parent-request";
import { NextResponse } from 'next/server';
import { currentAccount } from '@/lib/auth/server';
import { getInviteCode } from '@/lib/referrals';
import { upsertSaveUser } from '@/lib/save-repository';

export async function POST(request: Request) {
  if (!isParentRequest(request)) return NextResponse.json({ error: "Use CampFit to make this change." }, { status: 403 });
  const user = await currentAccount();
  if (!user?.email) return NextResponse.json({ code: null });
  await upsertSaveUser({ id: user.id, email: user.email, name: user.name });
  return NextResponse.json({ code: await getInviteCode(user.id) });
}
