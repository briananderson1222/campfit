import { NextResponse } from 'next/server';
import { householdAccess } from '@/lib/household-access';
import { isPremium, MAX_WATCHES_PER_REQUEST, watchSavedSessions } from '@/lib/household-premium-repository';
import { isParentRequest } from '@/lib/parent-request';
import { availabilitySwitches } from '@/lib/session-availability';

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * Premium: start reopen alerts on several saved sessions from the household
 * plan in one click (docs/household-planner.md#premium). 404 while the
 * household planner or availability alerts are off for this account. Only
 * starts watches; whether email goes out stays with the alert job and
 * CAMPFIT_AVAILABILITY_ALERTS_SEND.
 */
export async function POST(request: Request) {
  if (!isParentRequest(request)) return json({ error: 'Use CampFit to make this change.' }, 403);
  const switches = availabilitySwitches();
  if (switches.alerts.mode === 'off' || switches.display.mode === 'off') return json({ error: 'Not found' }, 404);
  const access = await householdAccess();
  if (access === 'off') return json({ error: 'Not found' }, 404);
  if (access === 'signin') return json({ error: 'Sign in first.' }, 401);
  if (!await isPremium(access.user.id)) return json({ error: 'Watching several sessions at once is part of Premium.', premium: '/premium' }, 403);

  const body = (await request.json().catch(() => null)) as { sessions?: unknown } | null;
  const raw = Array.isArray(body?.sessions) ? body.sessions : [];
  const sessions = [...new Set(raw.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 200))];
  if (!sessions.length || sessions.length !== raw.length || sessions.length > MAX_WATCHES_PER_REQUEST)
    return json({ error: `Choose 1 to ${MAX_WATCHES_PER_REQUEST} saved sessions.` }, 400);
  try {
    return json({ results: await watchSavedSessions(access.user, sessions, { switches }) });
  } catch (err) {
    console.error('[household] watch failed', err instanceof Error ? err.message : err);
    return json({ error: 'Could not save the alerts.' }, 500);
  }
}
