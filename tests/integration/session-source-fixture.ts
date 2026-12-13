import { createHash } from 'node:crypto';
import { getTestPool } from './test-db';

export async function seedSessionSource() {
  const db = getTestPool();
  await db.query(`
    INSERT INTO "Camp" (id,slug,name,"communitySlug","campType",category,"websiteUrl")
    VALUES ('source-camp','source-camp','Blue Ridge Test Camp','denver','SLEEPAWAY','NATURE','https://example.test');
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate")
    VALUES ('source-session','source-camp','Trip','2098-06-01','2098-06-10');
    INSERT INTO "SurfaceClaimDefinition" (id,"subjectType","subjectId","fieldOrBehavior","claimType")
    VALUES ('session.source-session.dates','session','source-session','dates','dates');
  `);
  const hash = createHash('sha256').update(JSON.stringify(['Trip','2098-06-01','2098-06-10',null,null])).digest('hex');
  await db.query(`
    INSERT INTO "SurfaceEvidence" (id,"claimId","evidenceType",method,"sourceRef","observedAt","collectedBy","integrityRef",metadata,"excerptOrSummary")
    VALUES ('observation','session.source-session.dates','crawl_observation','observation','https://example.test/one',now(),'assistant',$1,$2,'Waitlist')
  `, ['sha256:' + 'a'.repeat(64), { valueSha256: hash, season: 2098, reviewKind: 'ai-source-review' }]);
  await db.query(`
    INSERT INTO "SurfaceVerificationEvent" ("claimId",status,type,actor,method,"evidenceIds")
    VALUES ('session.source-session.dates','proposed','verification','assistant','observation',ARRAY['observation'])
  `);
}
