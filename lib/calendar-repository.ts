import { currentSessions } from './public-availability';
import { PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
import { getPool } from '@/lib/db';

type CalendarSchedule = { id: string; startDate: string; endDate: string | null; startTime: string | null; endTime: string | null; label: string | null };
export type SavedCampCalendarRow = { id: string; communitySlug: string; slug: string; name: string; description: string | null; address: string | null; websiteUrl: string | null; schedules: CalendarSchedule[] | null };

export async function getSavedCampCalendarRows(authUserId: string): Promise<SavedCampCalendarRow[]> {
  const { rows } = await getPool().query<SavedCampCalendarRow>(
    `SELECT
       c.id, c."communitySlug", c.slug, ${PUBLIC_NAME_SQL} AS name, c.description, c.address, c."websiteUrl",
       json_agg(
         json_build_object(
           'id', cs.id,
           'startDate', cs."startDate"::text,
           'endDate', cs."endDate"::text,
           'startTime', cs."startTime",
           'endTime', cs."endTime",
           'label', cs.label
         ) ORDER BY cs."startDate"
       ) FILTER (WHERE cs.id IS NOT NULL) AS schedules
     FROM "SavedCamp" us
     JOIN "Camp" c ON c.id = us."campId"
     LEFT JOIN "CampSchedule" cs ON cs."campId" = c.id AND cs."archivedAt" IS NULL
     WHERE us."userId" = $1 AND ${PUBLIC_CAMP_SQL}
     GROUP BY c.id`,
    [authUserId]
  );
  return rows.map(row => ({ ...row, schedules: currentSessions(row.schedules ?? []) }));
}
