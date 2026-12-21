import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { availableCareDrafts, createCareDraft, preparedSessionDrafts, sessionDraftSources } from '@/lib/admin/aftercare-drafts';
import { onboardProviderCandidate } from '@/lib/ingestion/discovery/candidate-onboarding';

// Real data/sessions files through the staff path: approve the exact lead from
// the area's own program list, then create each prepared program draft.
const admin = { userId: 'staff', email: 'staff@example.test', isAdmin: true, isModerator: false, communities: [] };
const clear = () =>
  getTestPool().query('TRUNCATE "User","Camp","Provider","ProviderCandidate" CASCADE');
beforeAll(async () => {
  await assertTestDatabase();
  await clear();
});
afterEach(clear);
afterAll(closeTestPool);

const lead = (communitySlug: string, name: string, websiteUrl: string, sourceKey = communitySlug + '-camp-programs') =>
  getTestPool()
    .query<{ id: string }>(
      `INSERT INTO "ProviderCandidate"(name,"normalizedName","websiteUrl","communitySlug","sourceKey","sourceLabel","retrievedAt")
      VALUES ($1,lower($1),$2,$3,$4,'Sources',now()) RETURNING id`,
      [name, websiteUrl, communitySlug, sourceKey],
    )
    .then((r) => r.rows[0].id);

it.each(sessionDraftSources.map((s) => [s.communitySlug, s] as const))(
  '%s drafts stay private, unverified and source-bound, with every session and its price',
  async (communitySlug, source) => {
    const db = getTestPool();
    expect(source.errors).toEqual([]);
    // The provider with the most programs exercises several drafts in one area.
    const busiest = source.leads
      .map((l) => ({ ...l, drafts: source.drafts.filter((d) => d.provider === l.name && d.site === l.websiteUrl) }))
      .sort((a, b) => b.drafts.length - a.drafts.length)[0];
    expect(busiest.drafts.length).toBeGreaterThan(0);
    const candidate = await lead(communitySlug, busiest.name, busiest.websiteUrl);
    expect(preparedSessionDrafts({ communitySlug, sourceKey: communitySlug + '-camp-programs', ...busiest })).toBe(
      busiest.drafts.length,
    );
    expect(preparedSessionDrafts({ communitySlug, sourceKey: 'denver-camp-programs', ...busiest })).toBe(0);

    // Before approval nothing is offered or created.
    await db.query(
      `INSERT INTO "Provider"(id,slug,name,domain,"websiteUrl","communitySlug") VALUES ('early','early',$1,$2,$3,$4)`,
      [busiest.name, new URL(busiest.websiteUrl).hostname.replace(/^www\./, ''), busiest.websiteUrl, communitySlug],
    );
    const early = { id: 'early', name: busiest.name, websiteUrl: busiest.websiteUrl, communitySlug, domain: new URL(busiest.websiteUrl).hostname.replace(/^www\./, '') };
    expect(await availableCareDrafts(early)).toEqual([]);
    expect(await createCareDraft(admin, 'early', busiest.drafts[0].slug)).toBeNull();
    await db.query(`DELETE FROM "Provider" WHERE id='early'`);

    const { providerId } = await onboardProviderCandidate(candidate, { onboardedBy: admin.email, expectedCommunity: communitySlug }, db);
    const provider = (
      await db.query(`SELECT id,name,"websiteUrl","communitySlug",domain FROM "Provider" WHERE id=$1`, [providerId])
    ).rows[0];
    expect(await availableCareDrafts(provider)).toEqual(busiest.drafts);
    expect(await createCareDraft({ ...admin, isAdmin: false }, providerId, busiest.drafts[0].slug)).toBeNull();
    expect(await createCareDraft(admin, providerId, 'not-a-prepared-slug')).toBeNull();

    for (const draft of busiest.drafts) {
      const created = await Promise.all([
        createCareDraft(admin, providerId, draft.slug),
        createCareDraft(admin, providerId, draft.slug),
      ]);
      expect(created.filter(Boolean)).toHaveLength(1);
      const id = created.find(Boolean);
      const camp = (await db.query(`SELECT * FROM "Camp" WHERE id=$1`, [id])).rows[0];
      expect(camp).toMatchObject({
        slug: draft.slug,
        name: draft.name,
        providerId,
        communitySlug,
        city: draft.city,
        state: draft.state,
        zip: draft.zip ?? null,
        address: draft.address,
        campType: draft.campType,
        category: draft.category,
        description: draft.description,
        websiteUrl: draft.url,
        sourceUrl: draft.calendar,
        directoryStatus: 'DRAFT',
        dataConfidence: 'PLACEHOLDER',
        registrationStatus: 'UNKNOWN',
        lastVerifiedAt: null,
      });
      expect(camp.notes).toContain(new Date(draft.checkedOn).toLocaleDateString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
      }));
      const sessions = await db.query(
        `SELECT s.label,to_char(s."startDate",'YYYY-MM-DD') AS "startDate",to_char(s."endDate",'YYYY-MM-DD') AS "endDate",
          s."startTime",s."endTime",s."earlyDropOff",s."latePickup",s."minGrade",s."maxGrade",p.amount::float AS amount,p.unit,p.label AS "priceLabel"
        FROM "CampSchedule" s LEFT JOIN "CampPricing" p ON p."scheduleId"=s.id WHERE s."campId"=$1`,
        [id],
      );
      expect(sessions.rows).toHaveLength(draft.sessions.length);
      for (const s of draft.sessions)
        expect(sessions.rows).toContainEqual({
          label: s.label,
          startDate: s.startDate,
          endDate: s.endDate,
          startTime: s.startTime ?? null,
          endTime: s.endTime ?? null,
          earlyDropOff: s.earlyDropOff ?? null,
          latePickup: s.latePickup ?? null,
          minGrade: s.minGrade ?? null,
          maxGrade: s.maxGrade ?? null,
          amount: s.price?.amount ?? null,
          unit: s.price?.unit ?? null,
          priceLabel: s.price?.label ?? null,
        });
      // Every price is a session's own; none is camp-wide.
      expect((await db.query(`SELECT FROM "CampPricing" WHERE "campId"=$1 AND "scheduleId" IS NULL`, [id])).rowCount).toBe(0);
      const ages = (await db.query(`SELECT "minAge","maxAge","minGrade","maxGrade" FROM "CampAgeGroup" WHERE "campId"=$1`, [id])).rows;
      const stated = [draft.minAge, draft.maxAge, draft.minGrade, draft.maxGrade].some((n) => n !== undefined);
      expect(ages).toEqual(
        stated
          ? [{ minAge: draft.minAge ?? null, maxAge: draft.maxAge ?? null, minGrade: draft.minGrade ?? null, maxGrade: draft.maxGrade ?? null }]
          : [],
      );
    }
    expect(await availableCareDrafts(provider)).toEqual([]);

    // An archived draft still blocks creating it again.
    await db.query(`UPDATE "Camp" SET "archivedAt"=now()`);
    expect(await createCareDraft(admin, providerId, busiest.drafts[0].slug)).toBeNull();
  },
);

it('creates programs with 2027 dates pending as private drafts with no sessions or prices', async () => {
  const db = getTestPool();
  const pending = sessionDraftSources.flatMap((s) => s.drafts.filter((d) => d.datesPending));
  for (const draft of pending) {
    const candidate = await lead(draft.communitySlug, draft.provider, draft.site);
    const { providerId } = await onboardProviderCandidate(candidate, { onboardedBy: admin.email }, db);
    const id = await createCareDraft(admin, providerId, draft.slug);
    expect(id).toBeTruthy();
    const camp = (await db.query(`SELECT * FROM "Camp" WHERE id=$1`, [id])).rows[0];
    expect(camp).toMatchObject({ directoryStatus: 'DRAFT', dataConfidence: 'PLACEHOLDER', registrationStatus: 'UNKNOWN', lastVerifiedAt: null });
    expect(camp.notes).toContain('No 2027 dates published yet');
    expect((await db.query(`SELECT FROM "CampSchedule" WHERE "campId"=$1`, [id])).rowCount).toBe(0);
    expect((await db.query(`SELECT FROM "CampPricing" WHERE "campId"=$1`, [id])).rowCount).toBe(0);
    await clear();
  }
}, 30_000); // One full staff approval and database reset per pending program.

it('never offers pilot drafts to a provider approved from another area or source', async () => {
  const db = getTestPool();
  for (const source of sessionDraftSources) {
    const draft = source.drafts[0];
    if (!draft) continue;
    // Approved from the Denver list, or for another area: no drafts.
    for (const [community, key] of [
      [source.communitySlug, 'denver-camp-programs'],
      ['denver', 'denver-camp-programs'],
    ]) {
      const candidate = await lead(community, draft.provider, draft.site, key);
      const { providerId } = await onboardProviderCandidate(candidate, { onboardedBy: admin.email }, db);
      const provider = (await db.query(`SELECT id,name,"websiteUrl","communitySlug",domain FROM "Provider" WHERE id=$1`, [providerId])).rows[0];
      expect(await availableCareDrafts(provider)).toEqual([]);
      expect(await createCareDraft(admin, providerId, draft.slug)).toBeNull();
      await clear();
    }
  }
  expect((await db.query(`SELECT FROM "Camp"`)).rowCount).toBe(0);
});
