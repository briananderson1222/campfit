import { mappableAddress } from './venue';
import { type Camp, SUMMER_WEEKS, scheduledInWeek, type HoursGuide } from './types';
import { currentSessions, publicAddress, upcomingOpening } from './public-availability';
import { PUBLIC_CAMP_SQL, PUBLIC_NAME_SQL } from './public-camp';
import { getPool } from '@/lib/db';

type CalendarSchedule = { hoursGuide?: HoursGuide | null; id: string; startDate: string; endDate: string | null; startTime: string | null; endTime: string | null; label: string | null };
export type SavedCampCalendarRow = { opening?:string|null; clock?:string|null; id: string; communitySlug: string; slug: string; name: string; description: string | null; address: string | null; websiteUrl: string | null; schedules: CalendarSchedule[] | null };

export async function getSavedCampCalendarRows(authUserId: string, planned = false): Promise<SavedCampCalendarRow[]> {
  type CalendarRow = SavedCampCalendarRow & Pick<Camp, 'registrationStatus' | 'registrationOpenDate' | 'registrationCloseDate' | 'registrationOpenTime'>;
  const { rows } = await getPool().query<CalendarRow>(
    `SELECT
       c."registrationStatus", c."registrationOpenDate"::text AS "registrationOpenDate",
       c."registrationCloseDate"::text AS "registrationCloseDate", c."registrationOpenTime",
       c.id, c."communitySlug", c.slug, ${PUBLIC_NAME_SQL} AS name, c.description, c.address, c."websiteUrl",
       json_agg(
         json_build_object(
           'id', cs.id,
           'startDate', cs."startDate"::text,
           'endDate', cs."endDate"::text,
           'startTime', cs."startTime",
           'endTime', cs."endTime",
           'label', cs.label, 'hoursGuide', h.guidance
         ) ORDER BY cs."startDate"
       ) FILTER (WHERE cs.id IS NOT NULL) AS schedules
     FROM "SavedCamp" us
     JOIN "Camp" c ON c.id = us."campId"
     LEFT JOIN "CampSchedule" cs ON cs."campId" = c.id AND cs."archivedAt" IS NULL
     LEFT JOIN "SessionHours" h ON h.session=cs.id
     WHERE us."userId" = $1 AND ${PUBLIC_CAMP_SQL}
       AND (NOT $2::boolean OR EXISTS (
         SELECT FROM "SavedSession" pick WHERE pick.save=us.id AND pick.session=cs.id))
     GROUP BY c.id`,
    [authUserId, planned]
  );
  const now = new Date();
  return rows.map(row => ({ ...row, address: mappableAddress(publicAddress(row.address)) || null,
    opening: upcomingOpening(row, now), clock: row.registrationOpenTime, schedules: currentSessions(row.schedules ?? []).filter(s =>
    !planned || SUMMER_WEEKS.some(week => scheduledInWeek({schedules:[s]},week))) }));
}
