import { adSettings, adsAllowed } from '@/lib/ad-settings';
import { readSession } from '@/lib/auth/server';

/** The ad unit for this visitor, or null. Any signed-in account gets null, and so does any failure. */
export async function GET(request: Request) {
  const answer = (slot: string | null) =>
    Response.json(slot ? { slot } : null, { headers: { 'Cache-Control': 'private, no-store' } });
  try {
    if (!adsAllowed(request.headers)) return answer(null);
    const settings = await adSettings();
    if (!settings?.enabled || !settings.slot) return answer(null);
    // No session is the only answer that means "visitor". An auth outage does not.
    return answer((await readSession()).signedOut ? settings.slot : null);
  } catch {
    return answer(null);
  }
}
