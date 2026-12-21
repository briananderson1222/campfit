import { NextResponse } from 'next/server';
import { sendReopenedAlert } from '@/lib/notifications/session-reopened';
import { availabilitySwitches } from '@/lib/session-availability';
import { fetchDueFeeds, processAlerts } from '@/lib/session-availability-repository';

/**
 * Authorized feed checks and reopened-session alerts. Separate from the
 * daily notify job and its secret, and not scheduled in vercel.json: add a
 * schedule only after the hosting cadence and cost are confirmed
 * (docs/session-availability.md). 404 while ingestion and alerts are off.
 */
export async function GET(request: Request) {
  const switches = availabilitySwitches();
  if (switches.ingest.mode !== 'on' && switches.alerts.mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const secret = process.env.CAMPFIT_AVAILABILITY_CRON_SECRET;
  if (!secret || secret.length < 24 || request.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const feeds = await fetchDueFeeds({ switches });
  const alerts = await processAlerts({ switches, mailer: sendReopenedAlert, origin: process.env.NEXT_PUBLIC_APP_URL || 'https://camp.fit' });
  return NextResponse.json({ feeds, alerts, live: switches.live }, { status: feeds.failed || alerts.failed ? 502 : 200 });
}
