import type { Pool } from 'pg';
import { denverDate, type Camp, type CampSchedule } from '@/lib/types';
import { sessionDigest } from '@/lib/session-date-checks';
import { campfitSessionVocabulary as vocabulary } from '@/lib/trust-vocabulary';
import type { HolidaySession } from '@/lib/ingestion/holiday-calendar';
import { CRAWLABLE_SQL, PENDING_SQL } from './crawl-queue';
import { clearApprovedPageFingerprints } from './camp-repository';
import { writeChangeLogs } from './changelog-repository';
import { recordEvidenceOnLockedClient } from './claim-store';
import { lockCampForClaimWrites, nextClaimEventTime, withdrawEditedFields } from './unreviewed-change';
import { refreshCampVerificationCacheOnLockedClient } from './verification-authority';
import { sessionClaimId } from './verification-policy';

const actor = 'campfit-provider-calendar';
type Listing = Pick<Camp, 'id' | 'communitySlug' | 'slug' | 'name' | 'city' | 'websiteUrl' | 'schedules'>;

/**
 * Bring a listing in line with the provider's own booking calendar: add the
 * half days it publishes that the listing lacks, and record for every listed
 * half day whether the calendar offered it when read.
 *
 * Runs only when the listing is exactly what the comparison read (same
 * sessions, no pending review, not staff verified) and the calendar only adds
 * to it. A changed or removed day is left for staff. Added sessions carry an
 * unconfirmed AI date check, never a verification.
 */
export async function syncHolidaySessions(
  pool: Pool,
  camp: Listing,
  sessions: readonly HolidaySession[],
  source: { url: string; hash: string; at: string },
): Promise<{ added: number } | null> {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await lockCampForClaimWrites(db, camp.id);
    const listed = camp.schedules.map((s) => [s.id, s.label, s.startDate, s.endDate, s.startTime, s.endTime]);
    const current = await db.query(
      `SELECT 1 FROM "Camp" c WHERE c.id=$1 AND c."communitySlug"=$2 AND c.slug=$3 AND c.name=$4 AND c.city=$5
        AND c."websiteUrl"=$6 AND c."dataConfidence" <> 'VERIFIED' AND ${CRAWLABLE_SQL} AND NOT ${PENDING_SQL}
        AND $7::jsonb = COALESCE((SELECT jsonb_agg(jsonb_build_array(s.id, s.label, s."startDate"::text, s."endDate"::text, s."startTime", s."endTime")
            ORDER BY s."startDate" ASC NULLS LAST, s.label ASC, s.id ASC)
          FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL), '[]'::jsonb)
        FOR UPDATE OF c`,
      [camp.id, camp.communitySlug, camp.slug, camp.name, camp.city, camp.websiteUrl, JSON.stringify(listed)],
    );
    if (current.rowCount !== 1) {
      await db.query('ROLLBACK');
      return null;
    }
    const today = denverDate();
    const key = (label: string, start: string) => JSON.stringify([label, start]);
    const ids = new Map(camp.schedules.map((s) => [key(s.label, s.startDate), s.id]));
    const added: CampSchedule[] = [];
    const at = (await nextClaimEventTime(db, camp.id)).toISOString();
    for (const row of sessions) {
      if (ids.has(key(row.key, row.start)) || row.start < today) continue;
      const {
        rows: [{ item }],
      } = await db.query<{ item: CampSchedule }>(
        `INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate","startTime","endTime")
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING to_jsonb("CampSchedule") AS item`,
        [camp.id, row.key, row.start, row.end, row.from, row.to],
      );
      const session = { ...item, startDate: row.start, endDate: row.end };
      added.push(session);
      ids.set(key(row.key, row.start), session.id);
      const claimId = sessionClaimId(session.id, 'dates');
      const evidenceId = 'evidence.' + claimId + '.calendar.' + source.hash.slice(0, 16);
      await recordEvidenceOnLockedClient(pool, db, {
        claim: {
          id: claimId,
          subjectId: session.id,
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
          sourceLocator: row.key + ' / ' + row.start,
          excerptOrSummary: camp.name + ' / ' + row.key + ' / ' + row.start,
          observedAt: source.at,
          integrityRef: 'sha256:' + source.hash,
          metadata: {
            reviewKind: 'ai-source-review',
            season: Number(row.start.slice(0, 4)),
            valueSha256: sessionDigest(session),
            sources: [source],
          },
        },
        event: {
          claimId,
          id: 'event.' + evidenceId,
          status: 'proposed',
          type: 'verification',
          actor,
          method: 'provider-calendar',
          createdAt: at,
          evidenceIds: [evidenceId],
          notes: 'Read from the provider booking calendar. Awaiting staff confirmation.',
        },
      });
    }
    if (added.length) {
      await writeChangeLogs(
        [
          {
            campId: camp.id,
            fieldName: 'schedules',
            oldValue: [],
            newValue: added,
            changedBy: actor,
            changeType: 'UPDATE',
            proposalId: null,
          },
        ],
        db,
      );
      await clearApprovedPageFingerprints(db, camp.id, ['schedules']);
      await withdrawEditedFields(db, camp.id, ['schedules'], {
        actor,
        method: 'provider-calendar',
        notes: 'Sessions added from the provider booking calendar. No staff attestation.',
      });
      await refreshCampVerificationCacheOnLockedClient(db, camp.id);
    }
    const status = sessions.flatMap((row) => {
      const id = ids.get(key(row.key, row.start));
      return id ? [{ session: id, bookable: row.bookable }] : [];
    });
    await db.query(
      `INSERT INTO "SessionBooking"(session,bookable,source,observed)
      SELECT s.session,s.bookable,$2,$3 FROM jsonb_to_recordset($1::jsonb) AS s(session text, bookable boolean)
      ON CONFLICT (session) DO UPDATE SET bookable=excluded.bookable, source=excluded.source, observed=excluded.observed`,
      [JSON.stringify(status), source.url, source.at],
    );
    await db.query(
      `UPDATE "Camp" SET "lastCrawlAttemptAt"=now(), "lastCrawledAt"=now(), "lastExtractedContentDigest"=NULL,
        "updatedAt"=CASE WHEN $2 THEN now() ELSE "updatedAt" END WHERE id=$1`,
      [camp.id, added.length > 0],
    );
    await db.query('COMMIT');
    return { added: added.length };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}
