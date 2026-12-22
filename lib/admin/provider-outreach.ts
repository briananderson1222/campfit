import type { Pool, PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { contactSignals } from '@/lib/ingestion/contact-signals';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { updateLockedCampFields } from './camp-repository';
import type { PageObservation } from './catalog-checks';
import { writeProviderChangeLogs } from './changelog-repository';
import { isProviderDomain, parseDomain } from './onboarding-validation';
import { targetKey, type AskTarget, type Outreach } from './provider-questions';
import { lockCampForClaimWrites } from './unreviewed-change';

type Queryable = Pick<Pool | PoolClient, 'query'>;
type Read = (url: string) => Promise<PageObservation>;

const COLUMN = { provider: '"providerId"', camp: '"campId"' } as const;

/** Target text from a client, or null. Every caller then checks the community. */
export function askTarget(value: unknown): AskTarget | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, id } = value as Record<string, unknown>;
  return (kind === 'provider' || kind === 'camp') && typeof id === 'string' && !!id && id.length <= 200 ? { kind, id } : null;
}

/** The last contact look and open ask for each target, keyed like `targetKey`. */
export async function loadOutreach(targets: AskTarget[], db: Queryable = getPool()): Promise<Record<string, Outreach>> {
  const out: Record<string, Outreach> = {};
  if (!targets.length) return out;
  const ids = (kind: AskTarget['kind']) => targets.filter((t) => t.kind === kind).map((t) => t.id);
  const args = [ids('provider'), ids('camp')];
  const at = (row: { providerId: string | null; campId: string | null }) =>
    (out[targetKey(row.providerId ? { kind: 'provider', id: row.providerId } : { kind: 'camp', id: row.campId! })] ??= {});
  const day = (column: string) => `to_char(${column} AT TIME ZONE 'America/Denver','YYYY-MM-DD')`;
  const [checks, asks] = await Promise.all([
    db.query(`SELECT "providerId","campId",${day('checked')} checked,status,email,source,"contactPage",decision
      FROM "ProviderContactCheck" WHERE "providerId"=ANY($1) OR "campId"=ANY($2)`, args),
    db.query(`SELECT "providerId","campId",${day('asked')} asked,"askedBy",asked < now() - interval '14 days' overdue
      FROM "ProviderAsk" WHERE closed IS NULL AND ("providerId"=ANY($1) OR "campId"=ANY($2))`, args),
  ]);
  for (const { providerId, campId, ...contact } of checks.rows) at({ providerId, campId }).contact = contact;
  for (const { asked, askedBy, overdue, ...ids } of asks.rows)
    at(ids).ask = { asked, by: String(askedBy).split('@')[0], overdue };
  return out;
}

const siteOf = (url: string | null | undefined) =>
  url && /^https:\/\//i.test(url) && isProviderDomain(parseDomain(url)) ? url : undefined;

/**
 * Look for a published contact on the target's own site: its page, one
 * contact page and, for a provider, one listing page. Three plain reads at
 * most, through the guarded reader, which honors robots rules. A booking
 * platform or social profile belongs to someone else, so it is never read.
 */
export async function findContact(target: AskTarget, actor: string, read: Read, db: Queryable = getPool()): Promise<void> {
  const { rows } = await db.query<{ url: string | null }>(
    target.kind === 'provider'
      ? `SELECT "websiteUrl" url FROM "Provider" WHERE id=$1 UNION ALL
         (SELECT c."websiteUrl" FROM "Camp" c WHERE c."providerId"=$1 AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL} ORDER BY c.name, c.id LIMIT 1)`
      : `SELECT "websiteUrl" url FROM "Camp" WHERE id=$1`,
    [target.id],
  );
  const queue = [...new Set(rows.map((r) => siteOf(r.url)).filter((u): u is string => !!u))];
  const own = queue.length ? parseDomain(queue[0]) : null;
  const seen = new Set<string>();
  let email: string | undefined, source: string | undefined, contactPage: string | undefined, reached = false;
  while (queue.length && seen.size < 3) {
    const url = queue.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    const page = await read(url).catch((): PageObservation => ({ status: 'unknown' }));
    if (page.status !== 'read' || !page.html) continue;
    reached = true;
    const signals = contactSignals(page.html, url);
    contactPage ??= signals.contactPages[0];
    // Read the contact page next. It names the right inbox more often than a listing does.
    if (signals.contactPages[0] && !seen.has(signals.contactPages[0])) queue.unshift(signals.contactPages[0]);
    const best = signals.emails[0];
    const onSite = (e: string) => { const d = e.split('@')[1]; return !!own && (d === own || own.endsWith('.' + d) || d.endsWith('.' + own)); };
    if (best && (!email || (onSite(best) && !onSite(email)))) { email = best; source = url; }
    if (email && onSite(email)) break;
  }
  const status = email ? 'email' : contactPage ? 'page' : reached ? 'none' : 'unreachable';
  await db.query(
    `INSERT INTO "ProviderContactCheck" AS k (${COLUMN[target.kind]},"checkedBy",status,email,source,"contactPage")
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (${COLUMN[target.kind]}) DO UPDATE SET checked=now(),"checkedBy"=excluded."checkedBy",
       status=excluded.status,email=excluded.email,source=excluded.source,"contactPage"=excluded."contactPage",
       decision=CASE WHEN k.email IS NOT DISTINCT FROM excluded.email THEN k.decision ELSE 'pending' END`,
    [target.id, actor, status, email ?? null, email ? source : null, contactPage ?? null],
  );
}

export type OutreachResult = 'saved' | 'stale';

async function inTransaction(db: Pick<Pool, 'connect'>, work: (client: PoolClient) => Promise<OutreachResult>) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query(result === 'saved' ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Use or dismiss the suggested email the reviewer saw. Using it fills a blank contact and never replaces one. */
export async function decideContact(target: AskTarget, email: string, use: boolean, actor: string, db: Pick<Pool, 'connect'> = getPool()) {
  return inTransaction(db, async (client) => {
    if (use && target.kind === 'camp') await lockCampForClaimWrites(client, target.id);
    const { rowCount } = await client.query(
      `UPDATE "ProviderContactCheck" SET decision=$3,"decidedBy"=$4,"decidedAt"=now()
       WHERE ${COLUMN[target.kind]}=$1 AND email=$2 AND decision='pending'`,
      [target.id, email, use ? 'used' : 'dismissed', actor],
    );
    if (!rowCount) return 'stale';
    if (!use) return 'saved';
    const table = target.kind === 'provider' ? '"Provider"' : '"Camp"';
    const { rows: [row] } = await client.query(`SELECT "contactEmail" email FROM ${table} WHERE id=$1 FOR UPDATE`, [target.id]);
    if (!row || row.email?.trim()) return 'stale';
    if (target.kind === 'camp') {
      await updateLockedCampFields(client, target.id, [['contactEmail', email]], actor);
      return 'saved';
    }
    await client.query(`UPDATE "Provider" SET "contactEmail"=$2,"updatedAt"=now() WHERE id=$1`, [target.id, email]);
    await writeProviderChangeLogs([{
      providerId: target.id, changedBy: actor, fieldName: 'contactEmail', oldValue: row.email, newValue: email, changeType: 'FIELD_POPULATED',
    }], client);
    return 'saved';
  });
}

/** Record that staff asked. A second person pressing at the same time finds the first record and gets 'stale'. */
export async function recordAsk(target: AskTarget, actor: string, db: Queryable = getPool()): Promise<OutreachResult> {
  const { rowCount } = await db.query(
    `INSERT INTO "ProviderAsk" (${COLUMN[target.kind]},"askedBy") VALUES ($1,$2)
     ON CONFLICT (${COLUMN[target.kind]}) WHERE closed IS NULL DO NOTHING`,
    [target.id, actor],
  );
  return rowCount ? 'saved' : 'stale';
}

/** Asked a second time: close the first record and start the wait over. */
export async function askAgain(target: AskTarget, actor: string, db: Pick<Pool, 'connect'> = getPool()) {
  return inTransaction(db, async (client) =>
    (await closeAsk(target, actor, client)) === 'saved' ? recordAsk(target, actor, client) : 'stale');
}

/** Asks with no recorded answer after 14 days, for the reminder on Work. */
export async function followUpsDue(scope?: string[], db: Queryable = getPool()): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int n FROM "ProviderAsk" a LEFT JOIN "Provider" p ON p.id=a."providerId" LEFT JOIN "Camp" c ON c.id=a."campId"
     WHERE a.closed IS NULL AND a.asked < now() - interval '14 days'
       AND ($1::text[] IS NULL OR coalesce(p."communitySlug",c."communitySlug")=ANY($1))`, [scope ?? null]);
  return rows[0].n;
}

/** Close the open ask: answered, or recorded by mistake. */
export async function closeAsk(target: AskTarget, actor: string, db: Queryable = getPool()): Promise<OutreachResult> {
  const { rowCount } = await db.query(
    `UPDATE "ProviderAsk" SET closed=now(),"closedBy"=$2 WHERE ${COLUMN[target.kind]}=$1 AND closed IS NULL`, [target.id, actor]);
  return rowCount ? 'saved' : 'stale';
}
