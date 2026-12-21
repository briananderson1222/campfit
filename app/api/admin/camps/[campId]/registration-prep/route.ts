import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { parsePrepInput, parsePrepRecheck } from '@/lib/registration-prep';
import {
  PrepConflict,
  PrepInvalid,
  prepSeasons,
  recheckPrep,
  registrationPrepRollout,
  savePrep,
  withdrawPrep,
} from '@/lib/registration-prep-repository';
import { denverDate } from '@/lib/types';

/**
 * Staff write a camp's registration prep checklist: save a draft, publish,
 * recheck with no change, or withdraw. Closed while the switch is off.
 */
export async function POST(req: Request, props: { params: Promise<{ campId: string }> }) {
  if (registrationPrepRollout().mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { campId } = await props.params;
  const communitySlug = await getCampCommunitySlug(campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!communitySlug) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });

  // JSON only: a cross-site form cannot send it without a preflight.
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return NextResponse.json({ error: 'Send the checklist as JSON.' }, { status: 415 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Send the checklist.' }, { status: 400 });
  const today = denverDate();
  const by = auth.access.email;
  try {
    if (body.action === 'withdraw') {
      await withdrawPrep(campId, { id: body.id, version: body.version, by });
    } else if (body.action === 'recheck') {
      const dates = parsePrepRecheck(body, today);
      if ('error' in dates) return NextResponse.json({ error: dates.error }, { status: 400 });
      await recheckPrep(campId, dates.value, { id: body.id, version: body.version, checked: body.checked === true, by });
    } else if (body.action === 'draft' || body.action === 'publish') {
      const seasons = await prepSeasons(campId);
      if (!seasons) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });
      const input = parsePrepInput(body, { today, seasons });
      if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 });
      await savePrep(campId, input.value, {
        publish: body.action === 'publish', checked: body.checked === true,
        id: body.id ?? undefined, version: body.version, by,
      });
    } else {
      return NextResponse.json({ error: 'Choose save, publish, recheck or withdraw.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof PrepInvalid) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof PrepConflict) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[registration-prep] save failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not save the checklist.' }, { status: 500 });
  }
}
