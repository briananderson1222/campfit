import { validSlug } from '@kontourai/directory';
import { createClient } from '@/lib/supabase/server';
import { isParentRequest } from '@/lib/parent-request';
import { acknowledge, follow, unfollow } from '@/lib/follow-repository';

function error(status: number, error: string) {
  return Response.json({ error }, { status });
}
async function change(request: Request) {
  if (!isParentRequest(request)) return error(403, 'Use CampFit to make this change.');
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return error(401, 'Sign in to follow camps.');
  const body = await request.json().catch(() => null);
  if (request.method === 'POST') {
    if (!validSlug(body?.area)) return error(400, 'Choose an area.');
    const result = await follow(user, body.area, body.filters);
    if (result === 'limit') return error(409, 'You can follow 20 searches. Remove one in Saved to add another.');
    if (!result) return error(400, 'Refresh and check your filters.');
  } else {
    if (typeof body?.id !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.id))
      return error(400, 'Choose a followed search.');
    if (request.method === 'PATCH') {
      if (!Array.isArray(body.ids) || !body.ids.every((id: unknown) => typeof id === 'string'))
        return error(400, 'Select matches.');
      const updated = await acknowledge(user.id, body.id, body.ids);
      if (!updated) return error(404, 'Search unavailable.');
      return Response.json({ success: true, follow: updated }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (!await unfollow(user.id, body.id)) return error(404, 'Search unavailable.');
  }
  return Response.json({ success: true });
}

export { change as POST, change as DELETE, change as PATCH };
