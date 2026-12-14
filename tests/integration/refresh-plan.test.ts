import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { coverageSummary, dailyBatch, refreshPlan, planSource } from '@/lib/admin/refresh-plan';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp" CASCADE');
});

it('keeps daily selection inside the moderation scope and protects pending and past evidence', async () => {
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl")
    SELECT slug,slug,slug,area,'SUMMER_DAY','NATURE','https://camp.example/'||slug FROM
      (VALUES ('far','boulder'),('soon','denver'),('check','denver'),('old','denver')) AS src(slug,area);
    UPDATE "Camp" SET "lastCrawledAt"=now()-interval '17 days' WHERE id='old';
    INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority)
      VALUES ('check','https://camp.example/check','{"registrationOpenDate":{"new":"2020-01-01"}}',0.9,'test',1);`);
  expect(await refreshPlan([])).toEqual([]);
  const plan = await refreshPlan(['denver']);
  expect(coverageSummary(plan)).toMatchObject({ public: 3, recent: 1, never: 2, held: 1, pending: 1, due: 2 });
  expect(plan.find((r) => r.id === 'check')).toMatchObject({ conflict: true, due: false, next: null });
  expect(dailyBatch(plan, { priority: 'never_crawled', batchSize: 5 }).map((r) => r.id)).toEqual(['soon']);
  expect(dailyBatch(plan, { priority: 'stale', batchSize: 10 }).map((r) => r.id)).toEqual(['old', 'soon']);
});

it('uses the last attempt for cooldown, boosts an opening once and pauses blocked pages', () => {
  const now = Date.now();
  const ago = (hours: number) => new Date(now - hours * 3600000);
  const source = {
    id: '1',
    name: 'Music',
    area: 'boulder',
    websiteUrl: 'https://camp.example/',
    draft: false,
    visible: true,
    named: true,
    valid: true,
    eligible: true,
    changed: false,
    dates: false,
    interest: false,
    pending: false,
    conflict: false,
    error: null,
    failures: 0,
    opens: null,
    completed: null,
    tried: ago(96),
  };
  expect(planSource(source, now).due).toBe(false);
  expect(planSource({ ...source, interest: true }, now).due).toBe(true);
  expect(planSource({ ...source, opens: ago(1), tried: ago(3) }, now).due).toBe(true);
  expect(planSource({ ...source, opens: ago(1), tried: ago(0.5) }, now).due).toBe(false);
  const blocked = { ...source, error: 'robots-denied: blocked', tried: null };
  expect(planSource(blocked, now)).toMatchObject({ due: false, hold: 'Check source' });
  expect(planSource({ ...blocked, changed: true }, now).due).toBe(true);
});

it('groups program and model failures without echoing source text', async () => {
  const { failureReason } = await import('@/lib/admin/crawl-error-kind');
  expect(failureReason('No usable answer. The model ran out of time.')).toBe('Model timed out');
  expect(failureReason('No usable answer. The response reached its length limit.')).toBe('Model output cut short');
  for (const [n,label] of [[0,'No matching program name'],[2,'Repeated program name'],[10,'Repeated program name']]) {
    expect(failureReason('traverse-recrawl:ambiguous-multi-item: page has 12 items and '+n+' name-matched "private"')).toBe(label);
  }
  expect(failureReason('https://example.org/?secret=private')).toBeNull();
});

it('requires independent consecutive evidence for one URL and protects priority checks', () => {
  const url='https://camp.example/';
  const error='traverse-recrawl:ambiguous-multi-item';
  const tries = ['3','2','1'].map(id=>({id,url,status:'error',error,skipped:null}));
  const row={id:'1',name:'Music',area:'boulder',websiteUrl:url,draft:false,visible:true,named:true,valid:true,
    eligible:true,changed:false,dates:true,interest:false,pending:false,conflict:false,error,opens:null,completed:null,tried:null};
  const plan = (attempts:typeof tries)=>planSource({...row,attempts},Date.now());
  expect(plan(tries).hold).toBe('Check source');
  const partial = planSource({ ...row, completed: new Date(), lastRead: { model: 'test', partial: true } }, Date.now());
  expect(coverageSummary([partial])).toMatchObject({ recent: 1, limited: 1 });
  expect(coverageSummary([{ ...partial, visible: false }]).limited).toBe(0);
  expect(plan([tries[0],tries[0]]).hold).toBeNull();
  expect(plan([tries[0],{...tries[1],url:url+'old'},tries[2]]).hold).toBeNull();
  expect(plan([tries[0],{...tries[1],error:'timeout:'},tries[2]]).hold).toBeNull();
  const quiet={...row,error:null,attempts:tries.map(t=>({...t,status:'no_changes',error:null,skipped:'not_modified'}))};
  expect(planSource(quiet,Date.now()).interval).toBe(21);
  expect(planSource({...quiet,interest:true},Date.now()).interval).toBe(7);
  expect(planSource({...quiet,opens:new Date()},Date.now()).interval).toBe(1);
});
