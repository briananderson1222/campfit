'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminAccess } from '@/lib/admin/access';
import { applyCatalogFix, type FixResult } from '@/lib/admin/catalog-fixes';
import { getCampCommunitySlug } from '@/lib/admin/community-access';

// One approved catalog fix. The client sends what it showed; the server
// recomputes the fix on the locked record and refuses anything else.
export async function applyFix(campId: unknown, action: unknown, version: unknown): Promise<FixResult> {
  if (typeof campId !== 'string' || !campId) return { status: 'invalid' };
  const area = await getCampCommunitySlug(campId);
  if (!area) return { status: 'missing' };
  const auth = await requireAdminAccess({ communitySlug: area, allowModerator: true });
  if ('error' in auth) return { status: 'forbidden' };
  const result = await applyCatalogFix(auth.access, { campId, action, version });
  if (result.status === 'applied') {
    for (const path of ['/admin', '/admin/source-checks', '/admin/camps/' + campId]) revalidatePath(path);
  }
  return result;
}
