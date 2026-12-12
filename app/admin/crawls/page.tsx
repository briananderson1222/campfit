import { requireAdminAccess } from '@/lib/admin/access';
import { CrawlMonitor } from './crawl-monitor';

export default async function AdminCrawlsPage() {
  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return null;
  return <CrawlMonitor communities={auth.access.isAdmin ? undefined : auth.access.communities} />;
}
