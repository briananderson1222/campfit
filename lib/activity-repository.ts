import { getPool } from './db';

export async function recordActivity(event: string) {
  await getPool().query(`INSERT INTO "PublicActivity"(event) VALUES ($1)
      ON CONFLICT (day,event) DO UPDATE SET total="PublicActivity".total+1`, [event]);
}
