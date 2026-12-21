import { NextResponse } from 'next/server';
import { isParentRequest } from '@/lib/parent-request';
import { availabilitySwitches } from '@/lib/session-availability';
import { AvailabilityInvalid, availabilityViewer, setWatch, type WatchAction } from '@/lib/session-availability-repository';

const ACTIONS: WatchAction[] = ['watch', 'pause', 'resume', 'stop'];

/**
 * A family starts, pauses, resumes or stops a reopened-session alert.
 * Closed while the alerts switch is off. Same-origin JSON only.
 */
export async function POST(request: Request) {
  const switches = availabilitySwitches();
  if (switches.alerts.mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isParentRequest(request)) return NextResponse.json({ error: 'Use CampFit to make this change.' }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { session?: unknown; action?: unknown } | null;
  const session = typeof body?.session === 'string' ? body.session : '';
  const action = ACTIONS.find((a) => a === body?.action);
  if (!session || session.length > 200 || !action) return NextResponse.json({ error: 'Choose a session and an action.' }, { status: 400 });
  // Pause, resume and stop work wherever alerts are on; starting one also needs the status shown.
  if (action === 'watch' && switches.display.mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const viewer = await availabilityViewer();
  if (!viewer.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    return NextResponse.json({ state: await setWatch(viewer, session, action, { switches }) });
  } catch (err) {
    if (err instanceof AvailabilityInvalid) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('[availability] watch failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not save the alert.' }, { status: 500 });
  }
}
