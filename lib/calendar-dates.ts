// Camp dates include the last day. RFC 5545 excludes DTEND.
export function exclusiveEndDate(start: string, end?: string | null): string {
  const date = new Date((end || start) + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}
