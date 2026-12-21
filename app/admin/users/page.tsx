import { AdminHeading } from '@/components/admin/workspace';
import { staffAreas } from '@/lib/communities';
import { redirect } from 'next/navigation';
import { UsersTable } from "./users-table";
import { requireAdminAccess } from '@/lib/admin/access';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { getUsers } from '@/lib/admin/user-directory';

import { matchesSignup } from '@/lib/registration-campaign';

export const dynamic = "force-dynamic";

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ joined?: string }> }) {
  const auth = await requireAdminAccess();
  if ('error' in auth) redirect('/admin');
  const [users, summaries] = await Promise.all([getUsers(), getCommunitySummaries(auth.access)]);
  const { joined } = await searchParams;
  const shown = users.filter(user => matchesSignup(user, joined));
  const communities = [...new Set<string>([
    ...summaries.map(row => row.communitySlug),
    ...users.flatMap(user => user.assignments.map(a => a.communitySlug)),
  ])].sort();

  return (
    <div className="space-y-6">
      <AdminHeading title="User accounts" description={users.length + ' registered · Manage roles and community access.'} />
      <nav aria-label="Registration campaign" className="flex flex-wrap gap-2 text-sm">
        {Object.entries({ all: 'All accounts', prelaunch: 'Dec 20–31', preview: 'Jan 1–Feb 28', campaign: 'Campaign signups' }).map(([key,label]) =>
          <a key={key} aria-current={(joined ?? 'all') === key ? 'page' : undefined}
            className="rounded-full px-3 py-2 bg-cream-100 text-bark-700 aria-current:bg-pine-700 aria-current:text-white"
            href={key === 'all' ? '/admin/users' : '/admin/users?joined=' + key}>{label}</a>)}
      </nav>
      <UsersTable key={joined} initialUsers={shown} communities={staffAreas(communities)} />
    </div>
  );
}
