import { manualDateRetryProgram } from '@/lib/admin/date-retry';
import { summerYear } from '@/lib/types';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { canRetryExtraction, getUncrawlableCamps } from '@/lib/admin/crawl-failure-repository';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { getCampCrawlTarget } from '@/lib/admin/crawl-repository';
import { queueStaffCrawl } from '@/lib/admin/staff-crawl';

export async function POST(req: Request, props: { params: Promise<{ campId: string }> }) {
  const params = await props.params;
  const communitySlug = await getCampCommunitySlug(params.campId);
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => null)) ?? {};
  const model: string | undefined = typeof body.model === 'string' ? body.model : undefined;

  const camp = await getCampCrawlTarget(params.campId);

  if (!camp) return NextResponse.json({ error: 'Camp not found' }, { status: 404 });
  if (!camp.websiteUrl) return NextResponse.json({ error: 'Add a valid camp website before crawling.' }, { status: 400 });

  // A retry from the failure queue must not supersede a proposal, even
  // when a reviewer opened it after the moderator loaded the page.
  const retry = body.failedRunId !== undefined;
  const fullRecrawl = body.fullRecrawl === true;
  if (fullRecrawl && (!retry || body.datesOnly)) {
    return NextResponse.json({ error: 'Choose a full recrawl or a date check for a current failure.' }, { status: 400 });
  }
  const version = body.replaceReview;
  if (version !== undefined && (retry || !version ||
      typeof version.id !== 'string' || typeof version.reviewSessionId !== 'string' ||
      !Number.isSafeInteger(version.expectedEventCount) || version.expectedEventCount < 0 ||
      !Array.isArray(version.appliedFields) || !version.appliedFields.every((key: unknown) => typeof key === 'string'))) {
    return NextResponse.json({ error: 'Reload the proposal before recrawling.' }, { status: 400 });
  }
  let retryExtraction = false;
  let match = false;
  if (retry) {
    const [failure] = await getUncrawlableCamps({ campId: camp.id });
    if (!failure || failure.latestRunId !== body.failedRunId || failure.pendingReview ||
        failure.websiteUrl !== body.websiteUrl || camp.websiteUrl !== body.websiteUrl) {
      return NextResponse.json({ error: 'This failure, website or review changed. Reload the queue before retrying.' }, { status: 409 });
    }
    match = !fullRecrawl && !!manualDateRetryProgram(failure, summerYear(new Date()));
    retryExtraction = !fullRecrawl && !match && canRetryExtraction(failure);
  }
  if (body.datesOnly && !match) {
    return NextResponse.json({ error: 'Program changed. Reload the failure queue.' }, { status: 409 });
  }
  const waiting = await queueStaffCrawl({
    campIds: [camp.id], actor: auth.access.email,
    options: {
      forceExtract: !retry || fullRecrawl,
      ...(model ? { model } : {}),
      ...(version ? { replaceReview: version } : {}),
      ...(retry ? { retry: { url: camp.websiteUrl, extraction: retryExtraction, dates: match } } : {}),
    },
  });
  return NextResponse.json({ waiting }, { status: 202 });
}
