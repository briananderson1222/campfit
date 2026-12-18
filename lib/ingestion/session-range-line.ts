/**
 * session-range-line.ts — both days of a session, written in full on one line.
 *
 * A session comes back as two facts, its first day and its last, each with the
 * text it was read from. When the text given for one of them is not on the
 * page, that fact is discarded, and a session with one day cannot be saved.
 * On a booking table the other day usually cites the whole line, "06/07/27 -
 * 06/11/27", which states both. The missing day is then read from that line.
 *
 * Nothing is guessed. The text must be one line holding exactly two numeric
 * dates, each with its own year, joined by a dash or "to", and no other date.
 * Month first, as these providers write it.
 */
import { statesADate } from "./session-year";

const NUMERIC_DATE_RE = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\d/])/g;
const JOINER_RE = /^\s*(?:[-‐‑‒–—―−]|to|through|thru|until)\s*$/i;

function iso(month: number, day: number, year: number): string | null {
  const value = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

/** The two days a line states ("06/07/27 - 06/11/27"), `YYYY-MM-DD`, or null when it is anything else. */
export function numericRangeLine(text: string): { start: string; end: string } | null {
  const line = text.trim();
  if (!line || line.includes("\n")) return null;
  const dates = [...line.matchAll(NUMERIC_DATE_RE)];
  if (dates.length !== 2) return null;
  const [first, second] = dates as [RegExpMatchArray, RegExpMatchArray];
  if (!JOINER_RE.test(line.slice(first.index! + first[0].length, second.index!))) return null;
  // Any other date on the line makes it more than one session's dates.
  const around = line.slice(0, first.index!) + " " + line.slice(second.index! + second[0].length);
  if (statesADate(around)) return null;
  const read = (match: RegExpMatchArray) =>
    iso(Number(match[1]), Number(match[2]), match[3]!.length === 2 ? 2000 + Number(match[3]) : Number(match[3]));
  const start = read(first);
  const end = read(second);
  return start && end && start <= end ? { start, end } : null;
}
