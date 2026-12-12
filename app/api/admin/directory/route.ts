import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { directoryDecision, DirectoryConflict } from '@/lib/admin/directory-actions';
import {
  getCandidate,
  rejectProviderCandidate,
  CandidateNotPendingError,
} from '@/lib/ingestion/discovery/candidate-repository';
import {
  onboardProviderCandidate,
  CandidateContextConflict,
} from '@/lib/ingestion/discovery/candidate-onboarding';
import { isValidHttpUrl } from '@/lib/admin/onboarding-validation';

export async function PATCH(request: Request) {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const scope = auth.access.isAdmin ? undefined : auth.access.communities;
  const actor = auth.access.email;
  const body = await request.json().catch(() => null);
  const { id, kind, action, version, target, targetVersion } = body ?? {};
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  const invalid = (error: string) => NextResponse.json({ error }, { status: 400 });
  if (!id || typeof id !== 'string' || !reason || reason.length > 500)
    return invalid('Provide a decision note of up to 500 characters.');
  try {
    if (kind === 'candidate') {
      const candidate = await getCandidate(id);
      if (!candidate || (scope && !scope.includes(candidate.communitySlug))) {
        return NextResponse.json({ error: 'Candidate unavailable.' }, { status: 404 });
      }
      if (action === 'reject') {
        await rejectProviderCandidate(id, { reviewedBy: actor, reviewerNotes: reason });
      } else if (
        action === 'onboard' &&
        !candidate.aggregatorSourceId &&
        candidate.websiteUrl &&
        isValidHttpUrl(candidate.websiteUrl)
      ) {
        const result = await onboardProviderCandidate(id, {
          onboardedBy: actor,
          reviewerNotes: reason,
          expectedCommunity: candidate.communitySlug,
        });
        return NextResponse.json(result);
      } else return invalid('Review the provider website and discovery source first.');
    } else {
      if (
        (kind !== 'camp' && kind !== 'provider') ||
        typeof version !== 'string' ||
        !['publish', 'hold', 'decline', 'merge'].includes(action)
      )
        return invalid('Choose a directory action.');
      if (
        action === 'merge' &&
        (!target || typeof target !== 'string' || target === id || typeof targetVersion !== 'string')
      ) {
        return invalid('Choose a different record to keep.');
      }
      await directoryDecision({ id, kind, version, action, target, targetVersion, reason }, actor, scope);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (
      error instanceof CandidateContextConflict ||
      error instanceof DirectoryConflict ||
      error instanceof CandidateNotPendingError
    ) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json({ error: 'Directory update failed.' }, { status: 500 });
  }
}
