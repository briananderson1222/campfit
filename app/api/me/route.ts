import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { evaluateAdminAccess, isConfiguredAdmin } from '@/lib/admin/access';
import { getUserAccessProfile } from '@/lib/user-repository';

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ isAdmin: false });

  const { userRows, assignmentRows } = await getUserAccessProfile(user.id);

  const isAdmin = isConfiguredAdmin(user.email ?? '') || userRows[0]?.isAdmin === true;
  const tier = userRows[0]?.tier ?? 'FREE';
  const accessEval = evaluateAdminAccess({
    userId: user.id,
    email: user.email ?? '',
    isAdmin,
    assignments: assignmentRows,
    allowModerator: true,
  });
  const communities = 'access' in accessEval ? accessEval.access.communities : [];
  return NextResponse.json({
    isAdmin,
    isModerator: 'access' in accessEval && accessEval.access.isModerator,
    communities,
    moderatorCommunities: communities,
    tier,
    isPremium: tier === 'PREMIUM',
  });
}
