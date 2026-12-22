import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { canonicalTime, minutesOfCanonical } from '@/lib/ingestion/session-time';
import { clearApprovedPageFingerprints } from './camp-repository';
import { writeChangeLogs } from './changelog-repository';
import { DirectoryConflict } from './directory-actions';
import {
  lockCampForClaimWrites,
  nextClaimEventTime,
  withdrawEditedFields,
  withdrawVerification,
} from './unreviewed-change';
import {
  refreshCampVerificationCacheOnLockedClient,
  revokeArchivedSessionClaims,
} from './verification-authority';
import { sessionClaimId, VERIFIED_SESSION_ATTRIBUTES } from './verification-policy';

/**
 * Re-derive the cached verification after an edit that only withdrew claims.
 * The one refresh in this module (refresh only: nothing here records evidence),
 * shared by editSeason and applyLockedSessionTimes.
 */
async function refreshAfterEdit(client: PoolClient, campId: string) {
  await refreshCampVerificationCacheOnLockedClient(client, campId);
}

const SESSION_TIME_COLUMNS = ['startTime', 'endTime', 'earlyDropOff', 'latePickup'] as const;
type CareTimes = { earlyDropOff?: string | null; latePickup?: string | null };
export type SessionTimes = { startTime?: string; endTime?: string } & CareTimes;

/**
 * Staff-approved daily times for existing sessions (provider season updates,
 * lib/provider-season-repository.ts), inside the caller's transaction. The
 * caller holds lockCampForClaimWrites and has recorded the staff decision.
 *
 * Withdrawal only, like a manual edit: writes only the four time columns, as
 * canonical times, on current sessions of this camp; records no evidence;
 * withdraws each changed session's time claim and the camp's schedules
 * claim; then refreshes. The cache can stay or fall, never rise.
 */
export async function applyLockedSessionTimes(
  client: PoolClient,
  campId: string,
  sessions: { id: string; values: SessionTimes }[],
  opts: { actor: string; method: string; notes: string },
) {
  if (!sessions.length) return;
  for (const { id, values } of sessions) {
    const keys = Object.keys(values);
    if (!keys.length || keys.some((k) => !(SESSION_TIME_COLUMNS as readonly string[]).includes(k)) ||
        Object.entries(values).some(([k, v]) =>
          v === null ? k !== 'earlyDropOff' && k !== 'latePickup' : typeof v !== 'string' || canonicalTime(v) !== v))
      throw new DirectoryConflict('Only canonical session times can be applied.');
    const { rows: [old] } = await client.query(
      `SELECT * FROM "CampSchedule" WHERE id=$1 AND "campId"=$2 AND "archivedAt" IS NULL FOR UPDATE`, [id, campId],
    );
    if (!old) throw new DirectoryConflict('This session changed. Refresh before applying.');
    const start = values.startTime ?? old.startTime;
    const end = values.endTime ?? old.endTime;
    if (start && end && canonicalTime(start) && canonicalTime(end) &&
        minutesOfCanonical(canonicalTime(start)!) >= minutesOfCanonical(canonicalTime(end)!))
      throw new DirectoryConflict('Daily times must be in order.');
    const { rows: [updated] } = await client.query(
      `UPDATE "CampSchedule" SET ${keys.map((k, i) => `"${k}"=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`,
      [id, ...keys.map((k) => values[k as keyof SessionTimes])],
    );
    await withdrawVerification(client, [sessionClaimId(id, 'time')], {
      ...opts, createdAt: (await nextClaimEventTime(client, campId)).toISOString(),
    });
    await writeChangeLogs([{
      campId, proposalId: null, oldValue: old, newValue: updated, fieldName: 'schedules', changeType: 'UPDATE', changedBy: opts.actor,
    }], client);
  }
  await withdrawEditedFields(client, campId, ['schedules'], opts);
  await clearApprovedPageFingerprints(client, campId, ['schedules']);
  await client.query('UPDATE "Camp" SET "updatedAt"=now() WHERE id=$1', [campId]);
  await refreshAfterEdit(client, campId);
}

/**
 * Set or clear before and after care on several of a camp's sessions at once.
 * Care must fall outside the regular day. Sessions that already match are left
 * alone, so they keep their verification.
 */
export async function editCareHours(campId: string, input: Record<string, unknown>, actor: string) {
  const chosen = input.sessions;
  if (!Array.isArray(chosen) || !chosen.length || chosen.length > 300 ||
      chosen.some((s) => typeof s?.id !== 'string' || typeof s?.version !== 'string'))
    throw new DirectoryConflict('Choose at least one session.');
  const time = (value: unknown) => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = canonicalTime(value);
    if (!parsed) throw new DirectoryConflict('Enter care times with AM or PM, or leave them blank.');
    return parsed;
  };
  const care = { earlyDropOff: time(input.earlyDropOff), latePickup: time(input.latePickup) };
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, campId);
    const { rows } = await client.query<{ id: string; version: string; startTime: string | null; endTime: string | null } & Required<CareTimes>>(
      `SELECT s.id,s.xmin::text version,s."startTime",s."endTime",s."earlyDropOff",s."latePickup"
       FROM "CampSchedule" s JOIN "Camp" c ON c.id=s."campId"
       WHERE s."campId"=$1 AND s.id=ANY($2::text[]) AND s."archivedAt" IS NULL AND c."archivedAt" IS NULL FOR UPDATE OF s`,
      [campId, chosen.map((s) => s.id)],
    );
    const versions = new Map(chosen.map((s) => [s.id, s.version]));
    if (rows.length !== versions.size || rows.some((r) => versions.get(r.id) !== r.version))
      throw new DirectoryConflict('A session changed. Refresh before saving care hours.');
    const minutes = (value: string | null) => (value && canonicalTime(value) ? minutesOfCanonical(canonicalTime(value)!) : null);
    const [early, late] = [minutes(care.earlyDropOff), minutes(care.latePickup)];
    for (const row of rows) {
      const [start, end] = [minutes(row.startTime), minutes(row.endTime)];
      if ((early !== null && late !== null && early >= late) || (early !== null && start !== null && early >= start) ||
          (late !== null && end !== null && late <= end))
        throw new DirectoryConflict('Early drop-off must be before camp starts and late pickup after it ends.');
    }
    await applyLockedSessionTimes(
      client,
      campId,
      rows
        .filter((r) => r.earlyDropOff !== care.earlyDropOff || r.latePickup !== care.latePickup)
        .map((r) => ({ id: r.id, values: care })),
      { actor, method: 'manual-edit', notes: 'Care hours edited in Camp Data.' },
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function validDay(s: unknown): s is string {
  if (typeof s !== 'string' || !/^20\d{2}-\d\d-\d\d$/.test(s)) return false;
  const date = new Date(s);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === s;
}
function validate(input: Record<string, unknown>, schedule: boolean) {
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!label || label.length > 160) throw new DirectoryConflict('Enter a short label for this option.');
  if (!schedule) {
    const { unit, amount } = input;
    if (
      typeof unit !== 'string' ||
      !['PER_WEEK', 'PER_DAY', 'PER_SESSION', 'FLAT', 'PER_CAMP'].includes(unit) ||
      typeof amount !== 'string' ||
      !/^\d{1,8}(\.\d{1,2})?$/.test(amount)
    )
      throw new DirectoryConflict('Check the fee and its unit.');
    return { label, amount, unit };
  }
  const { startDate, endDate } = input;
  if (!validDay(startDate) || !validDay(endDate) || endDate < startDate)
    throw new DirectoryConflict('Check the first and last day.');
  const startTime = canonicalTime(input.startTime);
  const endTime = canonicalTime(input.endTime);
  if (
    (input.startTime || input.endTime) &&
    (!startTime || !endTime || minutesOfCanonical(startTime) >= minutesOfCanonical(endTime))
  ) {
    throw new DirectoryConflict('Enter both daily times with AM or PM, in order, or leave both blank.');
  }
  const [minGrade, maxGrade] = range(input.minGrade, input.maxGrade, -1, 12,
    'Choose both grades, lowest first, or leave both blank.');
  const [minAge, maxAge] = range(input.minAge, input.maxAge, 0, 25,
    'Enter both ages in whole years, youngest first, or leave both blank.');
  // A caller that does not send a range leaves the stored one alone.
  return {
    label, startDate, endDate, startTime, endTime,
    ...(input.minGrade !== undefined || input.maxGrade !== undefined ? { minGrade, maxGrade } : {}),
    ...(input.minAge !== undefined || input.maxAge !== undefined ? { minAge, maxAge } : {}),
  };
}

/** A whole-number range for one session, both ends or neither. Absent fields keep the stored values. */
function range(low: unknown, high: unknown, min: number, max: number, message: string): [number | null, number | null] {
  const read = (value: unknown) => {
    if (value === undefined || value === null || value === '') return null;
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d{1,2}$/.test(value.trim()) ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < min || n > max) throw new DirectoryConflict(message);
    return n;
  };
  const [a, b] = [read(low), read(high)];
  if ((a === null) !== (b === null) || (a !== null && b !== null && a > b)) throw new DirectoryConflict(message);
  return [a, b];
}

// Work on one row under the same locks as Survey. Hidden fee qualifiers,
// linked prices and unrelated sessions survive every edit.
export async function editSeason(campId: string, input: Record<string, unknown>, actor: string) {
  const { field, id, version, action } = input;
  const withdrawHours = field === 'schedules' && action === 'withdrawHours' && typeof input.hoursVersion === 'string';
  if (
    (field !== 'schedules' && field !== 'pricing') ||
    (action !== 'add' && action !== 'update' && action !== 'remove' && !withdrawHours) ||
    (action !== 'add' && (!id || typeof id !== 'string' || typeof version !== 'string'))
  ) {
    throw new DirectoryConflict('Select a session or fee to edit.');
  }
  const schedule = field === 'schedules';
  const table = schedule ? 'CampSchedule' : 'CampPricing';
  const values = action === 'remove' || withdrawHours ? null : validate(input, schedule);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await lockCampForClaimWrites(client, campId);
    if (
      !(await client.query(`SELECT id FROM "Camp" WHERE id=$1 AND "archivedAt" IS NULL FOR UPDATE`, [campId]))
        .rowCount
    ) {
      throw new DirectoryConflict('Restore the camp before changing its season.');
    }
    const old =
      action === 'add'
        ? null
        : (
            await client.query(
              `SELECT * FROM "${table}" WHERE "campId"=$1 AND id=$2
      AND xmin::text=$3 ${schedule ? 'AND "archivedAt" IS NULL' : ''} FOR UPDATE`,
              [campId, id, version],
            )
          ).rows[0];
    if (action !== 'add' && !old)
      throw new DirectoryConflict('This option changed. Refresh before editing it.');
    if (!schedule && values && input.scheduleId !== undefined) {
      const linked=input.scheduleId;
      if(typeof linked!=='string' || (linked && !(await client.query(
        'SELECT FROM "CampSchedule" WHERE "campId"=$1 AND id=$2 AND "archivedAt" IS NULL FOR UPDATE',
        [campId,linked],
      )).rowCount)) throw new DirectoryConflict('Choose a current session from this camp.');
      Object.assign(values,{scheduleId:linked||null});
    }
    if (withdrawHours) {
      const { rows: [note] } = await client.query(
        'DELETE FROM "SessionHours" WHERE session=$1 AND xmin::text=$2 RETURNING *',
        [id, input.hoursVersion],
      );
      if (!note) throw new DirectoryConflict('The hours note changed. Refresh and check the source again.');
      // The provider note is supplemental. Keep the session and its verification decisions intact.
      await writeChangeLogs([{
        campId, proposalId: null, changedBy: actor, fieldName: 'sessionHours',
        oldValue: note, newValue: null, changeType: 'UPDATE',
      }], client);
      await client.query('UPDATE "Camp" SET "updatedAt"=now() WHERE id=$1', [campId]);
      await client.query('COMMIT');
      return;
    }
    if (
      values &&
      'startDate' in values &&
      (
        await client.query(
          `SELECT 1 FROM "CampSchedule" WHERE "campId"=$1
      AND "archivedAt" IS NULL AND id<>$2 AND lower(trim(label))=lower($3) AND "startDate"=$4 AND "endDate"=$5`,
          [campId, old?.id ?? '', values.label, values.startDate, values.endDate],
        )
      ).rowCount
    ) {
      throw new DirectoryConflict('This session already exists. Give separate time slots distinct labels.');
    }
    let updated = null;
    if (values) {
      const keys = Object.keys(values).map((k) => '"' + k + '"');
      const params = keys.map((_, i) => '$' + (i + 2));
      const sql = old
        ? `UPDATE "${table}" SET (${keys})=(${params}) WHERE id=$1`
        : `INSERT INTO "${table}" ("campId",${keys}) VALUES ($1,${params})`;
      updated = (await client.query(sql + ' RETURNING *', [old?.id ?? campId, ...Object.values(values)]))
        .rows[0];
    } else if (schedule) {
      if ((await client.query('SELECT 1 FROM "CampPricing" WHERE "scheduleId"=$1', [id])).rowCount) {
        throw new DirectoryConflict('Remove this session’s linked fees first.');
      }
      await client.query('UPDATE "CampSchedule" SET "archivedAt"=now() WHERE id=$1', [id]);
      await revokeArchivedSessionClaims({
        client,
        orphaned: [old],
        actor,
        method: 'manual-edit',
        now: await nextClaimEventTime(client, campId),
      });
    } else {
      await client.query('DELETE FROM "CampPricing" WHERE id=$1', [id]);
    }
    const edit = { actor, method: 'manual-edit', notes: 'Season details edited in Camp Data.' };
    if (schedule && old && updated) {
      await withdrawVerification(
        client,
        VERIFIED_SESSION_ATTRIBUTES.map((key) => sessionClaimId(old.id, key)),
        { ...edit, createdAt: (await nextClaimEventTime(client, campId)).toISOString() },
      );
    }
    if (!schedule) {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM "CampSchedule" WHERE "campId"=$1 AND "archivedAt" IS NULL
          AND ($2::text IS NULL OR id=$2)`,
        [campId, old && updated && old.scheduleId!==updated.scheduleId ? null : old?.scheduleId ?? updated?.scheduleId ?? null],
      );
      await withdrawVerification(
        client,
        rows.map((row) => sessionClaimId(row.id, 'price-options')),
        { ...edit, createdAt: (await nextClaimEventTime(client, campId)).toISOString() },
      );
    }
    await withdrawEditedFields(client, campId, [field], edit);
    await clearApprovedPageFingerprints(client, campId, [field]);
    await client.query('UPDATE "Camp" SET "updatedAt"=now() WHERE id=$1', [campId]);
    await writeChangeLogs(
      [
        {
          campId,
          proposalId: null,
          oldValue: old,
          newValue: updated,
          fieldName: field,
          changeType: old ? 'UPDATE' : 'FIELD_POPULATED',
          changedBy: actor,
        },
      ],
      client,
    );
    await refreshAfterEdit(client, campId);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
