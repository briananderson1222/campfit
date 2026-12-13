import type { RegistrationStatus } from '@/lib/types';
import { canonicalTime } from './session-time';

export function parseRegistrationStatus(raw: string): RegistrationStatus {
  const value = raw?.trim().toLowerCase().replace(/[!.]+$/, '').trim();
  if (/^(?:registration )?closed$/.test(value)) return 'CLOSED';
  if (/^(?:full|sold out)$/.test(value)) return 'FULL';
  if (/^wait ?list(?: only)?$/.test(value)) return 'WAITLIST';
  if (/^(?:coming soon|not yet open|opens soon)$/.test(value)) return 'COMING_SOON';
  if (/^(?:open|open now|now open|currently open|registration open|open\/rolling|rolling|yes|y)$/.test(value)) return 'OPEN';
  return 'UNKNOWN';
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function cellTime(value: string) {
  // A spreadsheet clock cell can export as 24-hour HH:MM:SS.
  const clock = /^([01]\d|2[0-3]):([0-5]\d):00$/.exec(value.trim());
  if (!clock) return canonicalTime(value);
  const hour = Number(clock[1]);
  return `${hour % 12 || 12}:${clock[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** A registration date may be in the calendar year before camp. Require an
 * explicit year and a single date, with no member or venue qualifications. */
export function parseRegistrationDate(raw: string, timeCell = ''): { date: string | null; time: string | null } {
  const empty = { date: null, time: null };
  const value = raw?.trim().replace(/^(?:registration )?opens?\s+/i, '') ?? '';
  const timeMatch = /\s+(?:(?:at|@)\s*)?(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?|noon|midnight)$/i.exec(value);
  const datePart = timeMatch ? value.slice(0, timeMatch.index).trim() : value;
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(datePart);
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d\d|\d{4})$/.exec(datePart);
  const named = /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(datePart);
  if (!iso && !slash && !named) return empty;
  const year = iso?.[1] ?? slash?.[3] ?? named![3];
  const month = iso?.[2] ?? slash?.[1] ?? String(months.indexOf(named![1].slice(0, 3).toLowerCase()) + 1);
  const day = iso?.[3] ?? slash?.[2] ?? named![2];
  const date = `${year.length === 2 ? '20' : ''}${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return empty;
  const inline = canonicalTime(timeMatch?.[1]);
  const separate = cellTime(timeCell);
  return { date, time: inline && separate && inline !== separate ? null : inline ?? separate };
}
