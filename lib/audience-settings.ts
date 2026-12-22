import type { AdminAccess } from './admin/access';
import { getPool } from './db';
import { isProduction } from './host';

export type Destination = { stream: string | null; version: number };

// Preview deployments can share the production database. Never let one change the destination.
export function audienceHost(host: string | null) {
  return process.env.CAMPFIT_BROWSER_AUDIT === '1'
    ? host === '127.0.0.1:3198'
    : host === 'camp.fit' && isProduction();
}

export async function destination(): Promise<Destination | null> {
  const result = await getPool().query<Destination>(
    'SELECT stream,version FROM "AudienceSettings" WHERE singleton',
  );
  return result.rows[0] ?? null;
}

export async function updateDestination(admin: AdminAccess, form: FormData) {
  const version = form.get('version');
  if (!admin.isAdmin || typeof version !== 'string' || !/^\d{1,9}$/.test(version)) return false;
  const disconnect = form.get('action') === 'disconnect';
  const stream = String(form.get('stream') ?? '')
    .trim()
    .toUpperCase();
  if (
    form.get('confirm') !== 'on' ||
    (!disconnect && (form.get('action') !== 'connect' || !/^G-[A-Z0-9]{10}$/.test(stream)))
  )
    return false;
  const result = await getPool().query(
    `UPDATE "AudienceSettings" SET stream=$1,version=version+1,"changedBy"=$2,"changedAt"=now()
    WHERE singleton AND version=$3 AND (stream IS NULL) = $4`,
    [disconnect ? null : stream, admin.userId, version, !disconnect],
  );
  return result.rowCount === 1;
}
