import { directory } from '@/lib/communities';
import { calendarSessionTitle, exclusiveEndDate } from "@/lib/calendar-dates";
/**
 * GET /api/calendar/export — Export all saved camps as a single .ics calendar.
 * Requires auth session.
 */

import { createClient } from "@/lib/supabase/server";
import { getSavedCampCalendarRows } from "@/lib/calendar-repository";

function escapeIcs(str: string) {
  return str.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
}

function toIcsDate(dateStr: string): string {
  return dateStr.replace(/-/g, "");
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Get all saved camps with schedules for this user
  const rows = await getSavedCampCalendarRows(user.id);

  const baseUrl = directory.origin;
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CampFit//CampFit//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:My CampFit Camps",
    "X-WR-TIMEZONE:America/Denver",
  ];

  for (const camp of rows) {
    const schedules = camp.schedules || [];
    const description = [
      camp.description?.slice(0, 200),
      `Details: ${baseUrl}/c/${camp.communitySlug}/camps/${camp.slug}`,
    ]
      .filter(Boolean)
      .join("\n");

    if (schedules.length === 0) continue;

    for (const s of schedules) {
      if (!s.startDate) continue;
      lines.push(
        "BEGIN:VEVENT",
        `UID:campfit-${camp.id}-${s.id}@camp-scout-pied.vercel.app`,
        `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").split(".")[0]}Z`,
        `DTSTART;VALUE=DATE:${toIcsDate(s.startDate)}`,
        `DTEND;VALUE=DATE:${exclusiveEndDate(s.startDate, s.endDate)}`,
        `SUMMARY:${escapeIcs(calendarSessionTitle(camp.name, s))}`,
        `DESCRIPTION:${escapeIcs(description)}`,
        ...(camp.address ? [`LOCATION:${escapeIcs(camp.address)}`] : []),
        ...(camp.websiteUrl ? [`URL:${camp.websiteUrl}`] : []),
        "END:VEVENT"
      );
    }
  }

  lines.push("END:VCALENDAR");
  const icsContent = lines.join("\r\n") + "\r\n";

  return new Response(icsContent, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="my-campfit-camps.ics"',
      "Cache-Control": "no-store",
    },
  });
}
