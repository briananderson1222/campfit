import { listAccounts } from '../auth/directory';
import { isConfiguredAdmin } from './access';
import { getAdminUserProfiles } from './user-repository';
import { getPool } from '../db';
import { signupTotals, type Source } from '../registration-campaign';

async function directory() {
  const accounts = await listAccounts();
  const { rows } = await getPool().query<{ userId: string; source: Source; area: string | null }>(
    `SELECT "userId",source,area FROM "RegistrationSignup" WHERE "createdAt" > now() - interval '90 days'`);
  const sources = new Map(rows.map(row => [row.userId, row]));
  return accounts.map(u => ({
    id: u.id, email: u.email ?? '', createdAt: u.createdAt, lastSignInAt: u.lastSignInAt,
    confirmed: u.emailConfirmed, campaign: sources.get(u.id)?.source ?? null, campaignArea: sources.get(u.id)?.area ?? null,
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
