import { afterAll, beforeAll, expect, it } from 'vitest';
import { CsvIngestionAdapter } from '@/lib/ingestion/csv-adapter';
import { stageCsvDraft } from '@/lib/ingestion/csv-draft';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

it('stages an unverified draft once, protects staff edits and rolls back incomplete imports', async () => {
  const client = await getTestPool().connect();
  const camp = new CsvIngestionAdapter([], 'summer', 2027).normalize({
    Name: 'CSV test studio', '2025 Info Released Yet?': 'Yes', 'June 7-11': 'Y', Category: 'Arts',
  })!;
  try {
    const id = await stageCsvDraft(client, camp);
    expect(id).toBeTruthy();
    const read = () => client.query(`SELECT c.name, c.city, c."directoryStatus", c."dataConfidence", c."lastVerifiedAt",
      s.id, s."startDate"::text FROM "Camp" c JOIN "CampSchedule" s ON s."campId" = c.id WHERE c.id = $1`, [id]);
    const rows = (await read()).rows;
    expect(rows).toEqual([expect.objectContaining({
      city: '', directoryStatus: 'DRAFT', dataConfidence: 'PLACEHOLDER', lastVerifiedAt: null, startDate: '2027-06-07',
    })]);
    await client.query(`UPDATE "Camp" SET name = 'Reviewed studio', "directoryStatus" = 'PUBLISHED' WHERE id = $1`, [id]);
    expect(await stageCsvDraft(client, { ...camp, schedules: [] })).toBeNull();
    expect((await read()).rows).toEqual([{ ...rows[0], name: 'Reviewed studio', directoryStatus: 'PUBLISHED' }]);
    const broken = { ...camp, slug: 'csv-broken-studio', schedules: [{ ...camp.schedules[0], startDate: 'bad' }] };
    await expect(stageCsvDraft(client, broken)).rejects.toThrow();
    expect((await client.query('SELECT id FROM "Camp" WHERE slug = $1', [broken.slug])).rows).toEqual([]);
  } finally {
    await client.query('DELETE FROM "Camp" WHERE slug = ANY($1)', [[camp.slug, 'csv-broken-studio']]);
    client.release();
  }
});
