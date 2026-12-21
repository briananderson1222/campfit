'use server';

import { requireAdminAccess } from '@/lib/admin/access';
import { checkCampLinks } from '@/lib/admin/catalog-checks';
import { readCatalogPage } from '@/lib/ingestion/read-catalog-page';

export async function checkLinks(campId: string) {
  const auth = await requireAdminAccess();
  if ('error' in auth || !auth.access.isAdmin || typeof campId !== 'string') return null;
  return checkCampLinks(campId, readCatalogPage);
}
