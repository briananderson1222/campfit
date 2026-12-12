import { NextResponse } from 'next/server';
import { getProposal, rejectCurrentProposal } from '@/lib/admin/review-repository';
import { recordReviewDecision } from '@/lib/admin/metrics-repository';
import { requireAdminAccess } from '@/lib/admin/access';
import { getProposalCommunitySlug } from '@/lib/admin/community-access';

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const communitySlug = await getProposalCommunitySlug(params.id);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { reviewerNotes, feedbackTags, reviewSessionId, expectedEventCount, appliedFields }: {
    reviewSessionId: string;
    expectedEventCount: number;
    appliedFields: string[];
    reviewerNotes?: string;
    feedbackTags?: string[];
  } = await request.json().catch(() => ({}));
  if (!reviewSessionId || !Number.isInteger(expectedEventCount) || !Array.isArray(appliedFields)) {
    return NextResponse.json({ error: 'Reload this review before rejecting changes.' }, { status: 400 });
  }

  const proposal = await getProposal(params.id);
  if (!proposal) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (proposal.status !== 'PENDING') return NextResponse.json({ error: 'Already reviewed' }, { status: 409 });

  const updated = await rejectCurrentProposal({
    id: params.id, reviewer: auth.access.email, notes: reviewerNotes, feedbackTags, reviewSessionId, expectedEventCount, appliedFields,
  });
  if (!updated) return NextResponse.json({ error: 'The review changed. Reload before rejecting changes.' }, { status: 409 });
  await recordReviewDecision({
    proposalId: params.id,
    runId: proposal.crawlRunId,
    approvedFields: [],
    rejectedFields: Object.keys(proposal.proposedChanges).filter(field => !proposal.appliedFields?.includes(field)),
    proposedChanges: proposal.proposedChanges,
    reviewerNotes,
    feedbackTags,
    extractionModel: proposal.extractionModel,
    overallConfidence: proposal.overallConfidence,
    finalDecision: true,
  });

  return NextResponse.json({ success: true });
}
