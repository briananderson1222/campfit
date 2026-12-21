import { NextResponse } from 'next/server';
import {
  eventViewer,
  registrationEventsRollout,
  registrationRemindersRollout,
  ReminderRefused,
  setReminder,
} from '@/lib/registration-events-repository';

/**
 * A family turns one registration date's email reminder on or off (a week
 * and a day before). Closed unless both registration switches are on.
 */
export async function POST(req: Request) {
  if (registrationEventsRollout().mode === 'off' || registrationRemindersRollout().mode === 'off')
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return NextResponse.json({ error: 'Send JSON.' }, { status: 415 });
  const body = (await req.json().catch(() => null)) as { eventId?: unknown; on?: unknown } | null;
  if (!body || typeof body.eventId !== 'string' || body.eventId.length > 100 || typeof body.on !== 'boolean')
    return NextResponse.json({ error: 'Choose a date.' }, { status: 400 });
  const viewer = await eventViewer();
  if (!viewer.userId) return NextResponse.json({ error: 'Sign in to get reminders.' }, { status: 401 });
  try {
    const on = await setReminder(viewer, body.eventId, body.on);
    return NextResponse.json({ ok: true, on }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof ReminderRefused) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[registration-reminders] change failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not change the reminder.' }, { status: 500 });
  }
}
