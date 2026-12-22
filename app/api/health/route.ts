import { databaseAnswers } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** For uptime checks: the server answers and its database does too. Says nothing else. */
export async function GET() {
  const ok = await databaseAnswers();
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
