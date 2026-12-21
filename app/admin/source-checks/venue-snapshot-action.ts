'use server';

import { requireAdminAccess } from '@/lib/admin/access';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { loadVenueSnapshot, type VenueSnapshotResult } from '@/lib/admin/venue-snapshot';

// Admins, and moderators for their own communities, on an explicit click.
// Reads one saved page; no crawl, model or write.
export async function checkVenueSnapshot(campId: string): Promise<VenueSnapshotResult> {
  if (typeof campId !== 'string' || !campId || campId.length > 200) return { status: 'unavailable' };
  const area = await getCampCommunitySlug(campId);
  if (!area) return { status: 'unavailable' };
  const auth = await requireAdminAccess({ communitySlug: area, allowModerator: true });
  if ('error' in auth) return { status: 'unavailable' };
  return loadVenueSnapshot(campId, area);
}
