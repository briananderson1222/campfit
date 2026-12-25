/**
 * app/api/admin/chat/investigate/route.ts — listing investigation from the admin chat.
 *
 * POST { action: 'diagnose'|'read'|'extract'|'ask', campId, proposalId?, text?, message?, context?, model? }
 *   → Investigation & { ticket? }. Moderators may diagnose and ask about
 *   listings in their communities; reading pages and extracting are for site
 *   admins. `context` ({ reply, details? }, ask only) is the previous reply,
 *   passed on as unverified conversation; ask never returns facts. The
 *   listing is checked again after the investigation; if it or the review
 *   changed meanwhile, nothing is returned. A ticket is issued only to a site
 *   admin, only when there are facts that could be staged. An ask may also
 *   return `action` ({ name, command? }, lib/admin/chat-action-tools.ts): an
 *   offer checked against the session's role and the request's review, for the
 *   browser to prepare and the person to confirm through the signed-in action
 *   routes. Nothing is run or written here.
 * POST { action: 'stage', campId, proposalId?, ticket, fields, confirmed: true }
 *   → { ok: true, proposalId }. Site admins only. Creates a separate PENDING
 *   proposal for the normal Survey review; never applies a value.
 *
 * Same-origin JSON, bounded input, per-user limit on model and network work,
 * no-store. The request text, question, context and reply are never stored or
 * logged; a ticket records only the stageable facts and their quotes.
 */
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { investigateCamp } from '@/lib/admin/investigate';
import {
  INVESTIGATE_LIMITS,
  actionableFacts,
  boundedInvestigation,
  issueStageTicket,
  loadCampContext,
  parseInvestigateRequest,
  requiresSiteAdmin,
  sameCampContext,
  stageInvestigationFacts,
  takeInvestigateSlot,
  type InvestigateRequest,
} from '@/lib/admin/investigate-review';
import type { AdminAccess } from '@/lib/admin/access';
import { readLimited } from '@kontourai/directory';
import { isParentRequest } from '@/lib/parent-request';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

const fail = (error: string, status: number, headers?: Record<string, string>) => json({ error }, status, headers);

export async function POST(request: Request) {
  if (!isParentRequest(request)) return fail('Forbidden', 403);
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return fail(auth.error, auth.status);

  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('Send JSON.', 415);
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > INVESTIGATE_LIMITS.bodyBytes) return fail('Request is too large.', 413);
  let raw: string | null;
  try {
    raw = await readLimited(request, INVESTIGATE_LIMITS.bodyBytes);
  } catch {
    return fail('Invalid request.', 400);
  }
  if (raw === null) return fail('Request is too large.', 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail('Invalid JSON.', 400);
  }
  const parsed = parseInvestigateRequest(body);
  if (!parsed.ok) return fail(parsed.error, parsed.status);
  const input = parsed.request;

  const action = input.kind === 'stage' ? 'stage' : input.action;
  if (requiresSiteAdmin(action) && !auth.access.isAdmin) return fail('Forbidden', 403);

  if (input.kind === 'stage') {
    try {
      const result = await stageInvestigationFacts(auth.access, input);
      switch (result.status) {
        case 'staged':
          return json({ ok: true, proposalId: result.proposalId });
        case 'missing':
          return fail('This investigation was not found. Run it again.', 404);
        case 'forbidden':
          return fail('Forbidden', 403);
        case 'expired':
          return fail('This investigation has expired. Run it again.', 410);
        case 'used':
          return fail('These facts were already staged.', 409);
        case 'stale':
        case 'invalid':
          return fail(result.error, result.status === 'stale' ? 409 : 400);
        case 'conflict':
          return json({ error: result.error, fields: result.fields }, 409);
      }
    } catch {
      return fail('Could not stage these facts.', 500);
    }
  }

  return investigate(auth.access, input, request.signal);
}

async function investigate(access: AdminAccess, input: InvestigateRequest, requestSignal: AbortSignal) {
  // Every investigation may call a model or fetch a page.
  const slot = takeInvestigateSlot(access.userId);
  if (!slot.ok) return fail('Too many investigations. Try again shortly.', 429, { 'Retry-After': String(slot.retryAfterSeconds) });
  try {
    const loaded = await loadCampContext(access, input.campId, input.proposalId);
    // A listing outside the moderator's communities looks like no listing.
    if (loaded.status === 'missing' || loaded.status === 'forbidden') return fail('Listing not found.', 404);
    if (loaded.status === 'proposal') return fail(loaded.error, 409);
    const { context } = loaded;

    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(INVESTIGATE_LIMITS.timeoutMs)]);
    let result;
    try {
      result = await investigateCamp({
        campId: context.camp.id,
        ...(context.proposal ? { proposalId: context.proposal.id } : {}),
        action: input.action,
        ...(input.text ? { text: input.text } : {}),
        ...(input.message ? { message: input.message } : {}),
        ...(input.context ? { context: input.context } : {}),
        ...(input.model ? { model: input.model } : {}),
        // From the session, never the request body: decides which actions an ask may offer.
        isAdmin: access.isAdmin === true,
        signal,
      });
    } catch {
      if (signal.aborted) return fail('The investigation took too long. Try again.', 504);
      return fail('Could not investigate this listing right now.', 502);
    }

    // An answer to a question is conversation only: it never carries facts.
    // Only an ask may offer an action, and the offer is prepared and confirmed elsewhere.
    if (input.action === 'ask') result = { ...result, facts: [] };
    else if (result.action) result = { ...result, action: undefined };

    // The listing may have moved out of scope or changed while the investigation ran.
    const after = await loadCampContext(access, input.campId, input.proposalId);
    if (after.status === 'missing' || after.status === 'forbidden') return fail('Listing not found.', 404);
    if (after.status === 'proposal') return fail(after.error, 409);
    if (!sameCampContext(context, after.context)) return fail('The listing changed during the investigation. Run it again.', 409);

    const facts = await actionableFacts(result, after.context, { text: input.text });
    const ticket = await issueStageTicket(access, after.context, result, facts);
    const scope = { isAdmin: access.isAdmin === true, proposal: !!after.context.proposal };
    return json({ ...boundedInvestigation(result, facts, scope), ...(ticket ? { ticket } : {}) });
  } catch {
    return fail('Could not investigate this listing right now.', 500);
  } finally {
    slot.release();
  }
}
