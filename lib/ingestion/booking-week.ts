import { readTimes, type StatedRange } from './session-time';
import type { AssembledItem } from './traverse-item-grouping';

type Sessions = AssembledItem['schedules'];

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const heading = /^### ((Full Day|Morning|Afternoon) Camp \((\d{2})\/(\d{2})\/(\d{4})\s*[-–—]\s*(\d{2})\/(\d{2})\/(\d{4})\))$/i;
const hours = /^-\s+(Mon|Tue|Wed|Thu|Fri)\s*(\d{1,2}:\d{2}(?:\s*[ap]m)?\s*[-–—]\s*\d{1,2}:\d{2}\s*[ap]m)$/i;

/**
 * A single program can sell the same week as three separate bookings. The
 * model sometimes returns just the first date pair. Only expand a date it
 * cited in this grid, with one complete weekday list per option. Undefined
 * leaves ordinary pages alone. An empty array withholds a partial grid.
 */
export function bookingWeek(text: string, extracted: Sessions, singleProgram: boolean): Sessions | undefined {
  if (!extracted.length || !/^## Schedules$/m.test(text)) return undefined;
  const lines = [...text.matchAll(/[^\n]+/g)];
  const first = lines.findIndex(line => line[0] === '## Schedules');
  if (!/^### (?:Full Day|Morning|Afternoon) Camp \(/i.test(lines[first + 1]?.[0] ?? '')) return undefined;
  if (lines.filter(line => /^### /.test(line[0])).length < 2) return undefined;
  if (!singleProgram || lines.filter(line => line[0] === '## Schedules').length !== 1 ||
      lines.filter(line => line[0].startsWith('# ')).length !== 1) return [];

  const rows: Sessions = [];
  const options = new Set<string>();
  const slots = new Set<string>();
  for (let i = first + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line[0].startsWith('### ')) continue;
    const match = heading.exec(line[0]);
    if (!match) return [];
    const option = match[2]!.toLowerCase();
    if (options.has(option)) return [];
    options.add(option);
    const startDate = `${match[5]}-${match[3]}-${match[4]}`;
    const endDate = `${match[8]}-${match[6]}-${match[7]}`;
    const date = new Date(startDate + 'T00:00:00Z');
    if (date.getUTCDay() !== 1 || date.toISOString().slice(0, 10) !== startDate) return [];
    date.setUTCDate(date.getUTCDate() + 4);
    if (date.toISOString().slice(0, 10) !== endDate ||
        extracted.some(row => row.startDate !== startDate || row.endDate !== endDate)) return [];

    const timeCitations = [];
    let slot: StatedRange | undefined;
    for (const [offset, day] of days.entries()) {
      const entry = lines[i + 1 + offset];
      const daily = entry && hours.exec(entry[0]);
      if (!daily || daily[1] !== day) return [];
      const [range] = readTimes(daily[2]!).ranges;
      if (!range || (slot && (slot.start !== range.start || slot.end !== range.end))) return [];
      slot = range;
      timeCitations.push({ excerpt: entry[0], locator: `chars:${entry.index}-${entry.index! + entry[0].length}` });
    }
    if (!slot || !lines[i + 6]?.[0].startsWith('## ')) return [];
    const key = slot.start + '-' + slot.end;
    if (slots.has(key)) return [];
    slots.add(key);
    const at = line.index! + 4;
    rows.push({
      displayLabel: option.charAt(0).toUpperCase() + option.slice(1),
      label: match[1]!, locator: `chars:${at}-${at + match[1]!.length}`,
      startDate, endDate, startTime: slot.start, endTime: slot.end, timeCitations,
    });
  }
  if (rows.length !== 3) return [];
  for (const source of extracted) {
    const row = rows.find(candidate => candidate.locator === source.locator && candidate.label === source.label);
    if (!row || (source.startTime && source.startTime !== row.startTime) ||
        (source.endTime && source.endTime !== row.endTime)) return [];
  }
  return rows;
}
