import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createCampReport } from '@/lib/camp-report-repository';
import { isReportType, REPORT_MIN_LENGTH, REPORT_MAX_LENGTH } from '@/lib/camp-report';

export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Sign in to report an issue' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (!isReportType(body?.type)) {
    return NextResponse.json({ error: 'Choose an issue type.' }, { status: 400 });
  }
  const description = typeof body.description === 'string' ? body.description.trim() : '';

  if (description.length < REPORT_MIN_LENGTH) {
    return NextResponse.json({ error: `Please describe the issue in at least ${REPORT_MIN_LENGTH} characters.` }, { status: 400 });
  }
  if (description.length > REPORT_MAX_LENGTH) {
    return NextResponse.json({ error: `Use up to ${REPORT_MAX_LENGTH} characters.` }, { status: 400 });
  }

  // The public report button sends the camp ID in the dynamic route segment.
  const created = await createCampReport(params.slug, user.id, user.email, body.type, description);
  if (!created) return NextResponse.json({ error: 'This listing is no longer available.' }, { status: 404 });

  return NextResponse.json({ ok: true });
}
