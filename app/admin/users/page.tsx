import { staffAreas } from '@/lib/communities';
import { redirect } from 'next/navigation';
import { Users } from "lucide-react";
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display font-bold text-2xl text-bark-700 flex items-center gap-2">
            <Users className="w-6 h-6 text-pine-500" />
            Users
          </h1>
          <p className="text-sm text-bark-400 mt-0.5">{users.length} registered accounts</p>
        </div>
      </div>

      <UsersTable initialUsers={users} communities={staffAreas(communities)} />
    </div>
  );
}
