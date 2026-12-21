import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getDirectory } from '@/lib/admin/directory-repository';
import { venueIssues, venueReview } from '@/components/admin/listing';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Provider","Camp" CASCADE');
});

it('reads each venue check from the saved record alone', async () => {
  await getTestPool().query(`
    INSERT INTO "Camp" (id,slug,name,"campType",category,"websiteUrl","communitySlug","directoryStatus",city,address,state,zip,description) VALUES
      ('good','good','Good Camp','SUMMER_DAY','ARTS','https://a.example/1','austin','PUBLISHED','Austin','1 Congress Ave','TX','78701','At the center.'),
      ('zip','zip','Zip Camp','SUMMER_DAY','ARTS','https://a.example/2','austin','PUBLISHED','Austin','','TX','78701',''),
      ('tba','tba','Arsenal Soccer Camp, Austin','SUMMER_DAY','SPORTS','https://a.example/3','austin','PUBLISHED','Austin','','TX',NULL,'Austin field to be announced.'),
      ('clash','clash','Clash Camp','SUMMER_DAY','ARTS','https://a.example/4','austin','PUBLISHED','Austin','1 Congress Ave, Austin, TX 78702','TX','78701',''),
      ('named','named','Field Camp','SUMMER_DAY','SPORTS','https://a.example/5','austin','PUBLISHED','Austin','Westlake High School',NULL,NULL,'Field to be announced.')`);
  const rows = new Map((await getDirectory(['austin'], 2027)).records.map((r) => [r.id, r]));
  const groups = (id: string) => venueIssues(rows.get(id)!).map((i) => i.group);
  expect(groups('good')).toEqual([]);
  expect(groups('zip')).toEqual(['missing']);
  expect(groups('tba')).toEqual(['pending']);
  expect(groups('clash')).toEqual(['conflict']);
  expect(groups('named')).toEqual(['pending']);
  expect(rows.get('clash')).toMatchObject({ state: 'TX', zip: '78701' });
  // Address checks never change the city check staff see on every list.
  for (const id of rows.keys()) expect(venueReview(rows.get(id)!)).toBeUndefined();
});
