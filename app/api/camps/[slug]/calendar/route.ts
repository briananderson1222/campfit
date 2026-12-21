import { mappableAddress } from '@/lib/venue';
import { communityTimeZone, directory } from '@/lib/communities';
import { calendarSessionTitle, exclusiveEndDate } from "@/lib/calendar-dates";
/**
 * GET /api/camps/[slug]/calendar — Download .ics file for a camp.
 * Returns all sessions as VEVENT entries.
 */

export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getCampBySlug } from "@/lib/camp-repository";

function escapeIcs(str: string) {
  return str.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
}

function toIcsDate(dateStr: string): string {
  // dateStr is "YYYY-MM-DD"
  return dateStr.replace(/-/g, "");
}

function buildIcs(events: { uid: string; summary: string; description: string; location: string; dtstart: string; dtend: string; url: string }[], zone: string | null): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CampFit//CampFit//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:CampFit",
    // Whole-day events: this only names the camp's zone (Central for Austin), and nothing for an unknown community.
    ...(zone ? [`X-WR-TIMEZONE:${zone}`] : []),
  ];

  for (const evt of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${evt.uid}`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").split(".")[0]}Z`,
      `DTSTART;VALUE=DATE:${evt.dtstart}`,
      `DTEND;VALUE=DATE:${evt.dtend}`,
      `SUMMARY:${escapeIcs(evt.summary)}`,
      `DESCRIPTION:${escapeIcs(evt.description)}`,
      ...(evt.location ? [`LOCATION:${escapeIcs(evt.location)}`] : []),
      ...(evt.url ? [`URL:${evt.url}`] : []),
      "END:VEVENT"
    );
  }

  lines.push("END:VCALENDAR");
  // ICS lines must be CRLF-terminated
  return lines.join("\r\n") + "\r\n";
}

export async function GET(request: Request, props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const camp = await getCampBySlug(params.slug);
  if (!camp) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const baseUrl = directory.origin;
  const campUrl = `${baseUrl}/c/${camp.communitySlug}/camps/${camp.slug}`;
  const description = [
    camp.description?.slice(0, 200),
    camp.pricing.length > 0
      ? `Pricing: ${camp.pricing.map((p) => `${p.label} $${p.amount}`).join(", ")}`
      : null,
    `Details: ${campUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  const sessionId = new URL(request.url).searchParams.get("session");
  const events = camp.schedules.filter(s => sessionId === null || s.id === sessionId).map((s) => ({
    uid: `campfit-${camp.id}-${s.id}@camp-scout-pied.vercel.app`,
    summary: calendarSessionTitle(camp.name, s),
    description,
    location: mappableAddress(camp.address) || camp.city || "",
    dtstart: toIcsDate(s.startDate),
    // ICS all-day DTEND is exclusive (day after end)
    dtend: exclusiveEndDate(s.startDate, s.endDate),
    url: camp.websiteUrl || campUrl,
  }));

  if (events.length === 0) {
    return NextResponse.json({ error: "No scheduled dates are available." }, { status: 404 });
  }

  const icsContent = buildIcs(events, communityTimeZone(camp.communitySlug));
  const filename = `${camp.slug}-camp.ics`;

  return new Response(icsContent, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
