import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { CampChangeLog, ChangeType } from './types';

type BaseChangeLogEntry = {
  changedBy: string;
  fieldName: string;
  oldValue: unknown;
  newValue: unknown;
  changeType: ChangeType;
};

function serialize(value: unknown) {
  return value !== null && value !== undefined ? JSON.stringify(value) : null;
}

export async function writeChangeLogs(
  entries: ({
    campId: string;
    proposalId: string | null;
  } & BaseChangeLogEntry)[],
  client?: PoolClient,
): Promise<void> {
  if (entries.length === 0) return;
  const pool = client ?? getPool();
  for (const entry of entries) {
    await pool.query(
      `INSERT INTO "CampChangeLog" ("campId", "proposalId", "changedBy", "fieldName", "oldValue", "newValue", "changeType", "changedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())`,
      [
        entry.campId,
        entry.proposalId,
        entry.changedBy,
        entry.fieldName,
        serialize(entry.oldValue),
        serialize(entry.newValue),
        entry.changeType,
      ],
    );
  }
}

export async function writeProviderChangeLogs(
  entries: ({
    providerId: string;
  } & BaseChangeLogEntry)[],
  client?: PoolClient,
): Promise<void> {
  if (entries.length === 0) return;
  const pool = client ?? getPool();
  for (const entry of entries) {
    await pool.query(
      `INSERT INTO "ProviderChangeLog" ("providerId", "changedBy", "fieldName", "oldValue", "newValue", "changeType")
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        entry.providerId,
        entry.changedBy,
        entry.fieldName,
        serialize(entry.oldValue),
        serialize(entry.newValue),
        entry.changeType,
      ],
    );
  }
}

export async function writePersonChangeLogs(
  entries: ({
    personId: string;
  } & BaseChangeLogEntry)[],
): Promise<void> {
  if (entries.length === 0) return;
  const pool = getPool();
  for (const entry of entries) {
    await pool.query(
      `INSERT INTO "PersonChangeLog" ("personId", "changedBy", "fieldName", "oldValue", "newValue", "changeType")
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        entry.personId,
        entry.changedBy,
        entry.fieldName,
        serialize(entry.oldValue),
        serialize(entry.newValue),
        entry.changeType,
      ],
    );
  }
}

export async function getAppliedChanges(proposalId: string) {
  const { rows } = await getPool().query<{ fieldName: string; newValue: string | null; changedBy: string }>(
    `SELECT "fieldName", "newValue", "changedBy" FROM "CampChangeLog" WHERE "proposalId" = $1 ORDER BY "changedAt", "fieldName"`,
    [proposalId],
  );
  return rows.map((row) => {
    try {
      return { ...row, newValue: row.newValue === null ? null : JSON.parse(row.newValue) as unknown };
    } catch {
      // Older records may contain plain text.
      return row;
    }
  });
}

export async function getChangeLogs(campId: string, limit = 50): Promise<CampChangeLog[]> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT * FROM "CampChangeLog" WHERE "campId" = $1 ORDER BY "changedAt" DESC LIMIT $2`,
    [campId, limit]
  );
  return result.rows;
}

export async function getMostChangedFields(days = 30, limit = 10): Promise<{ field: string; count: number }[]> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT "fieldName" AS field, COUNT(*)::int AS count
     FROM "CampChangeLog"
     WHERE "changedAt" > now() - ($1 || ' days')::interval
     GROUP BY "fieldName"
     ORDER BY count DESC
     LIMIT $2`,
    [days, limit]
  );
  return result.rows;
}
