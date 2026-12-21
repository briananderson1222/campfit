import { CAMP_COLLECTIONS_SQL } from './camp-repository';
import { denverDate, SUMMER_WEEKS } from './types';
import type { User } from '@supabase/supabase-js';
import type { PoolClient } from 'pg';
import { recordReferral, qualifyReferral } from './referrals';
import { savePlan } from './tier';
import { publicAvailability } from './public-availability';
import { COMMUNITY_LABEL_SQL, PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
import { getPool } from '@/lib/db';
import type { SavedCamp } from '@/lib/types';

export async function getSavedCamps(userId: string): Promise<SavedCamp[]> {
  const { rows } = await getPool().query(
    `SELECT sc.id AS "saveId", sc."campId", sc."savedAt"::text, sc."notifyEmail", sc."notifyPush", sc."notifySms", sc.notes AS "saveNotes",
      c.*, ${PUBLIC_NAME_SQL} AS "publicName", ${COMMUNITY_LABEL_SQL} AS "communityLabel", c."registrationOpenDate"::text AS "registrationOpenDate",
      c."registrationCloseDate"::text AS "registrationCloseDate",
      ARRAY(SELECT session FROM "SavedSession" ss WHERE ss.save=sc.id) AS selected,
      ${CAMP_COLLECTIONS_SQL}
    FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId"
    WHERE sc."userId" = $1 AND ${PUBLIC_CAMP_SQL} ORDER BY sc."savedAt" DESC`,
    [userId],
  );
  return rows.map((row) => ({
    id: row.saveId, selectedSessions: row.selected, campId: row.campId, savedAt: row.savedAt,
    notifyEmail: row.notifyEmail, notifyPush: row.notifyPush, notifySms: row.notifySms, notes: row.saveNotes,
    camp: publicAvailability({
      id: row.campId, slug: row.slug, name: row.publicName, description: row.description, notes: null,
      campType: row.campType, category: row.category,
      campTypes: row.campTypes ?? (row.campType ? [row.campType] : []),
      categories: row.categories ?? (row.category ? [row.category] : []),
      state: row.state ?? null, zip: row.zip ?? null, websiteUrl: row.websiteUrl,
      interestingDetails: row.interestingDetails, paymentTerms: row.paymentTerms ?? null, city: row.city, region: row.region,
      neighborhood: row.neighborhood, address: row.address, latitude: row.latitude, longitude: row.longitude,
      lunchIncluded: row.lunchIncluded, registrationOpenDate: row.registrationOpenDate,
      registrationCloseDate: row.registrationCloseDate, registrationOpenTime: row.registrationOpenTime, registrationStatus: row.registrationStatus,
      registrationSeason: row.registrationSeason ?? null,
      communitySlug: row.communitySlug, displayName: row.communityLabel, dataConfidence: row.dataConfidence,
      lastVerifiedAt: row.lastVerifiedAt ?? null, sourceUrl: row.sourceUrl ?? null,
      ageGroups: row.ageGroups, schedules: row.schedules, pricing: row.pricing,
    }),
  }));
}

export async function getSavedCampIds(userId: string): Promise<string[]> {
  const result = await getPool().query<{ campId: string }>(
    `SELECT "campId" FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId" WHERE sc."userId" = $1 AND ${PUBLIC_CAMP_SQL}`,
    [userId]
  );
  return result.rows.map((r) => r.campId);
}

type Db = Pick<PoolClient, 'query'>;

export async function upsertSaveUser(user: { id: string; email: string; name: string }, db: Db = getPool()): Promise<void> {
  // The first two actions for an account can race on the separate unique
  // email index before ON CONFLICT (id) sees a row. Serialize by account
  // even on the first insert, without ever joining accounts by email.
  await db.query(
    `INSERT INTO "User" (id, email, name)
     SELECT $1, $2, $3 FROM pg_advisory_xact_lock(hashtextextended($1::text, 0))
     ON CONFLICT (id) DO UPDATE SET
       email = EXCLUDED.email,
       name = COALESCE(NULLIF(EXCLUDED.name, ''), "User".name)`,
    [user.id, user.email, user.name]
  );
}

// The user upsert takes a row lock. Keep the limit check and insert in
// that transaction so simultaneous saves cannot spend the last slot twice.
export async function updateParent(user: User, campId?: string, proof: unknown = user.user_metadata?.campfit_invite) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await upsertSaveUser({ id: user.id, email: user.email ?? '', name: user.user_metadata?.name ?? '' }, db);
    await recordReferral(user, proof, db);
    if (campId) {
      const plan = await savePlan(user.id, db);
      if (!plan.isPremium) {
        const result = await db.query(
          `SELECT count(*) FROM "SavedCamp" sc JOIN "Camp" c ON c.id = sc."campId"
           WHERE sc."userId" = $1 AND sc."campId" <> $2 AND ${PUBLIC_CAMP_SQL}`, [user.id, campId]);
        if (Number(result.rows[0].count) >= plan.freeSaveLimit) {
          await db.query('ROLLBACK');
          return { status: 403, body: { error: 'Save limit reached', limit: plan.freeSaveLimit } };
        }
      }
      if (!await saveCamp(user.id, campId, db)) {
        await db.query('ROLLBACK');
        return { status: 404, body: { error: 'Camp unavailable' } };
      }
    }
    // `rewarded`: this save qualified the account's own referral, so both
    // families earned 5 more free saves (each up to 25). `freeSaveLimit` is
    // the account's new limit then.
    const rewarded = await qualifyReferral(user, db);
    const freeSaveLimit = rewarded ? (await savePlan(user.id, db)).freeSaveLimit : undefined;
    await db.query('COMMIT');
    return { status: 200, body: { success: true, rewarded, freeSaveLimit } };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

export async function saveCamp(userId: string, campId: string, db: Db = getPool()): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO "SavedCamp" (id, "userId", "campId")
     SELECT gen_random_uuid()::text, $1, c.id FROM "Camp" c WHERE c.id = $2 AND ${PUBLIC_CAMP_SQL} FOR SHARE OF c
     ON CONFLICT ("userId", "campId") DO UPDATE SET "campId" = EXCLUDED."campId"`,
    [userId, campId]
  );
  return result.rowCount === 1;
}

export async function deleteSavedCamp(userId: string, campId: string): Promise<void> {
  await getPool().query(
    `DELETE FROM "SavedCamp" WHERE "userId" = $1 AND "campId" = $2`,
    [userId, campId]
  );
}

export async function setRegistrationEmail(userId: string, campId: string, enabled: boolean) {
  const result = await getPool().query(
    `UPDATE "SavedCamp" SET "notifyEmail" = $3 WHERE "userId" = $1 AND "campId" = $2`,
    [userId, campId, enabled],
  );
  return result.rowCount === 1;
}

// The authenticated account must own the save. No client-supplied camp or
// account ID can attach an unrelated session to a family's plan.
// 'assigned': a camper in the household plan attends it (migration 064
// refuses the delete), so an old or replayed request cannot clear it.
export async function setPlannedSession(user: string, session: string, selected: boolean): Promise<boolean | 'assigned'> {
  const db = getPool();
  if (!selected) {
    try {
      await db.query(`DELETE FROM "SavedSession" ss USING "SavedCamp" sc
        WHERE ss.save=sc.id AND sc."userId"=$1 AND ss.session=$2`, [user,session]);
    } catch (error) {
      if ((error as { code?: string }).code === 'CFHH1') return 'assigned';
      throw error;
    }
    return true;
  }
  const result = await db.query(`INSERT INTO "SavedSession"(save,session)
    SELECT sc.id,s.id FROM "SavedCamp" sc JOIN "Camp" c ON sc."campId"=c.id
    JOIN "CampSchedule" s ON s."campId"=c.id
    WHERE sc."userId"=$1 AND s.id=$2 AND s."archivedAt" IS NULL AND ${PUBLIC_CAMP_SQL}
    AND s."startDate" <= $3::date AND coalesce(s."endDate",s."startDate") >= greatest(s."startDate",$4::date,$5::date)
    ON CONFLICT (save,session) DO UPDATE SET session=EXCLUDED.session`,
    [user,session,SUMMER_WEEKS.at(-1)!.end,SUMMER_WEEKS[0].start,denverDate()]);
  return result.rowCount === 1;
}
