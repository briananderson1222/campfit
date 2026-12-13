import { DATE_CHECK_JOIN, sessionDigest } from '../session-date-checks';
import { denverDate } from '../types';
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
    ${DATE_CHECK_JOIN}
    WHERE ($1::text[] IS NULL OR c."communitySlug"=ANY($1)) AND ${PUBLIC_CAMP_SQL}
      AND c."dataConfidence" <> 'VERIFIED' AND s."archivedAt" IS NULL
      AND COALESCE(s."endDate",s."startDate") >= greatest($3::date, make_date($2,1,1)) AND s."startDate" < make_date($2+1,1,1)
      AND ev.metadata->>'season'=$2::int::text
    ORDER BY c.id, s."startDate", s.label, s.id
  `, [scope ?? null, year, denverDate()]);
  const grouped = new Map<string, SessionSourceCheck[]>();
  for (const { camp, startTime, endTime, digest, ...check } of rows) {
    if (sessionDigest({ ...check, startTime, endTime }) !== digest) continue;
    const entries = grouped.get(camp) ?? [];
    entries.push(check);
    grouped.set(camp, entries);
  }
  return grouped;
}
