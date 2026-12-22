import type { AdminAccess } from './admin/access';
import { audienceHost } from './audience-settings';
import { getPool } from './db';
import { siteHost, visitorCountry } from './host';

export type AdSettings = { enabled: boolean; slot: string | null; version: number };

export async function adSettings(): Promise<AdSettings | null> {
  const { rows } = await getPool().query<AdSettings>('SELECT enabled,slot,version FROM "AdSettings" WHERE singleton');
  return rows[0] ?? null;
}

/**
 * Whether this request may be offered an ad, before the account check. Only
 * the live site, only visitors in the United States (elsewhere Google requires
 * a certified consent tool), and never with a privacy signal.
 */
export function adsAllowed(headers: Headers) {
  return (
    audienceHost(siteHost(headers)) &&
    visitorCountry(headers) === 'US' &&
    headers.get('dnt') !== '1' &&
    headers.get('sec-gpc') !== '1'
  );
}

/** Turn ads on or off. The version stops a stale tab from undoing a newer choice. */
export async function updateAds(admin: AdminAccess, form: FormData) {
  const version = form.get('version');
  const action = form.get('action');
  if (!admin.isAdmin || typeof version !== 'string' || !/^\d{1,9}$/.test(version)) return false;
  if (action !== 'on' && action !== 'off') return false;
  const slot = String(form.get('slot') ?? '').trim();
  if (action === 'on' && !/^\d{10}$/.test(slot)) return false;
  const { rowCount } = await getPool().query(
    `UPDATE "AdSettings" SET enabled=$1,slot=CASE WHEN $1 THEN $2 ELSE slot END,version=version+1,
      "changedBy"=$3,"changedAt"=now() WHERE singleton AND version=$4 AND enabled=NOT $1`,
    [action === 'on', slot || null, admin.userId, version],
  );
  return rowCount === 1;
}
