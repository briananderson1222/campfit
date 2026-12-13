import { activityLabels } from '@/lib/public-metrics';
import { isParentRequest } from '@/lib/parent-request';
import { recordActivity } from '@/lib/activity-repository';

export async function POST(request: Request) {
  if (!isParentRequest(request)) return new Response(null,{status:403});
  const event = request.headers.get('x-campfit-action');
  if (!event || !Object.hasOwn(activityLabels,event) || request.body) return new Response(null,{status:400});
  if (request.headers.get('sec-gpc') !== '1' && request.headers.get('dnt') !== '1') {
    await recordActivity(event);
  }
  return new Response(null,{status:204});
}
