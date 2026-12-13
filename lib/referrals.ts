import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { User } from '@supabase/supabase-js';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

type Account = Pick<User, 'id' | 'email' | 'created_at' | 'email_confirmed_at' | 'user_metadata'>;

export async function getInviteCode(userId: string): Promise<string> {
  const { rows } = await getPool().query(
    `INSERT INTO "ParentInvite" ("userId") VALUES ($1)
     ON CONFLICT ("userId") DO UPDATE SET "userId" = EXCLUDED."userId" RETURNING code`, [userId]);
  return rows[0].code;
}

async function signingKey(code: string, db: PoolClient | ReturnType<typeof getPool>) {
  if (!UUID.test(code)) return null;
  const result = await db.query('SELECT "signingKey" FROM "ParentInvite" WHERE code = $1', [code]);
  return result.rows[0]?.signingKey as string | undefined;
}

function sign(key: string, code: string, time: string, nonce: string) {
  return createHmac('sha256', key).update([code, time, nonce].join('.')).digest('hex');
}

// The reusable public link can predate an existing account. Only a visit
// before account creation counts. Neither client clocks nor editable auth
// metadata alone establish that order.
export async function signupProof(code: string) {
  const key = await signingKey(code, getPool());
  if (!key) return null;
  const time = String(Date.now());
  const nonce = randomUUID();
  return [code, time, nonce, sign(key, code, time, nonce)].join('.');
}

export async function recordReferral(user: Account, proof: unknown, db: PoolClient) {
  if (!user.email || typeof proof !== 'string' || proof.length > 160) return;
  const [code, time, nonce, signature, extra] = proof.split('.');
  if (extra !== undefined || !UUID.test(nonce)) return;
  if (!/^\d{13}$/.test(time) || !/^[a-f0-9]{64}$/.test(signature)) return;
  const elapsed = Date.parse(user.created_at) - Number(time);
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > 24 * 60 * 60 * 1000) return;
  const key = await signingKey(code, db);
  if (!key || !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(key, code, time, nonce)))) return;
  await db.query(
    `INSERT INTO "ParentReferral" ("recipientId", "inviterId", "signupNonce")
     SELECT $1, i."userId", $4 FROM "ParentInvite" i JOIN "User" u ON u.id = i."userId"
     WHERE i.code = $2 AND i."userId" <> $1 AND lower(u.email) <> lower($3)
     ON CONFLICT DO NOTHING`, [user.id, code, user.email, nonce]);
}

export async function qualifyReferral(user: Account, db: PoolClient) {
  if (!user.email_confirmed_at || !user.email) return false;
  const result = await db.query(
    `UPDATE "ParentReferral" r SET "qualifiedAt" = now()
     WHERE "recipientId" = $1 AND "qualifiedAt" IS NULL
       AND EXISTS (SELECT 1 FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId"
         WHERE sc."userId" = $1 AND ${PUBLIC_CAMP_SQL})`, [user.id]);
  return result.rowCount === 1;
}
