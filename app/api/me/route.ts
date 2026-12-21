import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { evaluateAdminAccess, isConfiguredAdmin } from '@/lib/admin/access';
import { getUserAccessProfile } from '@/lib/user-repository';
import { savePlan } from '@/lib/tier';
import { previewPhase } from '@/lib/registration-preview';

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ isAdmin: false, previewPhase: previewPhase() });

  const [{ userRows, assignmentRows }, plan] = await Promise.all([getUserAccessProfile(user.id), savePlan(user.id)]);

  const isAdmin = isConfiguredAdmin(user.email ?? '') || userRows[0]?.isAdmin === true;
  // Effective Premium: paid, season pass or complimentary (lib/billing-access.ts),
  // or the registration preview (lib/registration-preview.ts).
  const tier = plan.isPremium ? 'PREMIUM' : 'FREE';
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
    isPremium: plan.isPremium,
    freeSaveLimit: plan.freeSaveLimit,
    /** Premium only through the registration preview. */
    premiumPreview: plan.preview,
    previewPhase: plan.previewPhase,
  });
}
