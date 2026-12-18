import { after, NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { createRun, EvalRequestError, runEvaluation, stopRun } from '@/lib/admin/evals';

export const maxDuration = 300;

const ID = /^[0-9a-f-]{36}$/;
const work = (runId: string) => after(() => runEvaluation(runId).catch((error) => console.error('[evals] run failed:', error)));

// Site admins only: a run spends model tokens.
export async function POST(request: Request) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Choose a model and a number of cases.' }, { status: 400 });
  // A long run reads in steps. The open page asks for the next step; a step
  // another request already holds does nothing.
  if (typeof body.continue === 'string') {
    if (!ID.test(body.continue)) return NextResponse.json({ error: 'Choose a run.' }, { status: 400 });
    work(body.continue);
    return NextResponse.json({ runId: body.continue });
  }
  try {
    const runId = await createRun(body as Parameters<typeof createRun>[0], auth.access.email);
    // The reads continue after the response. The page shows results as they land.
    work(runId);
    return NextResponse.json({ runId });
  } catch (error) {
    if (error instanceof EvalRequestError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

/** Stop a run. The pages it has read stay scored. */
export async function PATCH(request: Request) {
  const auth = await requireAdminAccess();
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await request.json().catch(() => null) as { id?: unknown } | null;
  if (!body || typeof body.id !== 'string' || !ID.test(body.id)) return NextResponse.json({ error: 'Choose a run.' }, { status: 400 });
  return await stopRun(body.id)
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: 'That run already finished. Reload the page.' }, { status: 409 });
}
