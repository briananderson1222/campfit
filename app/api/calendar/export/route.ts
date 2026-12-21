import { mappableAddress } from '@/lib/venue';
import { openingStart } from '@/lib/opening';
import { safeExternalHref } from "@/lib/admin/safe-url";
import { communityTimeZone, directory } from '@/lib/communities';
import { calendarSessionTitle, exclusiveEndDate } from "@/lib/calendar-dates";
/**
 * GET /api/calendar/export — Export saved camps or just the private summer plan.
 * Requires auth session.
 */

import { createClient } from "@/lib/supabase/server";
import { getSavedCampCalendarRows } from "@/lib/calendar-repository";
import { civilToday, eventIcsLines, eventPhase } from "@/lib/registration-events";
import { registrationEventsRollout, registrationTimelineFor } from "@/lib/registration-events-repository";
import { prepViewer } from "@/lib/registration-prep-repository";
import { getSavedCamps } from "@/lib/save-repository";
import { formatCampDate } from "@/lib/date-format";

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
  // Reviewed registration dates replace the single opening per camp where their switch shows them.
  const timelines = openings && registrationEventsRollout().mode !== 'off'
    ? await registrationTimelineFor((await getSavedCamps(user.id)).map((saved) => saved.camp), () => prepViewer(user))
    : {};
  const stamp = new Date();
  const zones = new Set(rows.map((camp) => communityTimeZone(camp.communitySlug)));
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CampFit//CampFit//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    openings ? "X-WR-CALNAME:CampFit Registration" : planned ? "X-WR-CALNAME:My CampFit Summer Plan" : "X-WR-CALNAME:My CampFit Camps",
    // Events carry UTC times or whole days, so this only names the calendar's zone, and only when every camp shares it.
    ...(zones.size === 1 && !zones.has(null) ? [`X-WR-TIMEZONE:${[...zones][0]}`] : []),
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

    if (openings && timelines[camp.id]) {
      for (const event of timelines[camp.id].filter((e) => eventPhase(e, stamp) !== 'passed')) {
        lines.push(...eventIcsLines(event, {
          campName: camp.name, detailsUrl: `${baseUrl}/c/${camp.communitySlug}/camps/${camp.slug}`, stamp,
          snapshotDay: formatCampDate(stamp, { month: 'short', day: 'numeric', year: 'numeric' }),
        }));
      }
      continue;
    }
    if(openings) {
      const zone = communityTimeZone(camp.communitySlug);
      if(!camp.opening || camp.opening < civilToday(zone ?? 'America/Denver', stamp)) continue;
      const start=openingStart(camp.opening,camp.clock??null,zone);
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
        ...(mappableAddress(camp.address) ? [`LOCATION:${escapeIcs(mappableAddress(camp.address))}`] : []),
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
