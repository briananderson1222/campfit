import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { parseSheetInput } from '@/lib/care-sheet';
import {
  CareQuoteConflict,
  CareQuoteInvalid,
  careQuotesRollout,
  careSheetContext,
  saveSheet,
  withdrawSheet,
} from '@/lib/care-quote-repository';
import { denverDate } from '@/lib/types';

/**
 * Staff write a camp's care and fee rules: save a draft, publish or
 * withdraw. Closed while the CAMPFIT_CARE_QUOTES switch is off.
 */
export async function POST(req: Request, props: { params: Promise<{ campId: string }> }) {
  if (careQuotesRollout().mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { campId } = await props.params;
  const communitySlug = await getCampCommunitySlug(campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!communitySlug) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });

  // JSON only: a cross-site form cannot send it without a preflight.
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return NextResponse.json({ error: 'Send the care rules as JSON.' }, { status: 415 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Send the care rules.' }, { status: 400 });
  const by = auth.access.email;
  try {
    if (body.action === 'withdraw') {
      await withdrawSheet(campId, { id: body.id, version: body.version, by });
    } else if (body.action === 'draft' || body.action === 'publish') {
      const today = denverDate();
      const context = await careSheetContext(campId, today);
      if (!context) return NextResponse.json({ error: 'Camp unavailable.' }, { status: 404 });
      const input = parseSheetInput(body, { today, ...context });
      if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 });
      await saveSheet(campId, input.value, {
        publish: body.action === 'publish', checked: body.checked === true, id: body.id ?? undefined, version: body.version, by,
      });
    } else {
      return NextResponse.json({ error: 'Choose save, publish or withdraw.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof CareQuoteInvalid) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof CareQuoteConflict) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[care-quotes] save failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not save the care rules.' }, { status: 500 });
  }
}
