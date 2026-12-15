import { requireAdminAccess } from '@/lib/admin/access';
import { decideSource, DecisionError } from '@/lib/admin/source-decisions';

export async function POST(request: Request) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ error: 'Missing review.' }, { status: 400 });
  try {
    return Response.json(
      await decideSource(body, auth.access.email, auth.access.isAdmin ? undefined : auth.access.communities),
    );
  } catch (error) {
    if (error instanceof DecisionError)
      return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
