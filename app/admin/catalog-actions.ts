'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminAccess } from '@/lib/admin/access';
import { applyCatalogFix, type FixResult } from '@/lib/admin/catalog-fixes';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { withholdVenue } from '@/lib/admin/withhold-venue';

function refresh(campId: string) {
  for (const path of ['/admin', '/admin/source-checks', '/admin/camps/' + campId]) revalidatePath(path);
}

// One approved catalog fix. The client sends what it showed; the server
// recomputes the fix on the locked record and refuses anything else.
export async function applyFix(campId: unknown, action: unknown, version: unknown): Promise<FixResult> {
  if (typeof campId !== 'string' || !campId) return { status: 'invalid' };
  const area = await getCampCommunitySlug(campId);
  if (!area) return { status: 'missing' };
  const auth = await requireAdminAccess({ communitySlug: area, allowModerator: true });
  if ('error' in auth) return { status: 'forbidden' };
  const result = await applyCatalogFix(auth.access, { campId, action, version });
  if (result.status === 'applied') refresh(campId);
  return result;
}

/** Staff confirmed that the provider shares this location only after enrollment. */
export async function markWithheld(campId: unknown, shown: unknown): Promise<FixResult> {
  if (typeof campId !== 'string' || !campId || typeof shown !== 'string') return { status: 'invalid' };
  const area = await getCampCommunitySlug(campId);
  if (!area) return { status: 'missing' };
  const auth = await requireAdminAccess({ communitySlug: area, allowModerator: true });
  if ('error' in auth) return { status: 'forbidden' };
  const result = await withholdVenue(auth.access, campId, shown);
  if (result.status === 'applied') refresh(campId);
  return result;
}
