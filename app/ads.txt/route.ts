import { AD_CLIENT } from '@/lib/ads';

export const dynamic = 'force-static';

/** Lets AdSense verify the site and its seller without loading the ad script. */
export function GET() {
  return new Response(`google.com, ${AD_CLIENT.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
