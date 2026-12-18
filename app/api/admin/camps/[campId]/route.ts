import { confirmProviderReview } from '@/lib/admin/provider-review';
import { canonicalTime } from '@/lib/ingestion/session-time';
import { NextResponse } from 'next/server';
import { CAMP_TYPE_LABELS, CATEGORY_LABELS } from '@/lib/types';
import { isValidHttpUrl } from '@/lib/admin/onboarding-validation';
import { requireAdminAccess } from '@/lib/admin/access';
import { registrationSeasonInput } from '@/lib/registration-season';
import { getCampCommunitySlug, getProviderCommunitySlug } from '@/lib/admin/community-access';
import { looksLikeArtifactName } from '@/lib/ingestion/content-guards';
import { bulkAttestCamp } from '@/lib/admin/bulk-attestation';
import { ADMIN_CAMP_EDITABLE_FIELDS as EDITABLE_FIELDS, programHeadingInput, updateAdminCampFields } from '@/lib/admin/camp-repository';
import { MAX_MORE_PAGES, morePagesInput } from '@/lib/admin/more-pages-input';

// `dataConfidence`/`lastVerifiedAt` are deliberately excluded: they are
// derived, cache-only columns whose sole writer is
// `lib/admin/verification-authority.ts`'s `refreshCampVerificationCache`
// (AC1's "sole computer" invariant) — allowing either through this
// dynamic-SET PATCH would let an admin flip `dataConfidence` to `VERIFIED`
// with zero backing Claim/Evidence/Event and no cache refresh (security
// review SF1). See `tests/integration/editable-fields.test.ts`.
/** Structural guardrail (V5/SF1): fail loud if either derived column ever reappears here. */
const FORBIDDEN_EDITABLE_FIELDS = ['dataConfidence', 'lastVerifiedAt'] as const;
for (const forbidden of FORBIDDEN_EDITABLE_FIELDS) {
  if (EDITABLE_FIELDS.has(forbidden)) {
    throw new Error(
      `EDITABLE_FIELDS must never include "${forbidden}" — it is a derived column whose sole ` +
        `writer is refreshCampVerificationCache (see this file's EDITABLE_FIELDS comment).`,
    );
  }
}

export async function PATCH(req: Request, props: { params: Promise<{ campId: string }> }) {
  const params = await props.params;
  const communitySlug = await getCampCommunitySlug(params.campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid camp update' }, { status: 400 });
  if ('name' in body && (typeof body.name !== 'string' || !body.name.trim() || looksLikeArtifactName(body.name))) {
    return NextResponse.json({ error: 'Enter the program name as shown by the provider.' }, { status: 400 });
  }
  for (const field of ['websiteUrl', 'applicationUrl']) {
    if (typeof body[field] === 'string') body[field] = body[field].trim();
    const url = body[field];
    if (url != null && (typeof url !== 'string' || !isValidHttpUrl(url))) {
      return NextResponse.json({ error: 'Enter a full http or https website address.' }, { status: 400 });
    }
  }
  if ('programHeading' in body) {
    const heading = programHeadingInput(body.programHeading);
    if (heading === undefined) return NextResponse.json({ error: 'Copy one heading from the provider’s page, up to 120 characters.' }, { status: 400 });
    body.programHeading = heading;
  }
  if ('morePages' in body) {
    const pages = morePagesInput(body.morePages, typeof body.mainPage === 'string' ? body.mainPage : null);
    if (pages === undefined) return NextResponse.json({ error: `Enter up to ${MAX_MORE_PAGES} full http or https addresses, none of them the camp’s main page.` }, { status: 400 });
    body.morePages = pages;
  }
  if ('registrationSeason' in body) {
    const season = registrationSeasonInput(body.registrationSeason);
    if (season === undefined) return NextResponse.json({ error: 'Choose the season these registration details describe.' }, { status: 400 });
    body.registrationSeason = season;
  }
  for (const [list, primary, labels] of [['campTypes', 'campType', CAMP_TYPE_LABELS], ['categories', 'category', CATEGORY_LABELS]] as const) {
    const values = body[list];
    if (values !== undefined && (!Array.isArray(values) || !values.length ||
        values.some(v => typeof v !== 'string' || !Object.hasOwn(labels, v)) ||
        (primary in body && !values.includes(body[primary])))) {
      return NextResponse.json({ error: 'Select at least one valid option including the primary value.' }, { status: 400 });
    }
  }

  if ('registrationOpenTime' in body) {
    const time = canonicalTime(body.registrationOpenTime);
    if (body.registrationOpenTime && !time) return NextResponse.json({ error: 'Enter a time with AM or PM.' }, { status: 400 });
    body.registrationOpenTime = time;
  }
  if (body.providerId != null && (typeof body.providerId !== 'string' || !communitySlug ||
    await getProviderCommunitySlug(body.providerId) !== communitySlug)) {
    return NextResponse.json({ error: 'Choose a provider in this community.' }, { status: 400 });
  }
  const updates = Object.entries(body).filter(([k]) => EDITABLE_FIELDS.has(k));
  if (updates.length === 0) return NextResponse.json({ error: 'No valid fields' }, { status: 400 });

  const result = await updateAdminCampFields(params.campId, updates, auth.access.email);
  if (!result) return NextResponse.json({ error: 'Camp not found' }, { status: 404 });

  return NextResponse.json({ ok: true });
}

/** Explicit VERIFIED mark — separate from PATCH to enforce intentionality. */
export async function POST(req: Request, props: { params: Promise<{ campId: string }> }) {
  const params = await props.params;
  const communitySlug = await getCampCommunitySlug(params.campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const action = body?.action;
  if (action === 'confirm_provider_review') {
    const overnight = body.overnightReason !== undefined || body.overnightConfirmed !== undefined;
    if (overnight && (body.overnightConfirmed !== true || typeof body.overnightReason !== 'string' ||
        !body.overnightReason.trim() || body.overnightReason.length > 500)) {
      return NextResponse.json({ error: 'Confirm the overnight exception and enter a reason.' }, { status: 400 });
    }
    if (!communitySlug || body.confirmed !== true || typeof body.version !== 'string' ||
        typeof body.note !== 'string' || !body.note.trim() || body.note.length > 1000) {
      return NextResponse.json({ error: 'Check all saved values and provide a source note.' }, { status: 400 });
    }
    const verified = await confirmProviderReview(params.campId, communitySlug, auth.access.email, body.version, body.note, body.overnightReason);
    return verified ? NextResponse.json({ verified }) :
      NextResponse.json({ error: 'Reload and review the current listing.' }, { status: 409 });
  }
  if (action !== 'mark_verified') return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  const result = await bulkAttestCamp(params.campId, auth.access.email);
  return NextResponse.json({
    ok: true,
    verified: result.dataConfidence === 'VERIFIED',
    dataConfidence: result.dataConfidence,
    attestedFieldCount: result.attestedFieldCount,
    gaps: result.gapRequirementIds,
  });
}
