import { visitorAddress } from '@/lib/host';
import { createHash } from 'node:crypto';
import { isParentRequest } from '@/lib/parent-request';
import { isGrowthEvent } from '@/lib/growth-events';
import { createLimiter } from '@/lib/insight-signals';
import { recordGrowth } from '@/lib/growth-store';

// Growth counts (lib/growth-events.ts). Header-only, no body, cookies or
// referrer. Every accepted or ignored step gets the same empty 204, so a
// response reveals nothing about limits or opt-outs. A browser repeating a
// step within 30 minutes counts once, and at most 20 steps per ten minutes.
const admit = createLimiter();
const confirmedEvents = new Set<string>(['feedback_yes', 'feedback_no']);
const answered = new Map<string, number>();
const salt = createHash('sha256').update(String(Math.random()) + Date.now()).digest('hex');

async function hasPayload(request: Request) {
  if (!request.body) return false;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return false;
      if (value.byteLength) {
        await reader.cancel();
        return true;
      }
    }
  } catch {
    return true;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  if (!isParentRequest(request)) return new Response(null, { status: 403 });
  const event = request.headers.get('x-campfit-growth');
  if (!isGrowthEvent(event) || await hasPayload(request)) return new Response(null, { status: 400 });
  const done = new Response(null, { status: 204 });
  if (request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1') return done;
  // A one-way, per-instance, per-day key held in memory only. Never stored or logged.
  const day = new Date().toISOString().slice(0, 10);
  const client = visitorAddress(request.headers) + '|' + (request.headers.get('user-agent') ?? '');
  const key = createHash('sha256').update(salt + day + client).digest('base64url').slice(0, 22);
  if (!confirmedEvents.has(event)) {
    if (!admit(key, event)) return done;
    await recordGrowth(event).catch(() => false);
    return done;
  }
  // A feedback answer is confirmed to the parent, so a failed store says so
  // (503) rather than thanking them for nothing, and a retry after a failure
  // is not swallowed as a repeat: the 30-minute repeat window starts only once
  // an answer is stored. The per-browser rate limit still applies to every try.
  const repeat = key + '|' + event;
  if ((answered.get(repeat) ?? 0) > Date.now()) return done;
  if (!admit(key, event + ':' + Math.random())) return new Response(null, { status: 429 });
  if (!await recordGrowth(event).catch(() => false)) return new Response(null, { status: 503 });
  if (answered.size > 10000) answered.clear();
  answered.set(repeat, Date.now() + 1800000);
  return done;
}
