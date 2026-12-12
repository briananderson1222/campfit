import { assertTestDatabase, getTestPool } from '../integration/test-db';
export async function seed() {
  await assertTestDatabase();
  await getTestPool().query(`
    INSERT INTO "User" (id, email, name) VALUES
    ('admin','admin@campfit.test','Site Admin'),('moderator','moderator@campfit.test','Denver Moderator'),('parent','parent@campfit.test','Test Parent');
    INSERT INTO "CommunityModeratorAssignment" ("userId","communitySlug",role,"createdBy") VALUES ('moderator','denver','MODERATOR','admin');
    INSERT INTO "Provider" (id,slug,name,domain,"websiteUrl","communitySlug") VALUES
    ('arts','arts','Maple Arts','arts.example','https://arts.example','denver'),
    ('boulder','boulder','Boulder Nature','nature.example','https://nature.example','boulder');
    INSERT INTO "Camp" (id,slug,name,"providerId","websiteUrl","communitySlug","campType",category,"registrationStatus",city,description) VALUES
    ('clay','clay','Clay Explorers','arts','https://arts.example/clay','denver','SUMMER_DAY','ARTS','OPEN','Denver','Make pottery with friends.'),
    ('paint','paint','Watercolor Workshop','arts','https://arts.example/paint','denver','SUMMER_DAY','ARTS','OPEN','Denver','Paint outside.'),
    ('print','print','Printmaking','arts','https://arts.example/print','denver','SUMMER_DAY','ARTS','OPEN','Denver','Print your own designs.'),
    ('trees','trees','Forest School','boulder','https://nature.example/trees','boulder','SUMMER_DAY','OTHER','OPEN','Boulder','Tree identification.');
    UPDATE "Camp" SET notes = 'Private audit note', "registrationStatus"='CLOSED' WHERE id = 'print';
    INSERT INTO "CampAgeGroup" (id,"campId",label,"minAge","maxAge") VALUES ('kids','print','Ages 5-10',5,10);
    INSERT INTO "CampSchedule" (id,"campId",label,"startDate","endDate","archivedAt") VALUES
      ('week','print','Summer workshop','2027-06-08','2027-06-18',null),
      ('old','print','Retired session','2027-06-21','2027-06-25',now());
    INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges","overallConfidence","extractionModel",priority) VALUES
    ('clay-review','clay','https://arts.example/clay','{
      "registrationStatus":{"old":"OPEN","new":"WAITLIST","mode":"update","confidence":0.96,"excerpt":"Registration is waitlist only."},
      "description":{"old":"Make pottery with friends.","new":"Learn to build and glaze a bowl.","mode":"update","confidence":0.88,"excerpt":"Learn to build and glaze a bowl."},
      "registrationCloseDate":{"old":null,"new":"2027-05-10","mode":"update","confidence":0.88,"excerpt":"Registration closes May 10, 2027."}
    }',0.91,'fixture',5),
    ('shared-review','print','https://arts.example/print','{"city":{"old":"Denver","new":"Lakewood","mode":"update"},"description":{"old":"Print your own designs.","new":"Design a print.","mode":"update"}}',0.8,'fixture',1),
    ('paint-review','paint','https://arts.example/paint','{"city":{"old":"Denver","new":"Aurora","mode":"update","excerpt":"Studio in Aurora."}}',0.8,'fixture',2),
    ('trees-review','trees','https://nature.example/trees','{"description":{"old":"Tree identification.","new":"Tree and flower identification.","mode":"update","excerpt":"Tree and flower identification."}}',0.7,'fixture',1);
    INSERT INTO "ProviderChangeProposal" (id,"providerId","sourceUrl","proposedChanges") VALUES
    ('arts-review','arts','https://arts.example','{"address":{"old":null,"new":"123 Oak St","mode":"update","excerpt":"Our studio at 123 Oak St"},"city":{"old":null,"new":"Denver","mode":"update","excerpt":"Denver, Colorado"}}');
    INSERT INTO "CampReport" (id,"campId",description) VALUES ('dates','print','Registration now closes on May 20.');
    INSERT INTO "Person" (id,slug,"fullName") VALUES ('staff','staff','Alex Taylor');
    INSERT INTO "ReviewFlag" (id,"entityType","entityId",comment,"createdBy") VALUES ('check','CAMP','print','Check closing date','admin');
    INSERT INTO "FieldAttestation" (id,"entityType","entityId","fieldKey","approvedBy")
    VALUES ('legacy','PROVIDER','arts','address','admin');
    INSERT INTO "CrawlRun" (id,"campIds",status,"completedAt","totalCamps","errorCount") VALUES ('failed',ARRAY['paint'],'FAILED',now(),1,1);
    INSERT INTO "AggregatorSource" (id,name,url,"communitySlug") VALUES ('guide','Denver Guide','https://guide.example/summer','denver');
    INSERT INTO "ProviderCandidate" (id,name,"normalizedName","websiteUrl",domain,"sourceKey","sourceLabel","retrievedAt","aggregatorSourceId","communitySlug")
    VALUES ('music','Music Club','music club','https://music.example','music.example','guide','Denver Guide',now(),'guide','denver');
  `);
}
