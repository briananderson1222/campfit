import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { denverDate, type CampSchedule } from '@/lib/types';
import { sessionDigest } from '@/lib/session-date-checks';
import { campfitSessionVocabulary as vocabulary } from '@/lib/trust-vocabulary';
import { agreedDates, bookingPage, discoveryRoot, type DatePage } from '@/lib/ingestion/date-discovery';
import { refreshPlan, type RefreshRow } from './refresh-plan';
import { replacementUrl } from '@/lib/ingestion/date-recovery';
import { readSource, recoveryReads } from '@/lib/ingestion/read-methods';
import { updateLockedCampFields, clearApprovedPageFingerprints } from './camp-repository';
import { writeChangeLogs } from './changelog-repository';
import { recordEvidenceOnLockedClient } from './claim-store';
import { lockCampForClaimWrites, nextClaimEventTime, withdrawEditedFields } from './unreviewed-change';
import {
  refreshCampVerificationCacheOnLockedClient,
  revokeArchivedSessionClaims,
} from './verification-authority';
import { sessionClaimId } from './verification-policy';

const system = 'campfit-date-watch';
export class WatchConflict extends Error {}
async function locked<T>(
  id: string,
  token: string,
  areas: string[] | undefined,
  work: (db: PoolClient, row: RefreshRow) => Promise<T>,
) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await lockCampForClaimWrites(db, id);
    await db.query('SELECT id FROM "Camp" WHERE id=$1 FOR UPDATE', [id]);
    const [row] = await refreshPlan(areas, db, id);
    if (!row?.visible || row.watch.token !== token)
      throw new WatchConflict('This listing changed or is unavailable. Refresh the queue.');
    const result = await work(db, row);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function recordScheduleChange(
  db: PoolClient,
  id: string,
  actor: string,
  oldValue: unknown,
  newValue: unknown,
) {
  await writeChangeLogs(
    [
      {
        campId: id,
        fieldName: 'schedules',
        oldValue,
        newValue,
        changedBy: actor,
        changeType: 'UPDATE',
        proposalId: null,
      },
    ],
    db,
  );
  await clearApprovedPageFingerprints(db, id, ['schedules']);
  await withdrawEditedFields(db, id, ['schedules'], {
    actor,
    method: 'date-watch',
    notes: 'Session dates changed. No staff attestation.',
  });
  await db.query('UPDATE "Camp" SET "updatedAt"=now() WHERE id=$1', [id]);
  const cache = await refreshCampVerificationCacheOnLockedClient(db, id);
  if (cache.dataConfidence !== 'PLACEHOLDER')
    throw new WatchConflict('Check current verification before changing dates.');
}

async function canAdd(db: PoolClient, id: string) {
  const result = await db.query(
    `SELECT 1 FROM "Camp" c JOIN "Provider" p ON p.id=c."providerId"
    WHERE c.id=$1 AND c."dataConfidence"='PLACEHOLDER' AND c."campType"='SUMMER_DAY'
    AND c."registrationStatus" IN ('UNKNOWN','COMING_SOON','OPEN')
    AND (c."registrationCloseDate" IS NULL OR c."registrationCloseDate">=(now() AT TIME ZONE 'America/Denver')::date)
    AND NOT COALESCE(c."fieldSources" ? 'schedules',false)
    AND NOT EXISTS (SELECT FROM "CampReport" WHERE "campId"=c.id AND status='PENDING')
    AND NOT EXISTS (SELECT FROM "ReviewFlag" WHERE "entityId" IN (p.id,c.id) AND status='OPEN')
    AND NOT EXISTS (SELECT FROM "FieldAttestation" WHERE "entityId" IN (p.id,c.id))
    AND NOT EXISTS (SELECT FROM "CampSchedule" WHERE "campId"=c.id)
    AND NOT EXISTS (SELECT FROM "CampPricing" WHERE "campId"=c.id)
    AND NOT EXISTS (SELECT FROM "CampSourceDecision" WHERE camp=c.id)
    AND NOT EXISTS (SELECT FROM "CampChangeLog" WHERE "campId"=c.id AND "fieldName"='schedules')
    AND NOT EXISTS (SELECT FROM "CampChangeProposal" WHERE "campId"=c.id AND (status='PENDING' OR "proposedChanges" ? 'schedules'))
    AND NOT EXISTS (SELECT FROM "SurfaceClaimDefinition" d JOIN "SurfaceVerificationEvent" e ON d.id=e."claimId"
      WHERE d."subjectId" IN (c.id,p.id) AND e.status NOT IN ('unknown','proposed'))`,
    [id],
  );
  return result.rowCount === 1;
}

// The input to this writer is produced only by the guarded reader, never by
// the admin API. Bind it to the exact pre-fetch listing and policy revision.
export function recordDateCheck(selected: RefreshRow, pages: DatePage[]) {
  return locked(selected.id, selected.watch.token, undefined, async (db, row) => {
    const root = discoveryRoot(row.websiteUrl);
    if ((!row.watch.due && !row.watch.observeDue) || !root || root !== pages[0]?.url ||
        selected.watch.observeOnly !== row.watch.observeOnly)
      throw new WatchConflict('Date check no longer due.');
    // Method records steer later reads of this page only. Keep them only when
    // they describe this page and its current browser requirement.
    const [first, ...rest] = pages;
    const reads = first.readSource === readSource(root, row.watch.requiresRender) &&
      recoveryReads([{ at: new Date(), source: first.readSource, reads: first.reads }]).length === first.reads?.length;
    const { readSource: _source, reads: _reads, ...plain } = first;
    const checked = [reads ? first : plain, ...rest.map(({ readSource: _s, reads: _r, ...page }) => page)];
    const observations = row.watch.observeOnly || pages.some(p=>p.monitor) ? checked.map(page => ({...page, reviewOnly:true})) : checked;
    const dates = agreedDates(root, row.watch.booking, observations, Date.now());
    const added: CampSchedule[] = [];
    if (dates.length && !row.pending && !row.hold && (await canAdd(db, row.id))) {
      const at = (await nextClaimEventTime(db, row.id)).toISOString();
      for (const range of dates) {
        const [start, end] = range.split('/');
        const {
          rows: [session],
        } = await db.query(
          `INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate")
          VALUES ($1,$2,$3,$4) RETURNING to_jsonb("CampSchedule") AS item`,
          [row.id, row.name, start, end],
        );
        const item: CampSchedule = session.item;
        added.push(item);
        const claimId = sessionClaimId(item.id, 'dates'),
          evidenceId = 'evidence.' + claimId + '.corroborated';
        await recordEvidenceOnLockedClient(getPool(), db, {
          claim: {
            id: claimId,
            subjectId: item.id,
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
            collectedBy: system,
            sourceRef: root,
            sourceLocator: 'Event / ' + row.name,
            excerptOrSummary: range,
            observedAt: pages[0].at!,
            integrityRef: 'sha256:' + pages[0].hash,
            metadata: {
              reviewKind: 'corroborated-calendar',
              season: Number(start.slice(0, 4)),
              valueSha256: sessionDigest(item),
              sources: pages,
            },
          },
          event: {
            claimId,
            id: 'event.' + evidenceId,
            status: 'proposed',
            type: 'verification',
            actor: system,
            method: 'date-watch',
            createdAt: at,
            evidenceIds: [evidenceId],
            notes: 'Provider and approved booking calendar agree. Staff verification pending.',
          },
        });
      }
      await recordScheduleChange(db, row.id, system, [], added);
    }
    await db.query(
      `INSERT INTO "DateWatch"(camp,binding,actor,kind,booking,proof,added)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        row.id,
        row.watch.binding,
        system,
        added.length ? 'publish' : 'check',
        row.watch.booking,
        JSON.stringify(observations),
        added.length ? JSON.stringify(added) : null,
      ],
    );
    return added.length;
  });
}

async function undo(db: PoolClient, row: RefreshRow, actor: string) {
  if (row.watch.outcome !== 'publish' || row.pending)
    throw new WatchConflict('Review current changes before undoing.');
  const {
    rows: [record],
  } = await db.query(
    `SELECT added FROM "DateWatch" WHERE camp=$1 AND binding=$2 AND kind='publish' ORDER BY id DESC LIMIT 1`,
    [row.id, row.watch.binding],
  );
  // Take the session locks before checking dependent records. A family save
  // already in progress must be visible in the following statement.
  await db.query('SELECT id FROM "CampSchedule" WHERE "campId"=$1 FOR UPDATE', [row.id]);
  const { rows } = await db.query(
    `SELECT s.* FROM "CampSchedule" s WHERE s."campId"=$1 AND s."archivedAt" IS NULL
    AND to_jsonb(s) IN (SELECT value FROM jsonb_array_elements($2::jsonb))
    AND NOT EXISTS (SELECT FROM "CampPricing" WHERE "scheduleId"=s.id)
    AND NOT EXISTS (SELECT FROM "SessionHours" WHERE session=s.id)
    AND NOT EXISTS (SELECT FROM "SavedSession" WHERE session=s.id)
    AND NOT EXISTS (SELECT FROM "PlanSession" WHERE session=s.id)
    AND NOT EXISTS (SELECT FROM "FieldAttestation" WHERE "entityId" IN (s.id,s."campId"))
    AND NOT EXISTS (SELECT FROM "SurfaceClaimDefinition" d JOIN "SurfaceVerificationEvent" e ON d.id=e."claimId"
      WHERE d."subjectId" IN (s.id,s."campId") AND e.actor IS DISTINCT FROM $3)
    FOR UPDATE`,
    [row.id, JSON.stringify(record.added), system],
  );
  if (!rows.length || rows.length !== record.added.length)
    throw new WatchConflict('Sessions changed or are in use. Review them in the listing.');
  await db.query('UPDATE "CampSchedule" SET "archivedAt"=now() WHERE id=ANY($1::text[])', [
    rows.map((s) => s.id),
  ]);
  await revokeArchivedSessionClaims({
    client: db,
    orphaned: rows,
    actor,
    method: 'date-watch-undo',
    now: await nextClaimEventTime(db, row.id),
  });
  await recordScheduleChange(db, row.id, actor, record.added, []);
  await db.query(
    `INSERT INTO "DateWatch"(camp,binding,actor,kind) VALUES ($1,$2,$3,'undo'),($1,$2,$3,'policy')`,
    [row.id, row.watch.binding, actor],
  );
}

export function updateDateWatch(input: Record<string, unknown>, actor: string, areas?: string[]) {
  const { id, token, action, value } = input;
  if (
    typeof id !== 'string' ||
    !id ||
    typeof token !== 'string' ||
    !token ||
    typeof action !== 'string' ||
    !['undo', 'booking', 'revisit', 'review', 'replace'].includes(action)
  )
    throw new WatchConflict('Select a listing and action.');
  if (areas && action !== 'revisit' && action !== 'review')
    throw new WatchConflict('Only admins can change publication settings.');
  return locked(id, token, areas, async (db, row) => {
    if (action === 'undo') return undo(db, row, actor);
    if (row.dates) throw new WatchConflict('Dates are already listed.');
    if (action === 'replace') {
      const w = row.watch;
      const root = discoveryRoot(row.websiteUrl);
      if (
        !root ||
        typeof value !== 'string' ||
        w.outcome !== 'check' ||
        !w.proof[0]?.error || w.proof[0].reviewOnly ||
        w.hold ||
        w.booking ||
        w.revisit ||
        row.pending ||
        !w.proof
          .slice(1)
          .some(
            (page) =>
              replacementUrl(root, w.providerSite, page) === value &&
              Date.parse(page.at!) <= Date.now() &&
              Date.now() - Date.parse(page.at!) < 7 * 86400000,
          )
      )
        throw new WatchConflict(
          'Check the current provider and any outstanding reviews before changing the link.',
        );
      await updateLockedCampFields(db, row.id, [['websiteUrl', value]], actor);
      return;
    }
    if (action === 'review') {
      const w = row.watch;
      if (
        w.outcome !== 'check' ||
        !w.checkId ||
        !w.proof[0]?.error || w.proof[0].reviewOnly ||
        w.hold ||
        (w.reviewed ? value !== 'undo' : value !== 'no-dates')
      )
        throw new WatchConflict('Check the current provider page before recording a review.');
      // Bind a separate note to this failed observation. Never rewrite a
      // capture, advance the retry clock or grant any publishing authority.
      await db.query(
        `INSERT INTO "DateWatch"(camp,binding,actor,kind,revisit,booking,proof)
         VALUES ($1,$2,$3,'policy',$4,$5,$6)`,
        [
          id,
          w.binding,
          actor,
          w.revisit,
          w.booking,
          JSON.stringify([{ observation: w.checkId, result: value }]),
        ],
      );
      return;
    }
    let when = row.watch.revisit ? denverDate(row.watch.revisit) : null;
    let booking = row.watch.booking;
    if (action === 'revisit') {
      if (
        value !== null &&
        (typeof value !== 'string' ||
          !/^20\d\d-\d\d-\d\d$/.test(value) ||
          !Number.isFinite(Date.parse(value)) ||
          new Date(value).toISOString().slice(0, 10) !== value ||
          value <= denverDate())
      )
        throw new WatchConflict('Choose a future calendar date.');
      when = value;
    } else {
      if (
        value !== null &&
        (row.watch.observeOnly || row.watch.proof[0]?.reviewOnly || typeof value !== 'string' ||
          !bookingPage(value) ||
          !row.watch.proof.slice(1).some((p) => p.url === value && p.ref && !p.error && !p.replacement))
      )
        throw new WatchConflict('Select a booking page from the latest successful check.');
      booking = value;
    }
    await db.query(
      `INSERT INTO "DateWatch"(camp,binding,actor,kind,revisit,booking)
      VALUES ($1,$2,$3,'policy',($4::date+time '12:00') AT TIME ZONE 'America/Denver',$5)`,
      [id, row.watch.binding, actor, when, booking],
    );
  });
}
