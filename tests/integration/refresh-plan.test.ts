import { refreshAction } from '@/lib/admin/refresh-action';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { coverageSummary, cutoffTargets, dailyBatch, refreshPlan, planSource } from '@/lib/admin/refresh-plan';
import { READING_RULES_VERSION } from '@/lib/ingestion/content-fingerprint';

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
  const tries = ['3','2','1'].map(id=>({id,url,status:'error',error,skipped:null,rules:READING_RULES_VERSION}));
  const row={id:'1',name:'Music',area:'boulder',websiteUrl:url,draft:false,visible:true,named:true,valid:true,
    eligible:true,changed:false,dates:true,interest:false,pending:false,conflict:false,error,opens:null,completed:null,tried:null};
  const plan = (attempts:(Omit<typeof tries[number],'rules'>&{rules?:number})[])=>planSource({...row,attempts},Date.now());
  expect(plan(tries).hold).toBe('Check source');
  // Failures read under older rules may be the rules' doing: the page gets one more read.
  expect(plan(tries.map(t=>({...t,rules:READING_RULES_VERSION-1}))).hold).toBeNull();
  expect(plan(tries.map(({rules:_,...t})=>t)).hold).toBeNull();
  expect(plan([tries[0],...tries.slice(1).map(t=>({...t,rules:1}))]).hold).toBe('Check source');
  const partial = planSource({ ...row, completed: new Date(), lastRead: { model: 'test', partial: true } }, Date.now());
  expect(coverageSummary([partial])).toMatchObject({ recent: 1, limited: 1 });
  expect(coverageSummary([{ ...partial, visible: false }]).limited).toBe(0);
  expect(plan([tries[0],tries[0]]).hold).toBeNull();
  expect(plan([tries[0],{...tries[1],url:url+'old'},tries[2]]).hold).toBeNull();
  expect(plan([tries[0],{...tries[1],error:'timeout:'},tries[2]]).hold).toBeNull();
  const completed = new Date();
  const quiet={...row,error:null,completed,tried:completed,
    lastRead:{run:'3',url,model:'test',partial:false},attempts:tries.map(t=>({...t,status:'no_changes',error:null,skipped:'not_modified'}))};
  expect(planSource(quiet,Date.now()).interval).toBe(21);
  expect(planSource({...quiet,lastRead:null},Date.now()).interval).toBe(14);
  expect(planSource({...quiet,evidenceChanged:true},Date.now()).interval).toBe(14);
  expect(planSource({...quiet,interest:true},Date.now()).interval).toBe(7);
  expect(planSource({...quiet,opens:new Date()},Date.now()).interval).toBe(1);
});

it('advances only measured standard cutoffs and keeps the independent date cadence', async () => {
  const db = getTestPool();
  const started = new Date(Date.now() - 26 * 3600000).toISOString();
  const url = 'https://program.example/summer';
  const error = 'No usable answer. The response reached its length limit.';
  const log = { campId: 'cutoff', url, error };
  const budget = { model: 'glm-5.2', mode: 'auto', focused: false, limit: 2048, calls: 2,
    errors: 0, cutoffs: 1, tokens: 2671, reported: 2, peak: 2048 };
  const entry = { ...log, status: 'error', budget };
  const { rows: [schedule] } = await db.query('SELECT "responseBudget" FROM "CrawlSchedule"');
  try {
    await db.query('UPDATE "CrawlSchedule" SET "responseBudget"=0');
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl","lastCrawlAttemptAt")
      VALUES ('cutoff','cutoff','Music','denver','SUMMER_DAY','NATURE',$1,$2)`, [url,started]);
    await db.query(`INSERT INTO "CrawlRun"(id,status,"startedAt","completedAt","errorLog","campLog")
      VALUES ('retry-test','FAILED',$1,$1::timestamptz+interval '1 minute',$2,$3)`,
      [started,JSON.stringify([log]),JSON.stringify([entry])]);
    const plan = await refreshPlan();
    expect(plan[0]).toMatchObject({ due: true, interval: 7, reason: 'Retry after output cutoff',
      cutoffRetry: { started, from: 2048, to: 4096 } });
    expect(cutoffTargets(plan, started, 1).map(row => row.id)).toEqual(['cutoff']);
    expect(cutoffTargets(plan, new Date().toISOString(), 1)).toEqual([]);
    expect(() => cutoffTargets(plan, 'yesterday', 1)).toThrow();
    expect(() => cutoffTargets([...plan, ...plan], started, 1)).toThrow();
    await db.query(`UPDATE "Camp" SET "websiteUrl"='https://program.example/new'`);
    expect((await refreshPlan())[0].cutoffRetry).toBeNull();
    await db.query('UPDATE "Camp" SET "websiteUrl"=$1',[url]);
    for (const change of [{ mode: 'learn' }, { focused: true }, { model: 'other' },
      { limit: 16384 }, { cutoffs: 0 }, { errors: 1 }, { calls: 0 }]) {
      await db.query(`UPDATE "CrawlRun" SET "campLog"=$1 WHERE id='retry-test'`,
        [JSON.stringify([{ ...entry, budget: { ...budget, ...change } }])]);
      expect((await refreshPlan())[0]).toMatchObject({ due: false, cutoffRetry: null });
    }
    // A focused fact recheck asked for a smaller schema: never a cutoff retry.
    await db.query(`UPDATE "CrawlRun" SET "campLog"=$1 WHERE id='retry-test'`, [JSON.stringify([{ ...entry, facts: ['pricing'] }])]);
    expect((await refreshPlan())[0]).toMatchObject({ due: false, cutoffRetry: null });
    await db.query(`UPDATE "CrawlRun" SET "campLog"=$1 WHERE id='retry-test'`, [JSON.stringify([entry])]);
    await db.query(`INSERT INTO "CrawlRun"(id,status,"completedAt","campLog")
      VALUES ('shared-test','COMPLETED',now(),$1)`,
      [JSON.stringify([{ campId: 'another', url, status: 'ok', budget: { ...budget, cutoffs: 0 } }])]);
    expect((await refreshPlan())[0].cutoffRetry).toBeNull();
    await db.query(`DELETE FROM "CrawlRun" WHERE id='shared-test'`);
    await db.query('UPDATE "CrawlSchedule" SET "responseBudget"=4096');
    expect((await refreshPlan())[0].cutoffRetry).toBeNull();
    await db.query('UPDATE "CrawlSchedule" SET "responseBudget"=0');
    await db.query(`INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority)
      VALUES ('cutoff',$1,'{}',0.9,'test',1)`, [url]);
    expect((await refreshPlan())[0]).toMatchObject({ due: false, cutoffRetry: null, hold: 'Finish review' });
  } finally {
    await db.query('UPDATE "CrawlSchedule" SET "responseBudget"=$1',[schedule.responseBudget]);
    await db.query(`DELETE FROM "CrawlRun" WHERE id IN ('retry-test','shared-test')`);
  }
});

it('recovers a known failed schedule on the next due run and keeps urgent, stale and pending work separate',()=>{
  const now=Date.parse('2026-12-15T12:00Z');
  const url='https://artgaragedenver.com/summer-camp';
  const row={id:'1',name:'The Art Garage • Summer Art Camps',slug:'art-garage',area:'denver',websiteUrl:url,issueUrl:url,
    draft:false,visible:true,named:true,valid:true,eligible:true,changed:false,dates:true,interest:false,pending:false,
    conflict:false,error:'no usable answer',opens:null,completed:null,tried:new Date('2026-11-01')};
  expect(planSource(row,now)).toMatchObject({dateOnly:true,due:true});
  for (const delta of [{issueUrl:null},{issueUrl:url+'/'},{pending:true},{conflict:true},{changed:true},
    {dates:false},{opens:new Date(now)},{requiresRender:true},{error:null},{error:'robots-denied: blocked'}])
    expect(planSource({...row,...delta},now).dateOnly).toBe(false);
  expect(planSource({...row,tried:new Date(now)},now).due).toBe(false);
});

it('routes a listing to a single next decision and keeps saved work ahead of a source failure', async () => {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl")
      VALUES ('routing','routing','Arts','denver','SUMMER_DAY','ARTS','https://example.org/summer');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges","appliedFields")
      VALUES ('first','routing','https://example.org/summer','{"pricing":{"new":[]},"city":{"new":"Denver"}}','{city}')`);
  const read = async () => (await refreshPlan(['denver']))[0];
  const row = await read();
  expect(row).toMatchObject({ singleReview: 'first', reviewFields: ['pricing'] });
  expect(refreshAction(row, true, 2027)).toEqual({ group:'review', action:'review', reason:'Pricing' });
  await db.query(`INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges")
    VALUES ('second','routing','https://example.org/summer','{"schedules":{"new":[]}}')`);
  expect(await read()).toMatchObject({ singleReview:null, reviewFields:['pricing','schedules'] });
  await db.query(`UPDATE "CampChangeProposal" SET status='SKIPPED' WHERE "campId"='routing'`);
  const clear=await read();
  expect(refreshAction(clear,true,2027).action).toBe('source');
  expect(refreshAction(clear,false,2027).group).toBe('routine');
  const page={url:'https://example.org/summer',error:'timeout'};
  const withError={...clear,watch:{...clear.watch,proof:[page]}};
  expect(refreshAction(withError,false,2027).group).toBe('check');
  expect(refreshAction({...withError,watch:{...withError.watch,retry:true}},false,2027).group).toBe('routine');
});
