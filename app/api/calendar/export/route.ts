import { openingStart } from '@/lib/opening';
import { denverDate } from '@/lib/types';
import { safeExternalHref } from "@/lib/admin/safe-url";
import { directory } from '@/lib/communities';
import { calendarSessionTitle, exclusiveEndDate } from "@/lib/calendar-dates";
/**
 * GET /api/calendar/export — Export saved camps or just the private summer plan.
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

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const scope = new URL(request.url).searchParams.get('scope');
  const openings=scope==='openings';
  if (!openings && scope !== null && scope !== 'plan') return new Response('Unknown calendar', { status: 400 });
  const planned = scope === 'plan';
  const rows = await getSavedCampCalendarRows(user.id, planned);
  if (planned && !rows.some(camp => camp.schedules?.length)) {
    return new Response('Your summer plan has no upcoming sessions.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const baseUrl = directory.origin;
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CampFit//CampFit//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    openings ? "X-WR-CALNAME:CampFit Registration" : planned ? "X-WR-CALNAME:My CampFit Summer Plan" : "X-WR-CALNAME:My CampFit Camps",
    "X-WR-TIMEZONE:America/Denver",
  ];

  for (const camp of rows) {
    const schedules = camp.schedules || [];
    const website = safeExternalHref(camp.websiteUrl);
    const description = [
      camp.description?.slice(0, 200),
      `Details: ${baseUrl}/c/${camp.communitySlug}/camps/${camp.slug}`,
    ]
      .filter(Boolean)
      .join("\n");

    if(openings) {
      if(!camp.opening || camp.opening < denverDate()) continue;
      const start=openingStart(camp.opening,camp.clock??null);
      lines.push('BEGIN:VEVENT','UID:registration-'+escapeIcs(camp.id)+'@camp.fit',
        'DTSTAMP:'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'Z',start,
        'SUMMARY:'+escapeIcs('Registration opens · '+camp.name),
        'DESCRIPTION:'+escapeIcs('Confirm dates and availability with the provider.\n'+description),
        'TRANSP:TRANSPARENT','BEGIN:VALARM','ACTION:DISPLAY',start.includes('VALUE=DATE')?'TRIGGER:-PT12H':'TRIGGER:-PT30M',
        'DESCRIPTION:Check camp registration','END:VALARM','END:VEVENT');
      continue;
    }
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
        ...(website ? [`URL:${website}`] : []),
        "END:VEVENT"
      );
    }
  }

  if(openings && !lines.includes('BEGIN:VEVENT')) return new Response('No upcoming registration dates.',{status:404,headers:{'Cache-Control':'no-store'}});
  lines.push("END:VCALENDAR");
  const icsContent = lines.join("\r\n") + "\r\n";

  return new Response(icsContent, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": openings ? 'attachment; filename="campfit-registration.ics"' : planned ? 'attachment; filename="campfit-plan.ics"' : 'attachment; filename="my-campfit-camps.ics"',
      "Cache-Control": "no-store",
    },
  });
}
