import { NextResponse } from 'next/server';
import { householdAccess } from '@/lib/household-access';
import {
  changeHousehold, deleteHousehold, getHousehold, HouseholdConflict, HouseholdInvalid, HouseholdMissing, keepHousehold,
} from '@/lib/household-repository';
import { isParentRequest } from '@/lib/parent-request';
import { SUMMER_YEAR } from '@/lib/types';

// The parent's private household plan (docs/household-planner.md). 404 while
// the switch is off or the account is outside the rollout. Never cached.
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function guard(request?: Request) {
  if (request && !isParentRequest(request)) return json({ error: 'Use CampFit to make this change.' }, 403);
  const access = await householdAccess();
  if (access === 'off') return json({ error: 'Not found' }, 404);
  if (access === 'signin') return json({ error: 'Sign in to plan for your household.' }, 401);
  return access;
}

function failure(err: unknown) {
  if (err instanceof HouseholdInvalid) return json({ error: err.message }, 400);
  if (err instanceof HouseholdMissing) return json({ error: err.message }, 404);
  if (err instanceof HouseholdConflict) return json({ error: err.message }, 409);
  // Switched on before migration 064: say so instead of failing the page.
  if ((err as { code?: string })?.code === '42P01') return json({ error: 'Household planning is not available yet.' }, 503);
  console.error('[household] write failed', err instanceof Error ? err.message : err);
  return json({ error: 'Couldn’t save that change. Refresh and try again.' }, 500);
}

const scope = (access: Exclude<Awaited<ReturnType<typeof householdAccess>>, 'off' | 'signin'>) =>
  ({ rollout: access.rollout, staff: access.viewer.staff });

export async function GET() {
  const access = await guard();
  if (access instanceof NextResponse) return access;
  try {
    return json(await getHousehold(access.user.id, SUMMER_YEAR, scope(access)));
  } catch (err) {
    return failure(err);
  }
}

/** { keep: true, draft } saves the temporary plan; { action } changes a saved one. */
export async function POST(request: Request) {
  const access = await guard(request);
  if (access instanceof NextResponse) return access;
  const body = await request.json().catch(() => null);
  try {
    const household = body?.keep !== undefined
      ? await keepHousehold(access.user.id, SUMMER_YEAR, body.draft, { consent: body.keep === true, ...scope(access) })
      : await changeHousehold(access.user.id, SUMMER_YEAR, body?.action, scope(access));
    return json({ household });
  } catch (err) {
    return failure(err);
  }
}

/** Delete the whole household plan for this season. Saved camps and sessions stay. */
export async function DELETE(request: Request) {
  const access = await guard(request);
  if (access instanceof NextResponse) return access;
  try {
    await deleteHousehold(access.user.id, SUMMER_YEAR);
    return json({ deleted: true });
  } catch (err) {
    return failure(err);
  }
}
