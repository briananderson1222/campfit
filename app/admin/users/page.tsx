import { AdminHeading } from '@/components/admin/workspace';
import { staffAreas } from '@/lib/communities';
import { redirect } from 'next/navigation';
import { UsersTable } from "./users-table";
import { requireAdminAccess } from '@/lib/admin/access';
import { getCommunitySummaries } from '@/lib/admin/community-repository';
import { getUsers } from '@/lib/admin/user-directory';

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const auth = await requireAdminAccess();
  if ('error' in auth) redirect('/admin');
  const [users, summaries] = await Promise.all([getUsers(), getCommunitySummaries(auth.access)]);
  const communities = [...new Set<string>([
    ...summaries.map(row => row.communitySlug),
    ...users.flatMap(user => user.assignments.map(a => a.communitySlug)),
  ])].sort();

  return (
    <div className="space-y-6">
      <AdminHeading title="User accounts" description={users.length + ' registered · Manage roles and community access.'} />
      <UsersTable initialUsers={users} communities={staffAreas(communities)} />
    </div>
  );
}
