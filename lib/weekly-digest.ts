import { createHash } from 'node:crypto';
import { getPool } from './db';
import { getFollows } from './follow-repository';
import { sendNewCampDigest } from './notifications/email';
import { mailSetup } from './contact';

export function digestReady() {
  return mailSetup().sending && process.env.CAMPFIT_DIGEST_SENDER_VERIFIED === 'true';
}

export async function digestEnabled(member: string) {
  return !!(await getPool().query('SELECT 1 FROM "WeeklyDigest" WHERE member=$1', [member])).rowCount;
}

export async function setDigest(user: { id: string; email?: string; email_confirmed_at?: string }, on: boolean) {
  const db = getPool();
  if (!on) {
    await db.query('DELETE FROM "WeeklyDigest" WHERE member=$1', [user.id]);
    return true;
  }
  if (!digestReady() || !user.email || !user.email_confirmed_at) return false;
  // Bind consent to the current confirmed address and the server-side account.
  return !!(await db.query(`INSERT INTO "WeeklyDigest"(member,email)
    SELECT id,email FROM "User" WHERE id=$1 AND email=$2 AND "notifyEmail"
      AND EXISTS (SELECT FROM "DirectoryFollow" WHERE "userId"=$1)
    ON CONFLICT (member) DO UPDATE SET email=EXCLUDED.email,
      token=CASE WHEN "WeeklyDigest".email=EXCLUDED.email THEN "WeeklyDigest".token ELSE gen_random_uuid() END`,
    [user.id,user.email])).rowCount;
}

export async function unsubscribe(token: string) {
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) {
    await getPool().query('DELETE FROM "WeeklyDigest" WHERE token=$1', [token]);
  }
}

const eligible = `d.member=u.id AND u.email=d.email AND u."notifyEmail"
  AND (d.attempt IS NULL OR d.attempt <= now()-interval '7 days')
  AND EXISTS (SELECT FROM "DirectoryFollow" WHERE "userId"=u.id)`;

export async function runDigests() {
  const result = { sent:0, failed:0 };
  if (!digestReady()) return result;
  const db = getPool();
  const { rows } = await db.query<{member:string; token:string; sent:string[]}>(`
    SELECT d.member,d.token,d.sent FROM "WeeklyDigest" d, "User" u WHERE ${eligible}
    ORDER BY d.attempt NULLS FIRST, d.member`);
  const areas = new Map<string, ReturnType<typeof import('./camp-repository').getAllCamps>>();
  for (const row of rows) {
    try {
      const follows = await getFollows(row.member, areas);
      const previous = new Set(row.sent);
      const matches = follows.flatMap(f => f.items.slice(0,f.count));
      const ids = [...new Set(matches.flatMap(c => c.newIds ?? [c.id]))].filter(id => !previous.has(id));
      if (!ids.length) continue;
      const count = new Set(matches.filter(c=>(c.newIds ?? [c.id]).some(id=>!previous.has(id))).map(c=>c.id)).size;
      // Re-check consent after matching. A racing cron cannot claim the same
      // address twice. Hold the week even if the provider response is lost.
      const { rows: [claim] } = await db.query(`UPDATE "WeeklyDigest" d SET attempt=now(), accepted=NULL,
          week=(now() AT TIME ZONE 'America/Denver')::date
        FROM "User" u WHERE d.token=$1 AND ${eligible} RETURNING d.email,d.week::text`,[row.token]);
      if (!claim) continue;
      await sendNewCampDigest({
        to: claim.email, token:row.token, count,
        includesUpdates: matches.some(c=>c.updates?.length && c.newIds?.some(id=>!previous.has(id))),
        idempotencyKey: createHash('sha256').update(row.token+claim.week).digest('hex'),
      });
      await db.query(`UPDATE "WeeklyDigest" SET accepted=now(),sent=sent || $2::text[] WHERE token=$1`,[row.token,ids]);
      result.sent++;
    } catch { result.failed++; }
  }
  return result;
}
