import { isParentRequest } from '@/lib/parent-request';
import { previewPhase } from '@/lib/registration-preview';
import { signupSource } from '@/lib/registration-campaign';
import { createClient } from '@/lib/supabase/server';
import { recordCampaignSignup } from '@/lib/registration-signups';

export async function POST(request: Request) {
  if (!isParentRequest(request)) return new Response(null, { status: 403 });
  const done = new Response(null, { status: 204 });
  if (request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1' ||
      request.body || previewPhase() === 'off') return done;
  const marker = request.headers.get('x-campfit-campaign');
  if (!marker) return done;
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user?.email_confirmed_at || !user.email) return done;
  const source = signupSource(marker, user.created_at, Date.now());
  if (source) await recordCampaignSignup({ id: user.id, email: user.email }, source, marker.split('.')[2] ?? null);
  return done;
}
