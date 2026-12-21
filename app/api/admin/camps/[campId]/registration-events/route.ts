import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { parseEventInput } from '@/lib/registration-events';
import {
  EventConflict,
  EventInvalid,
  eventSessionChoices,
  registrationEventsRollout,
  saveEvent,
  setEventStatus,
} from '@/lib/registration-events-repository';
import { prepSeasons } from '@/lib/registration-prep-repository';
import { denverDate } from '@/lib/types';

/**
 * Staff write a camp's registration dates: save a draft, publish, dispute,
 * confirm again or withdraw. Closed while CAMPFIT_REGISTRATION_EVENTS is off.
 */
export async function POST(req: Request, props: { params: Promise<{ campId: string }> }) {
  if (registrationEventsRollout().mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { campId } = await props.params;
  const communitySlug = await getCampCommunitySlug(campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!communitySlug) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });

  // JSON only: a cross-site form cannot send it without a preflight.
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return NextResponse.json({ error: 'Send the date as JSON.' }, { status: 415 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Send the date.' }, { status: 400 });
  const by = auth.access.email;
  try {
    if (body.action === 'dispute' || body.action === 'confirm' || body.action === 'withdraw') {
      const to = body.action === 'dispute' ? 'DISPUTED' : body.action === 'confirm' ? 'PUBLISHED' : 'WITHDRAWN';
      await setEventStatus(campId, { id: body.id, version: body.version, to, checked: body.checked === true, by });
    } else if (body.action === 'draft' || body.action === 'publish') {
      const today = denverDate();
      const [seasons, sessions] = await Promise.all([prepSeasons(campId), eventSessionChoices(campId, today)]);
      if (!seasons || !sessions) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });
      const input = parseEventInput(body, { seasons, sessionIds: sessions });
      if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 });
      await saveEvent(campId, input.value, {
        publish: body.action === 'publish', checked: body.checked === true,
        id: body.id ?? undefined, version: body.version, by, today,
      });
    } else {
      return NextResponse.json({ error: 'Choose save, publish, dispute, confirm or withdraw.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof EventInvalid) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof EventConflict) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[registration-events] save failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not save the date.' }, { status: 500 });
  }
}
