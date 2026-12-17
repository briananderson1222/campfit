import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL, NAMED_CAMP_SQL } from '@/lib/public-camp';
import { WEBSITE_SQL } from './crawl-queue';
import { lockCampClaims } from './unreviewed-change';
import { refreshCampVerificationCacheOnLockedClient } from './verification-authority';
import { parseDomain } from './onboarding-validation';
import { writeChangeLogs, writeProviderChangeLogs } from './changelog-repository';

export class DirectoryConflict extends Error {}
type Kind = 'camp' | 'provider';
type Command = {
  kind: Kind;
  id: string;
  version: string;
  action: 'merge' | 'publish' | 'hold' | 'decline';
  target?: string;
  targetVersion?: string;
  reason: string;
};
type Entry = {
  id: string;
  community: string;
  name: string;
  url: string;
  version: string;
  active: boolean;
  ready: boolean;
  draft: boolean;
  merged: string | null;
  archived: boolean;
};

async function log(
  client: PoolClient,
  kind: Kind,
  id: string,
  actor: string,
  fieldName: string,
  oldValue: unknown,
  newValue: unknown,
) {
  const change = { fieldName, oldValue, newValue, changedBy: actor, changeType: 'UPDATE' as const };
  if (kind === 'camp') await writeChangeLogs([{ ...change, proposalId: null, campId: id }], client);
  else await writeProviderChangeLogs([{ ...change, providerId: id }], client);
}

async function lockRecords(client: PoolClient, kind: Kind, ids: string[], scope?: string[]) {
  const camp = kind === 'camp';
  const table = camp ? 'Camp' : 'Provider';
  if (camp) for (const id of [...ids].sort()) await lockCampClaims(client, id);
  const { rows } = await client.query<Entry>(
    `
    SELECT c.id, c.name, c."communitySlug" community, c."websiteUrl" url, c.xmin::text version,
      c."mergedIntoId" merged, c."archivedAt" IS NOT NULL archived,
      (${camp ? ACTIVE_CAMP_SQL : 'c."archivedAt" IS NULL'}) active,
      ${camp ? `c."directoryStatus"='DRAFT' draft, (${NAMED_CAMP_SQL} AND ${WEBSITE_SQL} AND trim(c.city) <> '') ready` : 'false draft, true ready'}
    FROM "${table}" c WHERE c.id=ANY($1::text[]) AND ($2::text[] IS NULL OR c."communitySlug"=ANY($2))
    ORDER BY c.id FOR UPDATE`,
    [ids, scope ?? null],
  );
  if (rows.length !== ids.length || rows.some((row) => row.community !== rows[0].community)) {
    throw new DirectoryConflict('Choose records in the same community.');
  }
  return rows;
}

async function moveReferences(client: PoolClient, kind: Kind, source: string, target: string, undo: boolean) {
  // Store the origin on each moved row. A later restore never takes new saves
  // or newly attached programs away from the surviving record.
  if (kind === 'camp') {
    if (
      !undo &&
      (await client.query(`SELECT 1 FROM "CampChangeProposal" WHERE "campId"=ANY($1::text[]) AND status='PENDING'`, [
        [source, target],
      ])).rowCount
    ) {
      throw new DirectoryConflict('Resolve pending reviews on both listings before merging.');
    }
    // Sessions follow the families who saved them. The same session on both
    // listings needs a staff decision about which one to keep.
    const [from, to] = undo ? [target, source] : [source, target];
    const {
      rows: [same],
    } = await client.query<{ label: string }>(
      `SELECT a.label FROM "CampSchedule" a JOIN "CampSchedule" b ON b."campId"=$2 AND b."archivedAt" IS NULL
        AND lower(trim(b.label))=lower(trim(a.label)) AND b."startDate"=a."startDate" AND b."endDate"=a."endDate"
      WHERE a."campId"=$1 AND a."archivedAt" IS NULL
        AND CASE WHEN $3::text IS NULL THEN a."endDate" >= CURRENT_DATE ELSE a."mergedFromCampId"=$3 END LIMIT 1`,
      [from, to, undo ? source : null],
    );
    if (same)
      throw new DirectoryConflict(`Both listings have the session “${same.label}” on the same dates. Remove one first.`);
    const moved = await client.query<{ id: string }>(
      `UPDATE "CampSchedule" SET "campId"=$2, "mergedFromCampId"=$3
      WHERE "campId"=$1 AND ($4::text IS NULL OR "mergedFromCampId"=$4) AND ($4::text IS NOT NULL OR
        ("archivedAt" IS NULL AND "endDate" >= CURRENT_DATE)) RETURNING id`,
      undo ? [target, source, null, source] : [source, target, source, null],
    );
    if (moved.rowCount) {
      await client.query(
        `UPDATE "CampPricing" SET "campId"=$2, "mergedFromCampId"=$3
        WHERE "campId"=$1 AND "scheduleId"=ANY($4::text[])`,
        [from, to, undo ? null : source, moved.rows.map((row) => row.id)],
      );
      // The next crawl must read the page again for both listings, and
      // neither keeps a verified badge for a schedule it no longer has.
      await client.query(
        `UPDATE "Camp" SET "lastExtractedContentDigest"=NULL, "updatedAt"=now() WHERE id=ANY($1::text[])`,
        [[source, target]],
      );
      for (const id of [source, target].sort()) await refreshCampVerificationCacheOnLockedClient(client, id);
    }
    if (
      (
        await client.query(
          `SELECT 1 FROM "SavedCamp" s JOIN "SavedCamp" t USING ("userId")
      WHERE s."campId"=$1 AND t."campId"=$2`,
          [source, target],
        )
      ).rowCount
    ) {
      throw new DirectoryConflict('A family saved both camps. Resolve the overlapping saves before merging.');
    }
    await client.query(
      `UPDATE "SavedCamp" SET "campId"=$2, "mergedFromId"=$3
      WHERE "campId"=$1 AND ($4::text IS NULL OR "mergedFromId"=$4)`,
      undo ? [target, source, null, source] : [source, target, source, null],
    );
  } else {
    if (
      !undo &&
      (
        await client.query(
          `SELECT 1 FROM "ProviderChangeProposal" WHERE "providerId"=$1 AND status='PENDING'`,
          [source],
        )
      ).rowCount
    ) {
      throw new DirectoryConflict('Resolve the provider’s pending changes first.');
    }
    if (
      (
        await client.query(
          `SELECT 1 FROM "Camp" c JOIN "Provider" p ON c."providerId"=p.id
      WHERE p.id=ANY($1::text[]) AND c."communitySlug" <> p."communitySlug"`,
          [[source, target]],
        )
      ).rowCount
    ) {
      throw new DirectoryConflict('Check community assignments before moving camps.');
    }
    await client.query(
      `UPDATE "Camp" SET "providerId"=$2, "mergedFromProviderId"=$3, "updatedAt"=now()
      WHERE "providerId"=$1 AND ($4::text IS NULL OR "mergedFromProviderId"=$4)`,
      undo ? [target, source, null, source] : [source, target, source, null],
    );
  }
}

// Caller has locked the camp and checked scope, version and publication state.
export async function holdPublishedCamp(client: PoolClient, id: string, actor: string, reason: string) {
  await client.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT',"updatedAt"=now() WHERE id=$1`, [id]);
  await log(client, 'camp', id, actor, 'Directory', 'Published', {action:'hold',reason});
}

export async function directoryDecision(cmd: Command, actor: string, scope?: string[]) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { kind, id, target, action, reason } = cmd;
    const table = kind === 'camp' ? 'Camp' : 'Provider';
    const rows = await lockRecords(client, kind, action === 'merge' && target ? [id, target] : [id], scope);
    const source = rows.find((row) => row.id === id)!;
    if (!source.active || source.version !== cmd.version)
      throw new DirectoryConflict('This record changed. Refresh and review it again.');
    if (action === 'merge') {
      const keep = rows.find((row) => row.id === target);
      if (
        !keep ||
        !keep.active ||
        keep.draft ||
        !keep.ready ||
        keep.version !== cmd.targetVersion ||
        !parseDomain(source.url) ||
        parseDomain(source.url) !== parseDomain(keep.url)
      ) {
        throw new DirectoryConflict(
          'Choose an active record on the same provider website and refresh before merging.',
        );
      }
      if ((await client.query(`SELECT 1 FROM "${table}" WHERE "mergedIntoId"=$1`, [id])).rowCount) {
        throw new DirectoryConflict('This record already has redirects. Keep it as the primary record.');
      }
      await moveReferences(client, kind, id, keep.id, false);
      await client.query(
        `UPDATE "${table}" SET "mergedIntoId"=$2, "archivedAt"=now(), "archivedBy"=$3,
        "archiveReason"=$4, "updatedAt"=now() WHERE id=$1`,
        [id, keep.id, actor, reason],
      );
      await log(client, kind, id, actor, 'Merged into', null, { id: keep.id, name: keep.name, reason });
      await log(client, kind, keep.id, actor, 'Merged from', null, { id, name: source.name, reason });
    } else {
      if (kind !== 'camp' || (action === 'hold') === source.draft)
        throw new DirectoryConflict('Check the current publication state.');
      if (action === 'publish' && !source.ready)
        throw new DirectoryConflict('Add a valid name, website and city in Camp Data first.');
      if (action === 'hold') {
        await holdPublishedCamp(client, id, actor, reason);
      } else if (action === 'decline') {
        await client.query(
          `UPDATE "Camp" SET "archivedAt"=now(),"archivedBy"=$2,"archiveReason"=$3,"updatedAt"=now() WHERE id=$1`,
          [id, actor, reason],
        );
      } else {
        await client.query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED',"updatedAt"=now() WHERE id=$1`, [id]);
      }
      if (action !== 'hold') await log(client, kind, id, actor, 'Directory', source.draft ? 'Draft' : 'Published', {
        action,
        reason,
      });
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function changeArchive(
  kind: Kind,
  id: string,
  actor: string,
  archive: boolean,
  reason?: string,
) {
  const client = await getPool().connect();
  const table = kind === 'camp' ? 'Camp' : 'Provider';
  try {
    await client.query('BEGIN');
    // Restoring a merged camp returns its sessions, which changes both
    // listings. Take both claim locks in the usual order before reading.
    const {
      rows: [prior],
    } = await client.query<{ merged: string | null }>(
      `SELECT "mergedIntoId" merged FROM "${table}" WHERE id=$1`,
      [id],
    );
    const kept = kind === 'camp' && !archive ? prior?.merged : null;
    const rows = await lockRecords(client, kind, kept ? [id, kept] : [id]);
    const row = rows.find((entry) => entry.id === id)!;
    if (kept && row.merged !== kept) throw new DirectoryConflict('This record changed. Refresh and review it again.');
    if (row.archived !== archive) {
      if (row.merged && !archive) {
        await moveReferences(client, kind, id, row.merged, true);
        await log(client, kind, row.merged, actor, 'Merge reversed', id, null);
      }
      await client.query(
        `UPDATE "${table}" SET "archivedAt"=CASE WHEN $2 THEN now() END,
        "archivedBy"=$3,"archiveReason"=$4,"mergedIntoId"=null,"updatedAt"=now() WHERE id=$1`,
        [id, archive, actor, archive ? (reason ?? null) : null],
      );
      await log(client, kind, id, actor, archive ? 'Archived' : 'Restored', row.merged, reason ?? null);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
