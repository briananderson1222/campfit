import { getPool } from './db';
import { upsertSaveUser } from './save-repository';
import type { Source } from './registration-campaign';

export async function recordCampaignSignup(user: { id: string; email: string }, source: Source, area: string | null = null) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await upsertSaveUser({ ...user, name: '' }, db);
    await db.query('INSERT INTO "RegistrationSignup" ("userId",source,area) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [user.id, source, area]);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
