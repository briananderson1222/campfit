import { validSlug } from '@kontourai/directory';
import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { discoverPrograms } from '@/lib/admin/discover-programs';
import { cleanLink } from '@/lib/admin/link-text';
import { recentIntake, recordIntake, scoreIntake, type IntakeRecord } from '@/lib/admin/link-intake';
import { queueStaffCrawl } from '@/lib/admin/staff-crawl';

// The link is read, and its camps drafted, before answering.
export const maxDuration = 300;

const QUEUED = 'The website cannot open this page without a browser. It is saved for the browser crawler, which runs each day.';

/** The record is a convenience. Losing one must never undo or fail the intake itself. */
async function remember(record: IntakeRecord): Promise<string | null> {
  try {
    return await recordIntake(record);
  } catch (error) {
    console.error('[onboard-url] could not record the link:', error instanceof Error ? error.message : error);
    return null;
  }
}

/** Recent links and how each drafted camp fared. */
export async function GET() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const rows = await recentIntake(auth.access.isAdmin ? undefined : auth.access.communities);
    return NextResponse.json({ links: rows, score: scoreIntake(rows) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load recent links.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) ?? {};
  const typed: string = typeof body.url === 'string' ? body.url.trim() : '';
  const communitySlug = typeof body.communitySlug === 'string' && body.communitySlug.trim()
    ? body.communitySlug.trim()
    : 'denver';
  const auth = await requireAdminAccess({ communitySlug, allowModerator: true });
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!validSlug(communitySlug)) return NextResponse.json({ error: 'Choose a community' }, { status: 400 });
  if (!typed) return NextResponse.json({ error: 'URL required' }, { status: 400 });
  // A pasted link often arrives without https:// or with a full stop after it.
  const url = cleanLink(typed) ?? typed;
  const link = { url, area: communitySlug, actor: auth.access.email };

  const discovery = await discoverPrograms(url, communitySlug);
  if (discovery.error !== undefined) {
    // Setup problems are not about the link. Everything else is worth keeping.
    if ('needsBrowser' in discovery && discovery.needsBrowser) {
      await remember({ ...link, status: 'queued', detail: discovery.error });
      return NextResponse.json({ status: 'queued', message: QUEUED, reason: discovery.error });
    }
    if (discovery.status === 422) await remember({ ...link, status: 'failed', detail: discovery.error });
    return NextResponse.json({ error: discovery.error }, { status: discovery.status });
  }
  const { newCampIds, outcome } = discovery;
  const status = newCampIds.length ? 'added' as const : 'listed' as const;
  const record = await remember({ ...link, status, provider: outcome.providerId, outcome });
  if (!newCampIds.length) return NextResponse.json({ status, ...outcome });

  const waiting = await queueStaffCrawl({ campIds: newCampIds, actor: auth.access.email, options: record ? { intake: record } : {} });
  return NextResponse.json({ waiting, status, ...outcome }, { status: 202 });
}
