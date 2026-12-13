import { activityLabels } from '@/lib/public-metrics';
import { isParentRequest } from '@/lib/parent-request';
import { recordActivity } from '@/lib/activity-repository';

// Next.js can expose an empty stream for a POST sent without a body.
// Reject actual payloads as soon as any bytes arrive, without buffering them.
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
  if (!isParentRequest(request)) return new Response(null,{status:403});
  const event = request.headers.get('x-campfit-action');
  if (!event || !Object.hasOwn(activityLabels,event) || await hasPayload(request)) return new Response(null,{status:400});
  if (request.headers.get('sec-gpc') !== '1' && request.headers.get('dnt') !== '1') {
    await recordActivity(event);
  }
  return new Response(null,{status:204});
}
