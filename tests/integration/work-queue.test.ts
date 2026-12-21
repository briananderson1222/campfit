import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import {
  deferredChecks,
  failingSince,
  openCorrections,
  openFlags,
  pendingProposals,
  pendingProviderProposals,
  openDrafts,
  openLeads,
  openRequests,
  recentResolutions,
  workInput,
} from '@/lib/admin/work-repository';
import { buildWork } from '@/lib/admin/work-queue';
import { SUMMER_YEAR } from '@/lib/types';
import { reviewCoverage, extractionCost, outcomeMetrics, providerFailures, recoveryMetric, reviewerCorrections } from '@/lib/admin/outcome-metrics';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query(
    'TRUNCATE "Camp","Provider","CrawlRun","ReviewFlag","CrawlMetric","SurfaceClaimDefinition","ProviderCandidate","PrivateRequest","User" CASCADE',
  );
});

async function seedListings() {
  await getTestPool().query(`
    INSERT INTO "Provider"(id,name,slug,"communitySlug") VALUES ('studio','Studio','studio','denver'),('peak','Peak','peak','boulder');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"providerId","websiteUrl") VALUES
      ('clay','clay','Clay','denver','SUMMER_DAY','ARTS','studio','https://www.studio.example/clay'),
      ('paint','paint','Paint','denver','SUMMER_DAY','ARTS','studio','https://studio.example/paint'),
      ('solo','solo','Solo','denver','SUMMER_DAY','ARTS',NULL,'https://solo.example/'),
      ('hike','hike','Hike','boulder','SUMMER_DAY','NATURE','peak','https://peak.example/hike');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"archivedAt")
      VALUES ('old','old','Old','denver','SUMMER_DAY','ARTS',now());`);
}

const log = (entries: object[]) => JSON.stringify(entries);
async function run(id: string, daysAgo: number, entries: object[], trigger = 'SCHEDULED') {
  await getTestPool().query(
    `INSERT INTO "CrawlRun"(id,"startedAt",status,trigger,"campLog") VALUES ($1,now()-make_interval(days=>$2),'COMPLETED',$3,$4)`,
    [id, daysAgo, trigger, log(entries)],
  );
}

it('lists every open item inside the moderator scope and nothing for an empty scope', async () => {
  await seedListings();
  const db = getTestPool();
  await db.query(`
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges","appliedFields","createdAt") VALUES
      ('p1','clay','https://studio.example/clay','{"pricing":{"new":[]},"city":{"new":"Denver"}}','{city}',now()-interval '3 days'),
      ('p2','clay','https://studio.example/clay','{"schedules":{"new":[]}}','{}',now()-interval '1 day'),
      ('p3','hike','https://peak.example/hike','{"pricing":{"new":[]}}','{}',now()),
      ('p4','old','https://old.example/','{"pricing":{"new":[]}}','{}',now());
    INSERT INTO "ProviderChangeProposal"(id,"providerId","sourceUrl","proposedChanges")
      VALUES ('pp1','studio','https://studio.example/','{"address":{"new":"1 Main"}}'),('pp2','peak','https://peak.example/','{}');
    INSERT INTO "CampReport"(id,"campId",type,description) VALUES ('r1','clay','WRONG_INFO','Wrong price'),('r2','hike','OTHER','x');
    INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy") VALUES
      ('f1','CAMP','paint','Check hours','admin'),('f2','CAMP','hike','Check ages','admin'),
      ('f3','PERSON','nobody','Staff record','admin');
    INSERT INTO "CampSourceDecision"(camp,run,attempted,area,outcome,actor,note,revisit) VALUES
      ('paint','r',now(),'denver','later','mod','Season page next week',now()+interval '7 days'),
      ('hike','r',now(),'boulder','later','mod','Later',now()+interval '7 days');`);

  const proposals = await pendingProposals(['denver']);
  expect(proposals.map((p) => [p.id, p.fields, p.started])).toEqual([
    ['p1', ['pricing'], true],
    ['p2', ['schedules'], false],
  ]);
  expect((await pendingProposals()).map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p3']);
  expect((await pendingProviderProposals(['denver'])).map((p) => [p.id, p.fields])).toEqual([['pp1', ['address']]]);
  expect((await openCorrections(['denver'])).map((r) => r.id)).toEqual(['r1']);
  expect((await openFlags(['denver'])).map((f) => [f.id, f.href])).toEqual([['f1', '/admin/camps/paint']]);
  // People flags are site-admin only.
  expect((await openFlags()).map((f) => f.id).sort()).toEqual(['f1', 'f2', 'f3']);
  expect((await deferredChecks(['denver'])).map((d) => d.camp)).toEqual(['paint']);
  for (const load of [pendingProposals, pendingProviderProposals, openCorrections, openFlags, deferredChecks, recentResolutions])
    expect(await load([])).toEqual([]);
});

it('lists drafts, leads and private requests, and keeps requests from moderators', async () => {
  await seedListings();
  const db = getTestPool();
  await db.query(`
    UPDATE "Camp" SET "directoryStatus"='DRAFT', "createdAt"=now()-interval '6 days', city='Denver' WHERE id='paint';
    UPDATE "Camp" SET "directoryStatus"='DRAFT', city=' ' WHERE id IN ('hike','old');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges") VALUES
      ('dp','hike','https://peak.example/hike','{"city":{"new":"Boulder"}}');
    INSERT INTO "ProviderCandidate"(id,name,"normalizedName","websiteUrl","sourceKey","sourceLabel","retrievedAt","communitySlug","possibleDuplicateOfName","createdAt") VALUES
      ('lead-d','Kiln House','kiln house','https://kiln.example/','guide','City guide',now(),'denver',NULL,now()-interval '2 days'),
      ('lead-b','Peak Two','peak two','https://peak2.example/','guide','City guide',now(),'boulder','Peak',now()-interval '1 day');
    INSERT INTO "ProviderCandidate"(id,name,"normalizedName","sourceKey","sourceLabel","retrievedAt","communitySlug",status) VALUES
      ('lead-x','Declined','declined','guide','City guide',now(),'denver','REJECTED');
    INSERT INTO "User"(id,email) VALUES ('owner','owner@studio.example');
    INSERT INTO "ListingAccess"(id,camp,member,email,website,area,requested) VALUES
      ('11111111-1111-4111-8111-111111111111','clay','owner','owner@studio.example','https://www.studio.example/clay','denver',now()-interval '3 days');
    INSERT INTO "ListingAccess"(camp,member,email,website,area,requested,closed) VALUES
      ('solo','owner','owner@studio.example','https://solo.example/','denver',now()-interval '3 days',now());
    INSERT INTO "PrivateRequest"(id,sender,email,topic,message,bucket,"createdAt") VALUES
      ('22222222-2222-4222-8222-222222222222','s1','parent@family.example','Privacy','Please delete my account',1,now()-interval '1 day'),
      ('33333333-3333-4333-8333-333333333333','s2','old@family.example','Provider','Stale',2,now()-interval '40 days');`);

  // Archived camps are not drafts to review.
  expect((await openDrafts()).map((d) => [d.id, d.pending, d.city])).toEqual([
    ['paint', 0, true],
    ['hike', 1, false],
  ]);
  expect((await openDrafts(['denver'])).map((d) => d.id)).toEqual(['paint']);
  expect((await openLeads()).map((l) => [l.id, l.area, l.source, l.duplicate])).toEqual([
    ['lead-d', 'denver', 'City guide', false],
    ['lead-b', 'boulder', 'City guide', true],
  ]);
  expect((await openLeads(['boulder'])).map((l) => l.id)).toEqual(['lead-b']);
  for (const load of [openDrafts, openLeads]) expect(await load([])).toEqual([]);

  // Only the kind, the camp and the fixed topic are read. Closed and expired requests are left out.
  const requests = await openRequests();
  expect(requests.map((r) => [r.kind, r.camp, r.area, r.topic])).toEqual([
    ['access', 'Clay', 'denver', 'Access'],
    ['message', null, null, 'Privacy'],
  ]);
  expect(JSON.stringify(requests)).not.toMatch(/example|delete my account|owner|parent@/);

  const admin = buildWork(await workInput());
  expect(admin.needs.filter((item) => item.kind === 'request').map((item) => [item.title, item.next])).toEqual([
    ['Clay', { kind: 'action', label: 'Review access request', href: '/admin/requests?view=access' }],
    ['Privacy request', { kind: 'action', label: 'Open request', href: '/admin/requests' }],
  ]);
  expect(admin.needs.filter((item) => item.kind === 'draft').map((item) => item.next)).toEqual([
    { kind: 'action', label: 'Review draft', href: '/admin/camps/paint' },
    { kind: 'action', label: 'Review draft', href: '/admin/camps/hike' },
  ]);
  expect(admin.needs.filter((item) => item.kind === 'lead')).toHaveLength(2);
  // A moderator of the same area never sees a private request, even for a camp they manage.
  for (const scope of [['denver'], ['denver', 'boulder'], []]) {
    const moderator = buildWork(await workInput(scope));
    expect(moderator.needs.filter((item) => item.kind === 'request'), scope.join()).toEqual([]);
    expect(JSON.stringify(moderator)).not.toMatch(/Privacy request|access request/i);
  }
  expect(buildWork(await workInput(['denver'])).needs.filter((item) => item.kind === 'draft').map((item) => item.key)).toEqual(['draft:paint']);
});

it('dates failures from the latest success and keeps preserved reviews neutral', async () => {
  await seedListings();
  await run('a', 6, [{ campId: 'clay', status: 'error', error: 'timeout: slow' }]);
  await run('b', 4, [{ campId: 'clay', status: 'ok' }, { campId: 'paint', status: 'error', error: 'timeout' }]);
  await run('c', 2, [{ campId: 'clay', status: 'error', error: 'timeout' }, { campId: 'paint', status: 'review_preserved' }]);
  await run('d', 1, [{ campId: 'clay', status: 'error', error: 'timeout' }, { campId: 'hike', status: 'error', error: 'x' }]);
  const since = await failingSince(['denver']);
  expect([...since.keys()].sort()).toEqual(['clay', 'paint']);
  const ago = (at: Date) => Math.round((Date.now() - at.getTime()) / 86400000);
  expect(ago(since.get('clay')!)).toBe(2);
  expect(ago(since.get('paint')!)).toBe(4);
});

it('separates automatic recoveries from staff intervention and reports repeat providers', async () => {
  await seedListings();
  const db = getTestPool();
  // clay: fails, then recovers on its own.
  await run('r1', 10, [
    { campId: 'clay', status: 'error', error: 'http-error: HTTP 404 gone' },
    { campId: 'paint', status: 'error', error: 'http-error: HTTP 404 gone' },
    { campId: 'solo', status: 'error', error: 'timeout: slow' },
    { campId: 'hike', status: 'error', error: 'timeout: slow' },
  ]);
  await run('r2', 8, [
    { campId: 'clay', status: 'no_changes' },
    { campId: 'paint', status: 'error', error: 'http-error: HTTP 404 gone' },
    { campId: 'clay', status: 'error', error: 'review-preserved: kept' },
  ]);
  // paint: a staff decision before its recovery. solo: still failing, no action.
  await db.query(`INSERT INTO "CampSourceDecision"(camp,run,attempted,area,outcome,actor,note,decided)
    VALUES ('paint','r2',now()-interval '8 days','denver','corrected','mod@campfit.test','Fixed the link',now()-interval '7 days')`);
  await run('r3', 6, [{ campId: 'paint', status: 'ok' }], 'SCHEDULED');

  expect(await recoveryMetric(['denver'])).toMatchObject({ failing: 3, auto: 1, staff: 1, open: 1 });
  expect(await recoveryMetric(['boulder'])).toMatchObject({ failing: 1, auto: 0, staff: 0, open: 1 });
  expect(await recoveryMetric([])).toMatchObject({ failing: 0, since: null });

  const providers = await providerFailures(['denver']);
  // Studio, and the provider-less listing grouped by its website.
  expect(providers).toMatchObject({ providers: 2, repeated: 1, stillFailing: 0 });
  expect(providers.top).toEqual([
    expect.objectContaining({ key: 'studio', name: 'Studio', checks: 3, failed: 2, listings: 2, reason: 'Missing page' }),
  ]);
  expect((await providerFailures()).providers).toBe(3);

  const resolved = await recentResolutions(['denver']);
  expect(resolved.filter((r) => r.kind === 'recovery').map((r) => [r.title, r.by, r.evidence?.href, r.trail.href])).toEqual([
    ['Clay', 'Automatic refresh', '/admin/crawls?runId=r2', '/admin/crawls?runId=r1'],
  ]);
  expect(resolved.find((r) => r.kind === 'source')).toMatchObject({
    title: 'Paint',
    outcome: 'Listing details corrected',
    by: 'mod@campfit.test',
    detail: 'Fixed the link',
    evidence: { href: '/admin/crawls?runId=r2' },
  });
  expect((await recentResolutions(['boulder'])).map((r) => r.kind)).toEqual([]);
});

it('counts a manual crawl as staff intervention', async () => {
  await seedListings();
  await run('m1', 5, [{ campId: 'solo', status: 'error', error: 'timeout' }]);
  await run('m2', 3, [{ campId: 'solo', status: 'ok' }], 'MANUAL');
  expect(await recoveryMetric(['denver'])).toMatchObject({ failing: 1, auto: 0, staff: 1, open: 0 });
  expect((await recentResolutions(['denver'])).filter((r) => r.kind === 'recovery')).toEqual([]);
});

it('records genuine decisions only and keeps them scoped', async () => {
  await seedListings();
  await getTestPool().query(`
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl",status,"reviewedAt","reviewedBy","appliedFields","reviewerNotes") VALUES
      ('done','clay','https://studio.example/clay','APPROVED',now()-interval '1 day','mod@campfit.test','{city,pricing}','Checked'),
      ('auto','clay','https://studio.example/clay','SKIPPED',now(),NULL,'{}',' [Superseded by newer crawl]'),
      ('stale','clay','https://studio.example/clay','REJECTED',now()-interval '20 days','mod@campfit.test','{}',NULL),
      ('far','hike','https://peak.example/hike','REJECTED',now(),'admin','{}',NULL);
    INSERT INTO "CampReport"(id,"campId",type,description,status,"adminNotes","updatedAt") VALUES
      ('closed','paint','OTHER','x','DISMISSED','Already fixed',now());
    INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy",status,"resolvedBy","resolvedAt") VALUES
      ('fixed','CAMP','paint','Hours','admin','RESOLVED','mod@campfit.test',now());
    INSERT INTO "CampSourceDecision"(camp,run,attempted,area,outcome,actor,note,revisit) VALUES
      ('solo','r',now(),'denver','later','mod','Later',now()+interval '1 day');
    INSERT INTO "DateWatch"(camp,binding,actor,kind,proof,added) VALUES
      ('clay','b','date-check','publish','[{"url":"https://studio.example/clay"}]','[]'),
      ('paint','b','date-check','publish','[{"url":"https://studio.example/paint"}]','[]'),
      ('paint','b','admin','undo','[]',NULL);`);
  const resolved = await recentResolutions(['denver']);
  // Not the superseded proposal, the old decision, the reminder or the undone dates.
  expect(resolved.map((r) => r.kind).sort()).toEqual(['correction', 'dates', 'flag', 'proposal']);
  expect(resolved.find((r) => r.kind === 'proposal')).toMatchObject({
    outcome: 'Approved · 2 fields applied',
    by: 'mod@campfit.test',
    detail: 'Checked',
    evidence: { href: 'https://studio.example/clay' },
    trail: { href: '/admin/changes/done' },
  });
  expect(resolved.find((r) => r.kind === 'dates')).toMatchObject({ title: 'Clay', automatic: true });
  expect(resolved.find((r) => r.kind === 'flag')).toMatchObject({ outcome: 'Flag fixed', trail: { href: '/admin/flags?view=closed' } });
  expect((await recentResolutions()).some((r) => r.key === 'proposal:far')).toBe(true);
});

it('measures reviewer corrections and model tokens with their denominators', async () => {
  await seedListings();
  const db = getTestPool();
  await db.query(`
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl",status) VALUES
      ('a','clay','https://studio.example/clay','APPROVED'),('b','hike','https://peak.example/hike','APPROVED');
    INSERT INTO "CrawlMetric"("metricName","metricValue",dimensions) VALUES
      ('field_approved',1,'{"proposalId":"a","field":"city"}'),
      ('field_approved',1,'{"proposalId":"a","field":"description"}'),
      ('field_rejected',1,'{"proposalId":"a","field":"pricing"}'),
      ('field_approved',1,'{"proposalId":"b","field":"city"}'),
      ('field_approved',1,'{"field":"orphan"}');
    INSERT INTO "SurfaceClaimDefinition"(id,"subjectType","subjectId","claimType","fieldOrBehavior")
      VALUES ('claim','camp','clay','field','description');
    INSERT INTO "SurfaceEvidence"(id,"claimId","evidenceType",method,"sourceRef","sourceLocator","excerptOrSummary","observedAt","collectedBy",metadata)
      VALUES ('e','claim','human_attestation','attestation','campfit-reviewer:mod','proposal:a:field:description',
        'Reviewer corrected the proposed description value.',now(),'mod','{"proposalId":"a","reviewKind":"reviewer-correction"}');`);
  expect(await reviewerCorrections(['denver'])).toMatchObject({ decided: 3, accepted: 1, corrected: 1, rejected: 1 });
  expect(await reviewerCorrections()).toMatchObject({ decided: 4, accepted: 2, corrected: 1 });
  expect(await reviewerCorrections([])).toMatchObject({ decided: 0 });

  await run('t1', 3, [
    { campId: 'clay', status: 'ok', budget: { calls: 2, reported: 2, tokens: 900 } },
    { campId: 'paint', status: 'error', budget: { calls: 1, reported: 0, tokens: 0 } },
    { campId: 'solo', status: 'no_changes' },
    { campId: 'hike', status: 'ok', budget: { calls: 'bad', tokens: 5 } },
  ]);
  await run('t0', 20, [{ campId: 'clay', status: 'ok' }]);
  const cost = await extractionCost();
  expect(cost).toMatchObject({ modelSuccesses: 1, successes: 3, attempts: 2, calls: 3, reported: 2, tokens: 900 });
  expect((await outcomeMetrics(['denver'])).cost).toBeNull();
  expect((await outcomeMetrics(undefined)).cost).toMatchObject({ tokens: 900 });
});

it('scopes correction resolution and counts a dated camp once across reviewed reports', async () => {
  await seedListings();
  const db = getTestPool();
  await db.query(`INSERT INTO "CampReport"(id,"campId",type,description,status,"createdAt") VALUES
    ('a','paint','OTHER','x','REVIEWED',now()),('b','paint','OTHER','y','REVIEWED',now()),
    ('c','clay','OTHER','x','DISMISSED',now()),('d','solo','OTHER','x','PENDING',now()),
    ('e','hike','OTHER','x','REVIEWED',now()),('f','solo','OTHER','x','PENDING',now()-interval '40 days')`);
  await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate")
    VALUES ('paint','One',make_date($1,6,1),make_date($1,12,31))`, [SUMMER_YEAR]);
  expect(await reviewCoverage(['denver'])).toEqual({ reports: 4, closed: 3, reviewed: 1, dated: 1 });
  expect(await reviewCoverage([])).toEqual({ reports: 0, closed: 0, reviewed: 0, dated: 0 });
  await db.query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id='paint'`);
  expect(await reviewCoverage()).toEqual({ reports: 5, closed: 4, reviewed: 2, dated: 0 });
});
