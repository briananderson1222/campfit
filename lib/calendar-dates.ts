import { sessionHours } from "./public-availability";

// Camp dates include the last day. RFC 5545 excludes DTEND.
export function exclusiveEndDate(start: string, end?: string | null): string {
  const date = new Date((end || start) + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

export function calendarSessionTitle(
  campName: string,
  session: { label: string | null; startTime: string | null; endTime: string | null },
) {
  const label = session.label?.trim();
  return [campName, label !== campName && label, sessionHours(session)].filter(Boolean).join(' · ');
}
