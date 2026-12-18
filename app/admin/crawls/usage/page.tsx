import { requireAdminAccess } from '@/lib/admin/access';
import { AdminHeading, BackLink } from '@/components/admin/workspace';
import { summarizeUsage, usageReads } from '@/lib/admin/model-usage';
import { UsageReport } from './usage-report';

export const dynamic = 'force-dynamic';

export default async function ModelUsagePage() {
  // Site admins only: the figures cover every community.
  const auth = await requireAdminAccess();
  if ('error' in auth) return null;
  const usage = summarizeUsage(await usageReads());
  return (
    <div className="space-y-4">
      <BackLink href="/admin/crawls">Crawl monitor</BackLink>
      <AdminHeading
        title="AI usage"
        description="What the crawler's model calls used in the last 30 days, in tokens and in dollars at list price. Date checks that read a page without the model are not counted."
      />
      <UsageReport usage={usage} />
    </div>
  );
}
