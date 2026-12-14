import { matchChanges } from '@kontourai/directory';
import type { User } from '@supabase/supabase-js';
import { getPool } from './db';
import { upsertSaveUser } from './save-repository';
import { getDirectoryCamps } from './camp-repository';
import { browseOptions, searchCamps } from './camp-search';
import { AGE_RANGES, SUMMER_YEAR, type Camp } from './types';
import { areaName, statewide } from './communities';
import { describePreferences, parsePreferences, type Preferences } from './follow-filters';

type Follow = { id: string; communitySlug: string; filters: Preferences; seen: string[] };

function matches(camps: Camp[], { grade, campId, ...filters }: Preferences, seen: string[], bySession:boolean) {
  const ageGroup = AGE_RANGES.find(a => a.minGrade === grade);
  const rows = searchCamps(campId ? camps.filter(c => c.id === campId) : camps, { ...filters, ageGroup });
  // Area follows predate session tracking and their baseline contains camp IDs.
  // New statewide follows can surface new sessions at a previously seen camp.
  const events = rows.map(({camp,dates}) => ({
    camp, ids:bySession ? [camp.id,...dates.map(s=>'session:'+s.id)] : [camp.id],
  }));
  const baseline = matchChanges(events.flatMap(row=>row.ids), id=>id, seen);
  const fresh = new Set(baseline.added);
  const changes = events.map(({camp,ids})=>({camp,fresh:ids.filter(id=>fresh.has(id))}));
  return {
    ids:baseline.ids,
    added:changes.filter(row=>row.fresh.length),
    familiar:changes.filter(row=>!row.fresh.length),
  };
}

export async function follow(user: User, area: string, input: unknown) {
  const camps = await getDirectoryCamps(area);
  // A date watch must always refer to a public camp in this area. Never
  // silently broaden a missing or malformed id to the whole community.
  let filters: Preferences | null;
  if (input && typeof input === 'object' && 'campId' in input) {
    if (area === statewide || Object.keys(input).length !== 2 || !('sessionYear' in input) || input.sessionYear !== SUMMER_YEAR ||
        typeof input.campId !== 'string' || !input.campId || !camps.some(c => c.id === input.campId)) return false;
    filters = { campId: input.campId, sessionYear: SUMMER_YEAR };
  } else {
    filters = parsePreferences(input, browseOptions(camps));
    if (area !== statewide && (filters?.cities || filters?.areas)) return false;
    if (filters?.dateView === 'summer' && !filters.sessionYear) return false;
  }
  if (!camps.length || !filters) return false;
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    // Lock the parent row before checking the number of distinct searches.
    await upsertSaveUser({ id: user.id, email: user.email ?? '', name: user.user_metadata?.name ?? '' }, db);
    const { rows } = await db.query(`INSERT INTO "DirectoryFollow" ("userId","communitySlug",filters,seen)
      SELECT $1,$2,$3::jsonb,$4::text[] WHERE (SELECT count(*) FROM "DirectoryFollow" WHERE "userId"=$1) < 20
      ON CONFLICT DO NOTHING RETURNING id`, [user.id, area, filters, filters.campId ? [] : matches(camps, filters, [], area === statewide).ids]);
    // Repeated clicks must not reset the baseline, even at the limit.
    const exists = rows.length || (await db.query(`SELECT id FROM "DirectoryFollow"
      WHERE "userId"=$1 AND "communitySlug"=$2 AND filters=$3`, [user.id, area, filters])).rowCount;
    await db.query('COMMIT');
    return exists ? true : 'limit';
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally { db.release(); }
}

// Use the same public projection for initial page loads and acknowledgements.
// The owner can reopen a statewide search. Keep historical IDs on the server.
function followSummary(row: Follow, camps: Camp[]) {
  const regional = row.communitySlug === statewide;
  const { familiar, added } = matches(camps, row.filters, row.seen, regional);
  return {
    id: row.id, area: row.communitySlug, name: row.communitySlug === statewide ? 'Colorado' : camps[0]?.displayName || areaName(row.communitySlug),
    ...(regional ? { search:row.filters } : {}),
    label: row.filters.campId
      ? (camps.find(c => c.id === row.filters.campId)?.name ?? 'Listing unavailable') + ' · ' + row.filters.sessionYear + ' dates'
      : describePreferences(row.filters),
    count: added.length,
    items: [...added, ...familiar].map(({camp:{id,name,slug,communitySlug},fresh}) => ({
      id,name,slug,...(regional ? {communitySlug,newIds:fresh} : {}),
    })),
  };
}

export async function getFollows(userId: string, areas = new Map<string, Promise<Camp[]>>()) {
  const { rows } = await getPool().query<Follow>(`SELECT id, "communitySlug", filters, seen FROM "DirectoryFollow"
    WHERE "userId"=$1 ORDER BY "createdAt" DESC`, [userId]);
  return Promise.all(rows.map(async row => {
    const area = row.communitySlug;
    if (!areas.has(area)) areas.set(area, getDirectoryCamps(area));
    return followSummary(row, await areas.get(area)!);
  }));
}

export async function unfollow(userId: string, id: string) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    // Serialize with other follow changes. Following again starts without email.
    await db.query('SELECT id FROM "User" WHERE id=$1 FOR UPDATE', [userId]);
    const removed = await db.query('DELETE FROM "DirectoryFollow" WHERE "userId"=$1 AND id=$2', [userId,id]);
    if (removed.rowCount) await db.query(`DELETE FROM "WeeklyDigest" WHERE member=$1
      AND NOT EXISTS (SELECT FROM "DirectoryFollow" WHERE "userId"=$1)`, [userId]);
    await db.query('COMMIT');
    return removed.rowCount;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

export async function acknowledge(userId: string, id: string, ids: string[]) {
  const { rows: [row] } = await getPool().query<Follow>(
    'SELECT * FROM "DirectoryFollow" WHERE "userId"=$1 AND id=$2', [userId, id]);
  if (!row) return null;
  const displayed = new Set(ids);
  const camps = await getDirectoryCamps(row.communitySlug);
  const { added } = matches(camps, row.filters, row.seen, row.communitySlug === statewide);
  // Merge with concurrent acknowledgements, leaving unseen arrivals unread.
  const { rows: [updated] } = await getPool().query<{ seen: string[] }>(`
    UPDATE "DirectoryFollow" SET seen=ARRAY(SELECT DISTINCT unnest(seen || $3::text[]))
    WHERE "userId"=$1 AND id=$2 RETURNING seen`,
    [userId, id, added.flatMap(c => c.fresh).filter(id=>displayed.has(id))]);
  return updated ? followSummary({ ...row, seen: updated.seen }, camps) : null;
}
