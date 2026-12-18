import { getPool } from '@/lib/db';

export async function updateFlagStatus(flagId: string, status: string, resolvedBy: string) {
  const { rows } = await getPool().query(
    `UPDATE "ReviewFlag"
     SET status = $2::"ReviewFlagStatus",
         "resolvedBy" = CASE WHEN $2::"ReviewFlagStatus" = 'OPEN' THEN NULL ELSE $3 END,
         "resolvedAt" = CASE WHEN $2::"ReviewFlagStatus" = 'OPEN' THEN NULL ELSE now() END
     WHERE id = $1 AND (status = 'OPEN') <> ($2::"ReviewFlagStatus" = 'OPEN')
     RETURNING *`,
    [flagId, status, resolvedBy],
  );
  return rows[0];
}

export const flagsPerPage = 25;

export function entityHref(entityType: string, entityId: string) {
  const id = encodeURIComponent(entityId);
  if (entityType === 'CAMP') return '/admin/camps/' + id;
  if (entityType === 'PROVIDER') return '/admin/providers/' + id;
  if (entityType === 'PERSON') return '/admin/people/' + id;
  return null;
}

interface StaffFlag {
  id: string;
  entityId: string;
  entityType: 'CAMP' | 'PROVIDER' | 'PERSON';
  status: string;
  comment: string;
  createdAt: Date;
  name: string | null;
  community: string | null;
  url: string | null;
}

// Only an unscoped site admin can see people and orphaned flags.
const scopedFlags = `
  FROM "ReviewFlag" f
  LEFT JOIN "Camp" c ON f."entityType"='CAMP' AND c.id=f."entityId"
  LEFT JOIN "Provider" p ON f."entityType"='PROVIDER' AND p.id=f."entityId"
  LEFT JOIN "Person" person ON f."entityType"='PERSON' AND person.id=f."entityId"
  WHERE ($1::text[] IS NULL OR coalesce(c."communitySlug",p."communitySlug") = ANY($1))`;

export async function getOpenFlagCount(scope: string[] | undefined) {
  const result = await getPool().query<{ count: number }>(
    `SELECT count(*)::int AS count ${scopedFlags} AND f.status='OPEN'`,
    [scope ?? null],
  );
  return result.rows[0].count;
}

/**
 * One flag for a direct link, open or closed. Null when it is unknown or
 * outside the caller's communities, so the caller shows the normal list.
 */
export async function getStaffFlag(id: string, scope: string[] | undefined) {
  const { rows } = await getPool().query<StaffFlag>(
    `SELECT f.id, f."entityId", f."entityType", f.status, f.comment, f."createdAt",
      coalesce(c.name,p.name,person."fullName") AS name,
      coalesce(c."communitySlug",p."communitySlug") AS community,
      coalesce(c."websiteUrl",p."websiteUrl") AS url
    ${scopedFlags} AND f.id::text=$2`,
    [scope ?? null, id],
  );
  return rows[0] ?? null;
}

export async function getStaffFlags({
  scope,
  query = '',
  closed = false,
  page = 1,
}: {
  scope: string[] | undefined;
  query?: string;
  closed?: boolean;
  page?: number;
}) {
  const match =
    scopedFlags +
    `
    AND ($2::text = '' OR strpos(lower(concat_ws(' ',c.name,p.name,person."fullName",f.comment,
      c."communitySlug",p."communitySlug")), lower($2)) > 0)`;
  const args = [scope ?? null, query];
  const pool = getPool();
  const [counts, flags] = await Promise.all([
    pool.query<{ open: number; closed: number }>(
      `SELECT count(*) FILTER (WHERE f.status='OPEN')::int AS open,
        count(*) FILTER (WHERE f.status<>'OPEN')::int AS closed ${match}`,
      args,
    ),
    pool.query<StaffFlag>(
      `
      SELECT f.id, f."entityId", f."entityType", f.status, f.comment, f."createdAt",
        coalesce(c.name,p.name,person."fullName") AS name,
        coalesce(c."communitySlug",p."communitySlug") AS community,
        coalesce(c."websiteUrl",p."websiteUrl") AS url
      ${match} AND (f.status<>'OPEN') = $3
      ORDER BY coalesce(f."resolvedAt", f."createdAt") DESC, f.id
      LIMIT $4 OFFSET $5`,
      [...args, closed, flagsPerPage, (page - 1) * flagsPerPage],
    ),
  ]);
  return { ...counts.rows[0], flags: flags.rows };
}
