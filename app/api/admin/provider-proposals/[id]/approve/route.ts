import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { isValidHttpUrl } from '@/lib/admin/onboarding-validation';
import { approveProviderProposal, getProviderProposalForApproval, providerReviewFields } from '@/lib/admin/provider-repository';

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const proposal = await getProviderProposalForApproval(params.id);
  if (!proposal) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const auth = await requireAdminAccess({ communitySlug: proposal.communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (proposal.status !== 'PENDING') return NextResponse.json({ error: 'Already reviewed' }, { status: 409 });

  const body = await request.json().catch(() => null);
  const changes = proposal.proposedChanges ?? {};
  if (!Array.isArray(body?.approvedFields) || !body.approvedFields.length) {
    return NextResponse.json({ error: 'Select at least one proposed field.' }, { status: 400 });
  }
  const entries: [string, unknown][] = [];
  for (const field of new Set(body.approvedFields)) {
    if (typeof field !== 'string' || !providerReviewFields.has(field) || !Object.hasOwn(changes, field)) {
      return NextResponse.json({ error: 'Select only fields from this proposal.' }, { status: 400 });
    }
    const diff = body.overrides?.[field] ?? changes[field];
    const value = diff && typeof diff === 'object' && 'new' in diff ? diff.new : diff;
    if ((field === 'name' && (typeof value !== 'string' || !value.trim())) ||
        (value !== null && typeof value !== (field === 'socialLinks' ? 'object' : 'string')) ||
        (field.endsWith('Url') && !isValidHttpUrl(value))) {
      return NextResponse.json({ error: `Check the proposed value for ${field}.` }, { status: 400 });
    }
    entries.push([field, value]);
  }
  const saved = await approveProviderProposal(params.id, proposal, entries, auth.access.email,
    typeof body.reviewerNotes === 'string' ? body.reviewerNotes.trim() || null : null);
  if (!saved) return NextResponse.json({ error: 'The provider or proposal has changed. Reload to review it again.' }, { status: 409 });
  return NextResponse.json({ ok: true });
}
