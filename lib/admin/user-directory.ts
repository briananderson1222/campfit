import { createClient as createAdminClient, type User } from '@supabase/supabase-js';
import { isConfiguredAdmin } from './access';
import { getAdminUserProfiles } from './user-repository';

export async function getUsers() {
  // Use service role to access auth.users
  const supabaseAdmin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const authUsers: User[] = [];
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    authUsers.push(...data.users);
    if (data.users.length < perPage || !data.nextPage) break;
  }

  const profiles = await getAdminUserProfiles();
  const profileMap = Object.fromEntries(profiles.map(p => [p.id, p]));

  return authUsers.map(u => ({
    id: u.id,
    email: u.email ?? '',
    createdAt: u.created_at,
    lastSignInAt: u.last_sign_in_at ?? null,
    name: profileMap[u.id]?.name ?? null,
    tier: profileMap[u.id]?.tier ?? 'FREE',
    isAdmin: isConfiguredAdmin(u.email ?? '') || !!profileMap[u.id]?.isAdmin,
    configuredAdmin: isConfiguredAdmin(u.email ?? ''),
    assignments: profileMap[u.id]?.assignments ?? [],
    savedCount: profileMap[u.id]?.savedCount ?? 0,
  }));
}
