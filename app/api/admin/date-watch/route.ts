import { requireAdminAccess } from '@/lib/admin/access';
import { updateDateWatch, WatchConflict } from '@/lib/admin/date-watch';

export async function POST(request: Request) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status });
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return new Response(null, { status: 415 });
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object') return new Response(null, { status: 400 });
  try {
    await updateDateWatch(data, auth.access.email, auth.access.isAdmin ? undefined : auth.access.communities);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof WatchConflict) return Response.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
