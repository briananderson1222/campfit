// Public catalog reads, downloaded again only when a listing changes. The
// Denver directory is most of a megabyte, and every view used to fetch it.
//
// Each read first asks the database for a fingerprint of every row the catalog
// is built from. That stays inside the database apart from a few bytes, and it
// changes with any committed write by anyone, so staff see their edits at once.
import { getPool } from './db';

const TABLES = ['Camp', 'CampAgeGroup', 'CampSchedule', 'CampPricing', 'SessionHours', 'SessionBooking', 'Provider', 'ProviderIcon'];
// xmin and ctid name one stored version of one row.
const FINGERPRINT_SQL = 'SELECT concat_ws(\':\', ' + TABLES.map((table) =>
  `(SELECT md5(COALESCE(string_agg(t.xmin::text || t.ctid::text, ',' ORDER BY t.ctid), '')) FROM "${table}" t)`).join(', ') + ') AS version';

// Some columns also depend on the clock (a booking check lasts three days).
const MAX_AGE_MS = 10 * 60_000;
const MAX_ENTRIES = 40;

type Entry = { version: string; at: number; rows: Promise<unknown[]> };
const entries = new Map<string, Entry>();

/** Rows for a query that reads only the tables above. The caller owns the copy it gets. */
export async function catalogRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const pool = getPool();
  // Read the fingerprint first. A write between the two reads then leaves newer
  // rows under an older fingerprint, which the next view replaces.
  const version = (await pool.query<{ version: string }>(FINGERPRINT_SQL)).rows[0].version;
  const key = JSON.stringify([text, values]);
  let entry = entries.get(key);
  if (!entry || entry.version !== version || Date.now() - entry.at > MAX_AGE_MS) {
    const fresh: Entry = { version, at: Date.now(), rows: pool.query(text, values).then((result) => result.rows) };
    // Never keep a failure.
    fresh.rows.catch(() => { if (entries.get(key) === fresh) entries.delete(key); });
    entry = fresh;
  }
  entries.delete(key);
  entries.set(key, entry);
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  return structuredClone(await entry.rows) as T[];
}
