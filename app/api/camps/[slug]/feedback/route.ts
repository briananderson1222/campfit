/**
 * /api/camps/[slug]/feedback — parent feedback (lib/parent-feedback.ts).
 * GET: public summary plus the caller's own answers. PUT/DELETE: the
 * caller's own answer for one year, from CampFit pages only. Every success
 * returns the same FeedbackState, never cached.
 */
import { createLimiter } from '@/lib/insight-signals';
import { isParentRequest } from '@/lib/parent-request';
import { parseFeedbackDelete, parseFeedbackInput } from '@/lib/parent-feedback';
import {
  campFeedbackYears, deleteFeedback, feedbackState, findFeedbackCamp, saveFeedback,
} from '@/lib/parent-feedback-repository';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const MAX_BODY = 1024;
// 20 changes per account per ten minutes, across camps.
const admit = createLimiter();

type Props = { params: Promise<{ slug: string }> };

const error = (status: number, message: string) =>
  Response.json({ error: message }, { status, headers: NO_STORE });

// Parameterized lookup; only bound the length.
const validSlug = (slug: string) => slug.length > 0 && slug.length <= 200;

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text().catch(() => null);
  if (text === null || text.length > MAX_BODY) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function camp(props: Props) {
  const { slug } = await props.params;
  return validSlug(slug) ? findFeedbackCamp(slug) : null;
}

async function currentUser() {
  const { data: { user } } = await (await createClient()).auth.getUser();
  return user;
}

export async function GET(_request: Request, props: Props) {
  const listing = await camp(props);
  if (!listing) return error(404, 'This listing is no longer available.');
  const user = await currentUser();
  return Response.json(await feedbackState(listing, user?.id ?? null), { headers: NO_STORE });
}

async function change(request: Request, props: Props) {
  if (!isParentRequest(request)) return error(403, 'Use CampFit to make this change.');
  const user = await currentUser();
  if (!user) return error(401, 'Sign in to share feedback.');
  const listing = await camp(props);
  if (!listing) return error(404, 'This listing is no longer available.');
  const body = await readJson(request);
  const years = campFeedbackYears(listing);

  let result;
  if (request.method === 'PUT') {
    const input = parseFeedbackInput(body, years);
    if (!input) return error(400, 'Choose a year, an answer and confirm your child attended.');
    if (!user.email_confirmed_at || !user.email) return error(403, 'Confirm your email to share feedback.');
    if (!admit(user.id, crypto.randomUUID())) return error(429, 'Too many changes. Try again in a few minutes.');
    result = await saveFeedback({ id: user.id, email: user.email }, listing.id, input);
  } else {
    const year = parseFeedbackDelete(body, years);
    if (year === null) return error(400, 'Choose a year.');
    if (!admit(user.id, crypto.randomUUID())) return error(429, 'Too many changes. Try again in a few minutes.');
    result = await deleteFeedback(user.id, listing.id, year);
  }
  if (result === 'gone') return error(404, 'This listing is no longer available.');
  if (result === 'unavailable') return error(503, 'Feedback is not available yet.');
  return Response.json(await feedbackState(listing, user.id), { headers: NO_STORE });
}

export { change as PUT, change as DELETE };
