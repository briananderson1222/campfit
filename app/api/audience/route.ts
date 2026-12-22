import { siteHost } from '@/lib/host';
import { audienceHost, destination } from '@/lib/audience-settings';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const allowed =
    audienceHost(siteHost(request.headers)) &&
    request.headers.get('dnt') !== '1' &&
    request.headers.get('sec-gpc') !== '1';
  const settings = allowed ? await destination().catch(() => null) : null;
  return Response.json(settings?.stream ? settings : null, { headers });
}
