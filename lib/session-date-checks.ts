import { createHash } from 'node:crypto';
import { getPool } from './db';
import { denverDate, type Camp, type CampSchedule } from './types';
import { PUBLIC_CAMP_SQL } from './public-camp';

// Resolve the latest decision first. A later dispute or withdrawal supersedes
// the observation even if the old value still has the same fingerprint.
const evidenceJoin = `
  JOIN "SurfaceEvidence" ev ON ev."claimId"=latest."claimId" AND ev.id=ANY(latest."evidenceIds")
    AND latest.status='proposed' AND latest.type='verification' AND latest.actor=ev."collectedBy"
    AND ev."evidenceType"='crawl_observation' AND ev.method='observation'
    AND ev.metadata->>'reviewKind'='ai-source-review'
    AND ev."integrityRef" ~ '^sha256:[a-f0-9]{64}$'
    AND ev."observedAt" <= now()`;

export const DATE_CHECK_JOIN = `
  CROSS JOIN LATERAL (
    SELECT status, actor, "claimId", "evidenceIds", type FROM "SurfaceVerificationEvent"
    WHERE "claimId"='session.' || s.id || '.dates'
    ORDER BY "createdAt" DESC, id DESC LIMIT 1
  ) latest
  ${evidenceJoin}`;

export function sessionDigest(s: Pick<CampSchedule, 'label'|'startDate'|'endDate'|'startTime'|'endTime'>) {
  const value = [s.label, s.startDate, s.endDate, s.startTime, s.endTime];
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// Only return the observation day. Staff notes, evidence URLs and identities
// must never cross into the public page or AI feeds.
export async function publicDateChecks(camps: Camp[]): Promise<Map<string, string>> {
  const sessions = new Map(camps.flatMap(camp => camp.dataConfidence === 'VERIFIED'
    ? [] : camp.schedules.map(s => [s.id, s] as const)));
  const checks = new Map<string, string>();
  if (!sessions.size) return checks;
  // Filter the public sessions once, before looking up their latest decisions.
  const query = {
    text: `
      WITH eligible AS MATERIALIZED (
        SELECT s.id, to_char(s."startDate",'YYYY') AS season
        FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
        WHERE s.id=ANY($1::text[]) AND ${PUBLIC_CAMP_SQL} AND c."dataConfidence" <> 'VERIFIED'
          AND s."archivedAt" IS NULL AND COALESCE(s."endDate",s."startDate") >= $2::date
      ), latest AS MATERIALIZED (
        SELECT DISTINCT ON (e."claimId") s.id, s.season, e."claimId", e.actor, e.status, e.type, e."evidenceIds"
        FROM eligible s JOIN "SurfaceVerificationEvent" e ON e."claimId"='session.' || s.id || '.dates'
        ORDER BY e."claimId", e."createdAt" DESC, e.id DESC
      )
      SELECT latest.id, ev.metadata->>'valueSha256' AS digest,
        to_char(ev."observedAt" AT TIME ZONE 'America/Denver', 'YYYY-MM-DD') observed
      FROM latest
      ${evidenceJoin}
      WHERE ev.metadata->>'season'=latest.season
      ORDER BY ev."observedAt" ASC`,
    values: [[...sessions.keys()], denverDate()],
    query_timeout: 2000,
  };
  const { rows } = await getPool().query<{ id: string; digest: string; observed: string }>(query)
    .catch(() => {
      // A failed lookup can only remove date labels. Never infer a positive
      // check from an earlier result, or swallow errors loading camps.
      console.warn('Public session date checks unavailable');
      return { rows: [] };
    });
  for (const row of rows) {
    const session = sessions.get(row.id);
    if (session && sessionDigest(session) === row.digest) checks.set(row.id, row.observed);
  }
  return checks;
}
