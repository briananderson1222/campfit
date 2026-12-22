import { adSettings, adsAllowed } from '@/lib/ad-settings';
import { createClient } from '@/lib/supabase/server';

/** The ad unit for this visitor, or null. Any signed-in account gets null, and so does any failure. */
export async function GET(request: Request) {
  const answer = (slot: string | null) =>
    Response.json(slot ? { slot } : null, { headers: { 'Cache-Control': 'private, no-store' } });
  try {
    if (!adsAllowed(request.headers)) return answer(null);
    const settings = await adSettings();
    if (!settings?.enabled || !settings.slot) return answer(null);
    const { data, error } = await (await createClient()).auth.getUser();
    // No session is the only answer that means "visitor". An auth outage does not.
    const visitor = !data.user && error?.name === 'AuthSessionMissingError';
    return answer(visitor ? settings.slot : null);
  } catch {
    return answer(null);
  }
}
