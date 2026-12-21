import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { availabilitySwitches, isAvailabilityStatus, parseExport, parseSourceInput } from '@/lib/session-availability';
import {
  AvailabilityConflict,
  AvailabilityInvalid,
  bindExternal,
  importExport,
  retireBinding,
  saveSource,
  setSourceState,
  staffCheck,
} from '@/lib/session-availability-repository';

/**
 * Admins manage availability sources: create or edit a source, pause or
 * activate it, import an operator export, bind or retire an external ID,
 * and record a staff check. Closed while ingestion is off. Moderators
 * cannot change sources: a source binding reaches every listing it names.
 */
export async function POST(req: Request) {
  const switches = availabilitySwitches();
  if (switches.ingest.mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!auth.access.isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return NextResponse.json({ error: 'Send JSON.' }, { status: 415 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Send the change.' }, { status: 400 });
  const by = auth.access.email;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  try {
    switch (body.action) {
      case 'create':
      case 'edit': {
        const input = parseSourceInput(body);
        if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 });
        const id = await saveSource(input.value, by,
          body.action === 'edit' ? { id: str(body.id), version: Number(body.version) } : undefined, switches);
        return NextResponse.json({ ok: true, id });
      }
      case 'state': {
        const state = body.state === 'ACTIVE' || body.state === 'PAUSED' || body.state === 'TEST' ? body.state : null;
        if (!state) return NextResponse.json({ error: 'Choose test, active or paused.' }, { status: 400 });
        await setSourceState(str(body.id), state, Number(body.version));
        return NextResponse.json({ ok: true });
      }
      case 'import': {
        const rows = parseExport(str(body.text));
        if ('error' in rows) return NextResponse.json({ error: rows.error }, { status: 400 });
        const { counts } = await importExport(str(body.id), rows.value, {
          by, confirmed: body.confirmed === true, evidence: str(body.evidence), expiresOn: str(body.expiresOn), text: str(body.text), switches,
        });
        return NextResponse.json({ ok: true, counts });
      }
      case 'bind':
        await bindExternal(str(body.id), str(body.externalId), str(body.session), by);
        return NextResponse.json({ ok: true });
      case 'retire':
        await retireBinding(Number(body.binding));
        return NextResponse.json({ ok: true });
      case 'check': {
        if (!isAvailabilityStatus(body.status)) return NextResponse.json({ error: 'Choose a status.' }, { status: 400 });
        const { counts } = await staffCheck(str(body.session), body.status, str(body.evidence), by, new Date(), switches);
        return NextResponse.json({ ok: true, counts });
      }
      default:
        return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    }
  } catch (err) {
    if (err instanceof AvailabilityInvalid) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof AvailabilityConflict) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[availability] admin change failed', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not save the change.' }, { status: 500 });
  }
}
