import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { createProvider } from '../lib/admin/provider-repository';
import { recordEvidenceOnLockedClient } from '../lib/admin/claim-store';
import { sessionClaimId } from '../lib/admin/verification-policy';
import { campfitSessionVocabulary as vocabulary } from '../lib/trust-vocabulary';
import { lockCampForClaimWrites, nextClaimEventTime } from '../lib/admin/unreviewed-change';
import { writeChangeLogs, writeProviderChangeLogs } from '../lib/admin/changelog-repository';
import { areaName } from '../lib/communities';
import data from './colorado-2027.json';
import frontRange from './front-range-2027.json';

const actor = 'campfit-ai-review-2027';
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hostname = (url: string) => new URL(url).hostname.replace(/^www\./, '');
// A provider can announce an opening day without specifying an hour.
type ReleaseRow = (typeof data.programs)[number];
type Program = { [Field in keyof ReleaseRow]: ReleaseRow[Field] };

async function publish(
  pool: Pool,
  db: PoolClient,
  program: Program,
  provider: string,
  details?: { address: string; registration: Program['source']; weekly: boolean },
) {
  const p = program;
  const {
    rows: [{ id }],
  } = await db.query(
    `INSERT INTO "Camp"
    (slug,name,description,"campType",category,"websiteUrl",city,state,"communitySlug","displayName",
     "providerId","organizationName","registrationOpenDate","registrationOpenTime","registrationStatus",
     "sourceType","sourceUrl","campTypes",categories,"directoryStatus",address)
    VALUES ($1,$2,$3,'SUMMER_DAY',$4::text::"CampCategory",$5,$6,'CO',$7,$8,$9,$10,$11,$12,$13,
      'SCRAPER',$5,ARRAY['SUMMER_DAY'],ARRAY[$4::text],'PUBLISHED',$14) RETURNING id`,
    [
      p.slug,
      p.name,
      p.description,
      p.category,
      p.source.url,
      p.city,
      p.area,
      areaName(p.area),
      provider,
      p.provider,
      p.opening,
      p.time,
      p.opening ? 'COMING_SOON' : 'OPEN',
      details?.address ?? '',
    ],
  );
  const label = p.grades
    ? 'Entering grades ' + (p.grades[0] || 'K') + '–' + p.grades[1] + (p.ages ? ', age ' + p.ages[0] + '+' : '')
    : 'Ages ' + p.ages!.join('–');
  await db.query(
    `INSERT INTO "CampAgeGroup" ("campId",label,"minAge","maxAge","minGrade","maxGrade")
    VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, label, ...(p.ages ?? [null, null]), ...(p.grades ?? [null, null])],
  );
  await lockCampForClaimWrites(db, id);
  const createdAt = (await nextClaimEventTime(db, id)).toISOString();
  for (const [title, first, last, start, end, price] of p.sessions) {
    const {
      rows: [{ sid }],
    } = await db.query(
      `INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id AS sid`,
      [id, title, first, last, start, end],
    );
    if (price !== null) await addRate(db, id, sid, String(title), String(first), Number(price), details?.weekly);
    const claimId = sessionClaimId(sid, 'dates');
    const valueSha256 = digest([title, first, last, start, end]);
    const source = p.source;
    const evidenceId = 'evidence.' + claimId + '.co27.' + source.sha.slice(0, 16) + '.' + valueSha256.slice(0, 16);
    await recordEvidenceOnLockedClient(pool, db, {
      claim: {
        id: claimId,
        subjectId: sid,
        subjectType: vocabulary.subjectType,
        facet: vocabulary.facet,
        fieldOrBehavior: 'dates',
        claimType: vocabulary.claimTypes.dates,
      },
      evidence: {
        claimId,
        id: evidenceId,
        evidenceType: 'crawl_observation',
        method: 'observation',
        collectedBy: actor,
        sourceRef: source.url,
        sourceLocator: title + ' / ' + first,
        excerptOrSummary: p.name + ' / ' + title + ' / ' + first + ' to ' + last,
        observedAt: source.at,
        integrityRef: 'sha256:' + source.sha,
        metadata: { reviewKind: 'ai-source-review', season: 2027, valueSha256, sources: [source] },
      },
      event: {
        claimId,
        id: 'event.' + evidenceId,
        status: 'proposed',
        type: 'verification',
        actor,
        method: 'ai_source_review_2027',
        createdAt,
        evidenceIds: [evidenceId],
        notes: 'Provider source checked by AI. Awaiting staff confirmation.',
      },
    });
  }
  await writeChangeLogs(
    [
      {
        campId: id,
        proposalId: null,
        fieldName: 'Directory',
        oldValue: null,
        newValue: {
          source: p.source,
          registration: p.opening ? (details?.registration ?? data.registration) : null,
          sessions: p.sessions.length,
          action: 'publish',
        },
        changeType: 'NEW_CAMP',
        changedBy: actor,
      },
    ],
    db,
  );
}

async function addRate(
  db: PoolClient,
  camp: string,
  session: string,
  title: string,
  first: string,
  amount: number,
  weekly = false,
) {
  await db.query(
    `INSERT INTO "CampPricing" ("campId","scheduleId",label,amount,unit)
    VALUES ($1,$2,$3,$4,$5)`,
    [camp, session, title.replace(/ \(ends .*$/, '') + ' · ' + first, amount, weekly ? 'PER_WEEK' : 'PER_SESSION'],
  );
}

// One transaction. Replays must never resurrect a staff deletion or overwrite a correction.
export async function applyColoradoRelease(pool: Pool, db: PoolClient) {
  await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  try {
    await db.query("SET LOCAL lock_timeout='5s'");
    const inserted = await db.query(
      `INSERT INTO "CatalogRelease"(name) VALUES ('2027-december-14') ON CONFLICT DO NOTHING`,
    );
    if (!inserted.rowCount) {
      await db.query('COMMIT');
      return;
    }
    let prices = 0,
      sessions = 0;
    for (const slug of new Set(data.tuition.map((r) => r[0]))) {
      const {
        rows: [camp],
      } = await db.query(
        `SELECT c.id FROM "Camp" c
        WHERE c.slug=$1 AND c."communitySlug"='boulder' AND c."directoryStatus"='PUBLISHED'
          AND c."websiteUrl"='https://www.colorado.edu/sciencediscovery/summer-hub'
          AND c."dataConfidence"='PLACEHOLDER' AND c."archivedAt" IS NULL AND c."lastVerifiedAt" IS NULL
          AND NOT EXISTS (SELECT FROM "CampPricing" WHERE "campId"=c.id)
          AND NOT EXISTS (SELECT FROM "CampChangeProposal" WHERE "campId"=c.id AND status='PENDING')
          AND NOT EXISTS (SELECT FROM "CampChangeLog" WHERE "campId"=c.id AND lower("fieldName")='pricing')
          AND NOT EXISTS (SELECT FROM "SurfaceClaimDefinition" d JOIN "SurfaceVerificationEvent" e ON e."claimId"=d.id
            WHERE (d."subjectId"=c.id OR d."subjectId" IN (SELECT id FROM "CampSchedule" WHERE "campId"=c.id))
              AND (d."fieldOrBehavior" IN ('pricing','price','price-options') OR e.status='verified'))
        FOR UPDATE`,
        [slug],
      );
      if (!camp) continue;
      await lockCampForClaimWrites(db, camp.id);
      const applied = [];
      for (const [, title, first, last, start, end, amount] of data.tuition.filter((r) => r[0] === slug)) {
        const { rows } = await db.query(
          `SELECT s.id FROM "CampSchedule" s WHERE "campId"=$1 AND label=$2
          AND "startDate"=$3 AND "endDate"=$4 AND "startTime" IS NOT DISTINCT FROM $5
          AND "endTime" IS NOT DISTINCT FROM $6 AND "archivedAt" IS NULL FOR UPDATE`,
          [camp.id, title, first, last, start, end],
        );
        if (rows.length !== 1) continue;
        await addRate(db, camp.id, rows[0].id, String(title), String(first), Number(amount));
        applied.push({ session: rows[0].id, amount });
      }
      prices += applied.length;
      if (applied.length)
        await writeChangeLogs(
          [
            {
              campId: camp.id,
              proposalId: null,
              fieldName: 'pricing',
              oldValue: null,
              newValue: { source: data.catalog, applied },
              changeType: 'FIELD_POPULATED',
              changedBy: actor,
            },
          ],
          db,
        );
    }
    const providers = new Map<string, string>();
    for (const p of data.programs) {
      const domain = hostname(p.source.url);
      if (
        (
          await db.query(
            `SELECT FROM "Camp" WHERE slug=$1 OR "websiteUrl"=$2 OR
        ("communitySlug"=$3 AND lower(name)=lower($4))`,
            [p.slug, p.source.url, p.area, p.name],
          )
        ).rowCount
      )
        continue;
      let provider = providers.get(domain);
      if (!provider) {
        if (
          (
            await db.query(
              `SELECT FROM "Provider" WHERE domain=$1 AND "communitySlug"=$2
          UNION ALL SELECT FROM "ProviderCandidate" WHERE domain=$1 AND "communitySlug"=$2`,
              [domain, p.area],
            )
          ).rowCount
        )
          continue;
        const row = await createProvider(
          { name: p.provider, websiteUrl: p.source.url, city: p.city, communitySlug: p.area },
          db,
        );
        providers.set(domain, row.id);
        provider = row.id;
        await writeProviderChangeLogs(
          [
            {
              providerId: provider,
              fieldName: 'Source',
              newValue: p.source,
              oldValue: null,
              changedBy: actor,
              changeType: 'UPDATE',
            },
          ],
          db,
        );
      }
      await publish(pool, db, p, provider);
      sessions += p.sessions.length;
    }
    for (const lead of data.leads)
      await db.query(
        `INSERT INTO "ProviderCandidate"
      (name,"normalizedName","websiteUrl",domain,city,"communitySlug","sourceKey","sourceLabel","retrievedAt","provenanceExcerpt")
      SELECT $1,lower($1),$2,$3,$4,$5,'co-2027-provider-review','2027 provider review',$6,$7
      WHERE NOT EXISTS (SELECT FROM "Provider" WHERE domain=$3 UNION ALL SELECT FROM "ProviderCandidate" WHERE domain=$3)`,
        [lead.name, lead.source.url, hostname(lead.source.url), lead.city, lead.area, lead.source.at, lead.note],
      );
    await db.query('COMMIT');
    console.log('Colorado 2027 release', { prices, sessions });
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

// Four different age bands share one official program page. Check for an
// existing source before inserting the group, not between its siblings.
export async function applyFrontRangeRelease(pool: Pool, db: PoolClient) {
  await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  try {
    await db.query("SET LOCAL lock_timeout='5s'");
    const inserted = await db.query(
      `INSERT INTO "CatalogRelease"(name) VALUES ('2027-front-range-bird-camps') ON CONFLICT DO NOTHING`,
    );
    if (!inserted.rowCount) {
      await db.query('COMMIT');
      return;
    }
    const { source, programs, leads } = frontRange;
    const name = 'Bird Conservancy of the Rockies';
    const exists = await db.query(
      `SELECT FROM "Provider" WHERE domain=$1 OR lower(name)=lower($2)
       UNION ALL SELECT FROM "ProviderCandidate" WHERE domain=$1 OR lower(name)=lower($2)
       UNION ALL SELECT FROM "Camp" WHERE "websiteUrl"=$3 OR slug=ANY($4::text[])
         OR lower(name)=ANY($5::text[])`,
      [
        hostname(source.url),
        name,
        source.url,
        programs.map((p) => p.slug),
        programs.map((p) => p.name.toLowerCase()),
      ],
    );
    if (!exists.rowCount) {
      const city = 'Brighton';
      const address = '14500 Lark Bunting Lane, Brighton, CO';
      const provider = await createProvider({ name, websiteUrl: source.url, city, communitySlug: 'denver' }, db);
      await writeProviderChangeLogs(
        [
          {
            providerId: provider.id,
            fieldName: 'Source',
            newValue: source,
            oldValue: null,
            changedBy: actor,
            changeType: 'UPDATE',
          },
        ],
        db,
      );
      for (const p of programs) {
        await publish(
          pool,
          db,
          {
            slug: p.slug,
            name: p.name,
            description: p.description,
            provider: name,
            source,
            city,
            area: 'denver',
            category: 'NATURE',
            grades: null,
            ages: p.ages,
            opening: '2027-01-04',
            time: null,
            sessions: [[p.name, p.first, p.last, '9:00 AM', '4:00 PM', p.weekly]],
          },
          provider.id,
          { address, registration: source, weekly: true },
        );
      }
    }
    let added = 0;
    for (const lead of leads) {
      const result = await db.query(
        `INSERT INTO "ProviderCandidate"
         (name,"normalizedName","websiteUrl",domain,city,"communitySlug","sourceKey","sourceLabel","retrievedAt","provenanceExcerpt")
         SELECT $1,lower($1),$2,$3,$4,'denver','front-range-2027','2027 camp research',$5,$6
         WHERE NOT EXISTS (SELECT FROM "Provider" WHERE domain=$3 OR lower(name)=lower($1)
           UNION ALL SELECT FROM "ProviderCandidate" WHERE domain=$3 OR lower(name)=lower($1)
           UNION ALL SELECT FROM "Camp" WHERE "websiteUrl"=$2)`,
        [lead.name, lead.source.url, hostname(lead.source.url), lead.city, lead.source.at, lead.note],
      );
      added += result.rowCount ?? 0;
    }
    await db.query('COMMIT');
    console.log('Front Range release', { programs: exists.rowCount ? 0 : programs.length, candidates: added });
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
