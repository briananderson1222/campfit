import { createClient as createAdminClient, type User } from '@supabase/supabase-js';
import { isConfiguredAdmin } from './access';
import { getAdminUserProfiles } from './user-repository';
import { getPool } from '../db';
import { signupTotals, type Source } from '../registration-campaign';

async function directory() {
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

  const { rows } = await getPool().query<{ userId: string; source: Source; area: string | null }>(
    `SELECT "userId",source,area FROM "RegistrationSignup" WHERE "createdAt" > now() - interval '90 days'`);
  const sources = new Map(rows.map(row => [row.userId, row]));
  return authUsers.map(u => ({
    id: u.id, email: u.email ?? '', createdAt: u.created_at, lastSignInAt: u.last_sign_in_at ?? null,
    confirmed: !!u.email_confirmed_at, campaign: sources.get(u.id)?.source ?? null, campaignArea: sources.get(u.id)?.area ?? null,
  }));
}

export async function campaignSignups() {
  return signupTotals(await directory());
}

export async function getUsers() {
  const [users, profiles] = await Promise.all([directory(), getAdminUserProfiles()]);
  const profileMap = Object.fromEntries(profiles.map(p => [p.id, p]));

  return users.map(u => ({
    ...u,
    name: profileMap[u.id]?.name ?? null,
    tier: profileMap[u.id]?.tier ?? 'FREE',
    premium: profileMap[u.id]?.premium ?? { subscription: false, season: false, complimentary: false },
    isAdmin: isConfiguredAdmin(u.email ?? '') || !!profileMap[u.id]?.isAdmin,
    configuredAdmin: isConfiguredAdmin(u.email ?? ''),
    assignments: profileMap[u.id]?.assignments ?? [],
    savedCount: profileMap[u.id]?.savedCount ?? 0,
  }));
}
