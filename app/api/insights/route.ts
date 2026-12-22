import { visitorAddress } from '@/lib/host';
import { createHash } from 'node:crypto';
import { isParentRequest } from '@/lib/parent-request';
import { createLimiter, readSignal } from '@/lib/insight-signals';
import { collectRollout, recordSignal, signalAllowlist } from '@/lib/insight-store';

// Provider insight counts (lib/insight-signals.ts). Separate from /api/activity,
// which is unchanged. Every accepted or ignored signal gets the same empty 204,
// so a response reveals nothing about switches, limits or opt-outs.
const admit = createLimiter();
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
  if (await hasPayload(request)) return new Response(null, { status: 400 });
  const signal = readSignal(request.headers, signalAllowlist());
  if (!signal) return new Response(null, { status: 400 });
  const done = new Response(null, { status: 204 });
  if (request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1') return done;
  const rollout = collectRollout();
  if (rollout.mode !== 'on') return done;
  // A one-way, per-instance, per-day key. Never stored or logged.
  const day = new Date().toISOString().slice(0, 10);
  const client = visitorAddress(request.headers) + '|' + (request.headers.get('user-agent') ?? '');
  const key = createHash('sha256').update(salt + day + client).digest('base64url').slice(0, 22);
  const item = signal.kind === 'referral' ? signal.listing + '/' + signal.session : [signal.area, signal.week, signal.activity].join('/');
  if (!admit(key, signal.kind + ':' + item)) return done;
  await recordSignal(signal, rollout).catch(() => false);
  return done;
}
