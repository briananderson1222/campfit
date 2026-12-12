import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getUsers } from '@/lib/admin/user-directory';

export async function GET() {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  return NextResponse.json({ users: await getUsers() });
}
