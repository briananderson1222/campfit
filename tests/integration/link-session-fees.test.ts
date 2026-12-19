import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getAllCamps } from '@/lib/camp-repository';

const query = (sql: string) => getTestPool().query(sql);
const migrate = async () => query(await readFile('prisma/migrations/056_link_session_fees.sql', 'utf8'));
const links = async (camp: string) => Object.fromEntries((await getTestPool().query<{ label: string; scheduleId: string | null }>(
  'SELECT label, "scheduleId" FROM "CampPricing" WHERE "campId"=$1', [camp])).rows.map((r) => [r.label, r.scheduleId]));

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,neighborhood,address,"directoryStatus") VALUES
      ('mixed','mixed','Mixed Camp','denver','SLEEPAWAY','NATURE','https://a.example/','Idaho Springs','','','PUBLISHED'),
      ('whole','whole','Whole Camp','denver','SLEEPAWAY','NATURE','https://b.example/','Denver','','','PUBLISHED'),
      ('short','short','Short Camp','denver','SLEEPAWAY','NATURE','https://c.example/','Denver','','','PUBLISHED'),
      ('lowry','galileo-lowry','Camp Galileo – Lowry','denver','SUMMER_DAY','STEM','https://d.example/','Denver','','','PUBLISHED'),
      ('there','code-ninjas','Code Ninjas','denver','SUMMER_DAY','STEM','https://e.example/','Denver','Lowry','1500 S Broadway, Denver','PUBLISHED');
    UPDATE "Camp" SET "organizationName"='Camp Galileo' WHERE id='lowry';
    INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate") VALUES
      ('m1','mixed','Session 1',current_date+30,current_date+50),
      ('m1a','mixed','Session 1A',current_date+30,current_date+40),
      ('sit1','mixed','SIT Program · Session 1',current_date+30,current_date+50),
      ('sit2','mixed','SIT Program · Session 2',current_date+60,current_date+80),
      ('w1','whole','Week 1',current_date+30,current_date+34),
      ('w2','whole','Week 2',current_date+37,current_date+41),
      ('k1','short','Week 1',current_date+30,current_date+34),
      ('k2','short','Week 2',current_date+37,current_date+41);
    INSERT INTO "CampPricing"(id,"campId",label,amount,unit) VALUES
      ('p1','mixed','Session 1 · Standard',6015,'PER_SESSION'),
      ('p2','mixed','Session 1A · Standard',4000,'PER_SESSION'),
      ('p3','mixed','SIT Program · Session 1 · Standard',5100,'PER_SESSION'),
      ('p4','mixed','SIT Program · Session 1 or 2 · Standard',5100,'PER_SESSION'),
      ('p5','mixed','Session 1',6015,'PER_SESSION'),
      ('q1','whole','Week 1 · tuition',400,'PER_SESSION'),
      ('q2','whole','Week 2 · tuition',400,'PER_SESSION'),
      ('r1','short','Week 1 · tuition',400,'PER_SESSION')`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp" CASCADE');
});

it('links each fee to the one session its label names, and leaves the rest camp-wide', async () => {
  await migrate();
  expect(await links('mixed')).toEqual({
    'Session 1 · Standard': 'm1',
    'Session 1A · Standard': 'm1a',
    'SIT Program · Session 1 · Standard': 'sit1',
    'SIT Program · Session 1 or 2 · Standard': null,
    'Session 1': null,
  });
  expect(await links('whole')).toEqual({ 'Week 1 · tuition': 'w1', 'Week 2 · tuition': 'w2' });
  // Running it again changes nothing.
  await migrate();
  expect(await links('whole')).toEqual({ 'Week 1 · tuition': 'w1', 'Week 2 · tuition': 'w2' });
});

it('leaves a camp alone when linking would leave a session without any price', async () => {
  await migrate();
  expect(await links('short')).toEqual({ 'Week 1 · tuition': null });
});

it('tells the title which directory places a listing name mentions', async () => {
  const camps = await getAllCamps('denver');
  const lowry = camps.find((c) => c.id === 'lowry')!;
  expect(lowry.namePlaces).toEqual(expect.arrayContaining(['Lowry']));
  expect(camps.find((c) => c.id === 'mixed')!.namePlaces).toEqual([]);
  // Street names come from addresses, without the number or direction.
  await query(`UPDATE "Camp" SET name='Ta Da Gymnastics • Broadway' WHERE id='whole'`);
  expect((await getAllCamps('denver')).find((c) => c.id === 'whole')!.namePlaces).toEqual(['Broadway']);
});
