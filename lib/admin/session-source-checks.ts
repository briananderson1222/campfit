import { createHash } from 'node:crypto';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';

export interface SessionSourceCheck {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  source: string;
  observed: string;
  summary: string;
}

// This queue is a shortcut to supporting pages, never a verification decision.
// Only a current observation for the exact saved session can appear.
export async function pendingSessionSourceChecks(scope: string[] | undefined, year: number) {
  const { rows } = await getPool().query<SessionSourceCheck & {
    camp: string; startTime: string | null; endTime: string | null; digest: string;
  }>(`
    SELECT c.id camp, ev.id, s.label, s."startDate"::text "startDate", s."endDate"::text "endDate",
           s."startTime", s."endTime", ev."sourceRef" AS source, ev."excerptOrSummary" AS summary,
           to_char(ev."observedAt" AT TIME ZONE 'America/Denver', 'YYYY-MM-DD') observed,
           ev.metadata->>'valueSha256' AS digest
    FROM "Camp" c JOIN "CampSchedule" s ON c.id=s."campId"
    CROSS JOIN LATERAL (
      SELECT status, actor, "claimId", "evidenceIds", type FROM "SurfaceVerificationEvent"
      WHERE "claimId"='session.' || s.id || '.dates'
      ORDER BY "createdAt" DESC, id DESC LIMIT 1
    ) latest
    JOIN "SurfaceEvidence" ev ON ev."claimId"=latest."claimId" AND ev.id=ANY(latest."evidenceIds")
    WHERE ($1::text[] IS NULL OR c."communitySlug"=ANY($1)) AND ${PUBLIC_CAMP_SQL}
      AND c."dataConfidence" <> 'VERIFIED' AND s."archivedAt" IS NULL
      AND s."endDate" >= greatest(CURRENT_DATE, make_date($2,1,1)) AND s."startDate" < make_date($2+1,1,1)
      AND latest.status='proposed' AND latest.type='verification' AND latest.actor=ev."collectedBy"
      AND ev."evidenceType"='crawl_observation' AND ev.method='observation'
      AND ev.metadata->>'reviewKind'='ai-source-review' AND ev.metadata->>'season'=$2::int::text
      AND ev."integrityRef" ~ '^sha256:[a-f0-9]{64}$'
    ORDER BY c.id, s."startDate", s.label, s.id
  `, [scope ?? null, year]);
  const grouped = new Map<string, SessionSourceCheck[]>();
  for (const { camp, startTime, endTime, digest, ...check } of rows) {
    const value = [check.label, check.startDate, check.endDate, startTime, endTime];
    if (createHash('sha256').update(JSON.stringify(value)).digest('hex') !== digest) continue;
    const entries = grouped.get(camp) ?? [];
    entries.push(check);
    grouped.set(camp, entries);
  }
  return grouped;
}
