'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminAccess } from '@/lib/admin/access';
import { checkCampLinks } from '@/lib/admin/catalog-checks';
import { getCampCommunitySlug } from '@/lib/admin/community-access';
import { readCatalogPage } from '@/lib/ingestion/read-catalog-page';

// Admins, and moderators for their own communities. No model is involved.
export async function checkLinks(campId: string, selected?: string) {
  if (selected !== undefined && typeof selected !== 'string') return null;
  if (typeof campId !== 'string' || !campId) return null;
  const area = await getCampCommunitySlug(campId);
  if (!area) return null;
  const auth = await requireAdminAccess({ communitySlug: area, allowModerator: true });
  if ('error' in auth) return null;
  const states = await checkCampLinks(campId, readCatalogPage, selected, area);
  revalidatePath('/admin');
  revalidatePath('/admin/source-checks');
  return states;
}
