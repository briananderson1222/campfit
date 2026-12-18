import { NextResponse } from 'next/server';
import { requireAdminAccess } from '@/lib/admin/access';
import { listingPictures } from '@/lib/listing-images';
import { listingPicturesForEveryone } from '@/lib/listing-pictures-audience';

export const dynamic = 'force-dynamic';

// Provider pictures for camp pages and Explore. Admins only until
// NEXT_PUBLIC_LISTING_PICTURES=everyone (listing-pictures-audience.ts).
export async function GET() {
  const everyone = listingPicturesForEveryone();
  if (!everyone) {
    const auth = await requireAdminAccess();
    if ('error' in auth) return NextResponse.json({ pictures: {} }, { status: auth.status, headers: { 'Cache-Control': 'private, no-store' } });
  }
  return NextResponse.json(
    { pictures: await listingPictures(), everyone },
    { headers: { 'Cache-Control': everyone ? 'public, max-age=300' : 'private, no-store' } },
  );
}
