import { agentKeys as sharedKeys } from '@kontourai/directory';
import { getPool } from '@/lib/db';
import { accessOf, type AdminAccess } from './access';

/**
 * Keys staff give their own assistants, such as Claude. @kontourai/directory
 * makes them and hands this only a hash. A key never holds permissions: each
 * use works them out from what its person may do at that moment.
 */
export type AgentKey = { id: string; name: string; createdAt: Date; lastUsedAt: Date | null };
export type KeyHolder = { id: string; access: AdminAccess };

const keys = (email = '') => sharedKeys<KeyHolder>({
  prefix: 'cf_',
  async inUse(userId) {
    const { rows } = await getPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM "AgentKey" WHERE "userId"=$1 AND "endedAt" IS NULL', [userId]);
    return rows[0]?.n ?? 0;
  },
  save: ({ hash, name, owner }) => getPool().query(
    'INSERT INTO "AgentKey" (hash,name,"userId",email) VALUES ($1,$2,$3,$4)', [hash, name, owner, email]),
  async find(hash) {
    const { rows } = await getPool().query<{ id: string; userId: string; email: string }>(
      'UPDATE "AgentKey" SET "lastUsedAt"=now() WHERE hash=$1 AND "endedAt" IS NULL RETURNING id,"userId",email', [hash]);
    const row = rows[0];
    if (!row) return null;
    const now = await accessOf({ id: row.userId, email: row.email }, { allowModerator: true });
    return 'error' in now ? null : { id: row.id, access: now.access };
  },
});

export const makeAgentKey = (admin: AdminAccess, name: unknown) => keys(admin.email).make(admin.userId, name);
export const openAgentKey = (key: string) => keys().open(key);

export async function listAgentKeys(userId: string): Promise<AgentKey[]> {
  const { rows } = await getPool().query<AgentKey>(
    'SELECT id,name,"createdAt","lastUsedAt" FROM "AgentKey" WHERE "userId"=$1 AND "endedAt" IS NULL ORDER BY "createdAt"', [userId]);
  return rows;
}

/** People end only their own keys. */
export async function endAgentKey(userId: string, id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !id || id.length > 100) return false;
  const { rowCount } = await getPool().query(
    'UPDATE "AgentKey" SET "endedAt"=now() WHERE id=$1 AND "userId"=$2 AND "endedAt" IS NULL', [id, userId]);
  return rowCount === 1;
}
