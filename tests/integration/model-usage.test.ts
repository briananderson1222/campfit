/**
 * The AI usage report reads each listing read's logged counters from
 * CrawlRun.campLog. Against the real TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { summarizeUsage, usageReads } from '@/lib/admin/model-usage';

beforeAll(async () => { await assertTestDatabase(); });
afterAll(async () => {
  await getTestPool().query(`DELETE FROM "CrawlRun" WHERE id LIKE 'usage-%'`);
  await closeTestPool();
});

it('returns measured reads from the last 30 days and skips unmeasured, malformed and older ones', async () => {
  const db = getTestPool();
  const budget = { model: 'glm-5.2', mode: 'auto', focused: false, limit: 4096, calls: 2, cutoffs: 1, errors: 0, reported: 2, tokens: 3100, peak: 2048 };
  const entry = (campId: string, extra: object = {}) => ({ campId, campName: 'Harvest Week', url: 'https://www.riverside.example/camps', status: 'ok', budget, ...extra });
  await db.query(`DELETE FROM "CrawlRun" WHERE id LIKE 'usage-%'`);
  await db.query(
    `INSERT INTO "CrawlRun"(id,status,"startedAt","completedAt","campLog") VALUES
      ('usage-new','COMPLETED',now() - interval '1 hour',now(),$1),
      ('usage-old','COMPLETED',now() - interval '40 days',now() - interval '40 days',$2),
      ('usage-odd','COMPLETED',now() - interval '2 hours',now(),'{"not":"a list"}')`,
    [
      JSON.stringify([
        entry('measured'),
        entry('with-input', { status: 'error', budget: { ...budget, input: 9000, cached: 5200 } }),
        // A date check never calls the model, and a cached read reports no calls.
        { campId: 'date-check', campName: 'x', url: 'https://x.example/', status: 'no_changes' },
        entry('no-calls', { budget: { ...budget, calls: 0 } }),
        entry('malformed', { budget: { ...budget, tokens: 'many' } }),
      ]),
      JSON.stringify([entry('too-old')]),
    ],
  );
  const reads = (await usageReads()).filter((read) => read.run.startsWith('usage-'));
  expect(reads.map((read) => read.campId).sort()).toEqual(['measured', 'with-input']);
  expect(reads.find((read) => read.campId === 'measured')).toMatchObject({
    run: 'usage-new', name: 'Harvest Week', status: 'ok', limit: 4096, calls: 2, cutoffs: 1, output: 3100, input: null,
  });
  expect(reads.find((read) => read.campId === 'with-input')).toMatchObject({ status: 'error', input: 9000, cached: 5200, model: 'glm-5.2' });
  expect(reads.find((read) => read.campId === 'measured')).toMatchObject({ cached: null, cacheWrites: null });
  expect(reads[0]!.started).toMatch(/^\d{4}-\d\d-\d\dT/);
  // 6,200 answer tokens at $4.40, 9,000 input at $1.40 and 5,200 cached at $0.26, per million.
  expect(summarizeUsage(reads).total).toEqual({
    reads: 2, calls: 4, output: 6200, input: 9000, inputReads: 1, cutReads: 2, failedReads: 1,
    priced: 2, cost: expect.closeTo(0.02728 + 0.0126 + 0.001352, 6),
  });
});
