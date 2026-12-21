import { directory } from '@/lib/communities';
import { householdAccess } from '@/lib/household-access';
import { householdIcs } from '@/lib/household-calendar';
import { householdCalendarRows } from '@/lib/household-repository';
import { SUMMER_YEAR } from '@/lib/types';

/**
 * GET /api/household/calendar — the household's planned and registered
 * sessions, each once. ?campers=1 adds "Camper 1 & 2" to titles; nothing
 * else about a camper is ever included.
 */
export async function GET(request: Request) {
  const access = await householdAccess();
  if (access === 'off') return new Response('Not found', { status: 404 });
  if (access === 'signin') return new Response('Unauthorized', { status: 401 });
  const labels = new URL(request.url).searchParams.get('campers') === '1';
  const rows = await householdCalendarRows(access.user.id, SUMMER_YEAR).catch(() => []);
  const headers = { 'Cache-Control': 'no-store' };
  if (!rows.length) return new Response('Your household plan has no assigned sessions.', { status: 404, headers });
  return new Response(householdIcs(rows, { labels, origin: directory.origin }), {
    headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="campfit-household.ics"' },
  });
}
