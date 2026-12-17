import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { HolidaySession } from './holiday-calendar';

// Momence shows a provider's schedule in a widget that loads after the page.
// The same public feed the widget reads lists every session with its dates,
// hours and remaining places, so the page text never has to.
export type MomenceProgram = {
  host: number;
  location: number;
  /** Every camp tag read together. The page's widget must list each one. */
  tags: readonly number[];
  /** Summer weeks are numbered. School-break camps are named for the break. */
  titles: 'summer' | 'breaks';
  /** The studio name the provider uses in session titles. */
  site: string;
};

const FEED = 'https://readonly-api.momence.com/host-plugins/host/';
const PAGE_SIZE = 20;
const MAX_PAGES = 5;

export function momenceFeedUrl(program: MomenceProgram, page: number) {
  const query = new URLSearchParams();
  query.append('locationIds[]', String(program.location));
  for (const tag of program.tags) query.append('tagIds[]', String(tag));
  query.append('sessionTypes[]', 'course');
  query.append('pageSize', String(PAGE_SIZE));
  query.append('page', String(page));
  return FEED + program.host + '/host-schedule/sessions?' + query;
}

// The provider's own page must still embed this host, studio and camp tags.
// Without that, the feed is not evidence for this listing.
export function embedsMomence(html: string, program: MomenceProgram) {
  const $ = load(html);
  const markup = [html, ...$('iframe[srcdoc]').toArray().map((el) => $(el).attr('srcdoc') ?? '')];
  const list = (value: string | undefined) => {
    try {
      const ids = JSON.parse(value ?? '');
      return Array.isArray(ids) && ids.every((id) => Number.isSafeInteger(id)) ? (ids as number[]) : [];
    } catch {
      return [];
    }
  };
  return markup.some((source) =>
    load(source)('script[host_id]')
      .toArray()
      .some((el) => {
        const tag = load(source)(el);
        return (
          tag.attr('host_id') === String(program.host) &&
          tag.attr('src') === 'https://momence.com/plugin/host-schedule/host-schedule.js' &&
          list(tag.attr('location_ids')).includes(program.location) &&
          program.tags.every((id) => list(tag.attr('tag_ids')).includes(id))
        );
      }),
  );
}

const denver = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Denver',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function local(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value)) return;
  const [date, time] = denver.format(new Date(value)).split(' ');
  return { date, time };
}

const WEEK = /^(\d{4}) Summer Camp, Week (\d{1,2}) ?\((\d{1,2})\/(\d{1,2})-(\d{1,2})\/(\d{1,2})\), (Morning|Afternoon) - ([A-Z]+)$/;
const HOLIDAY = /^Holiday (\d)-Day Camp, Half-day$/;
const SPRING = /^(\d{4}) Spring Break Camp, Half-Day - ([A-Za-z]+)$/;

type Row = Record<string, unknown>;
type Times = { date: string; time: string };

// The title states the week. The feed's own dates must say the same.
function summerWeek(row: Row, start: Times, end: Times, site: string) {
  const title = WEEK.exec(String(row.sessionName).trim());
  if (!title || title[8] !== site) return;
  const stated = (month: string, day: string) => `${title[1]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  if (
    start.date !== stated(title[3], title[4]) ||
    end.date !== stated(title[5], title[6]) ||
    (start.time < '12:00') !== (title[7] === 'Morning')
  )
    return;
  return `Week ${title[2]} · ${title[7]}`;
}

// A break camp title has no dates. Check what it does state: the number of
// days, the year, and the studio in the title or the session's location note.
function breakCamp(row: Row, start: Times, end: Times, site: string) {
  const name = String(row.sessionName).trim();
  const days = (Date.parse(end.date) - Date.parse(start.date)) / 86400000 + 1;
  const holiday = HOLIDAY.exec(name);
  if (holiday) {
    const note = typeof row.level === 'string' ? row.level.toLowerCase() : '';
    if (days !== Number(holiday[1]) || !note.includes(site.toLowerCase() + ' studio')) return;
    return 'Holiday Camp';
  }
  const spring = SPRING.exec(name);
  if (!spring || spring[2].toUpperCase() !== site || !start.date.startsWith(spring[1]) || days < 1 || days > 5) return;
  return 'Spring Break Camp';
}

/**
 * Every camp session the feed lists for one studio. Fail closed: an
 * unexpected title, studio, date or page count returns nothing, and the
 * listing is left for staff.
 */
export function momenceSessions(pages: unknown[], program: MomenceProgram): HolidaySession[] | undefined {
  const rows: Row[] = [];
  let total: number | undefined;
  for (const [index, page] of pages.entries()) {
    const body = page as { payload?: unknown; pagination?: { page?: unknown; totalCount?: unknown } };
    if (!Array.isArray(body?.payload) || body.pagination?.page !== index) return;
    const count = body.pagination.totalCount;
    if (!Number.isSafeInteger(count) || (total !== undefined && count !== total)) return;
    total = count as number;
    rows.push(...(body.payload as Row[]));
  }
  if (!total || rows.length !== total || new Set(rows.map((row) => row.id)).size !== total) return;
  const sessions: HolidaySession[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const start = local(row.startsAt);
    const end = local(row.endsAt);
    const places = row.remainingSpots as { remaining?: unknown; total?: unknown } | null;
    if (
      typeof row.sessionName !== 'string' ||
      row.hostId !== program.host ||
      row.type !== 'course' ||
      typeof row.isCancelled !== 'boolean' ||
      !start ||
      !end ||
      start.date > end.date ||
      start.time >= end.time ||
      !Number.isSafeInteger(places?.remaining) ||
      !Number.isSafeInteger(places?.total)
    )
      return;
    const key = (program.titles === 'summer' ? summerWeek : breakCamp)(row, start, end, program.site);
    if (!key) return;
    if (row.isCancelled) continue;
    if (seen.has(key + start.date)) return;
    seen.add(key + start.date);
    sessions.push({
      key,
      start: start.date,
      end: end.date,
      from: start.time,
      to: end.time,
      bookable: (places!.remaining as number) > 0,
    });
  }
  return sessions.length ? sessions : undefined;
}

/** Read the whole feed through the caller's guarded fetch. */
export async function readMomence(
  get: (url: string) => Promise<string | undefined>,
  program: MomenceProgram,
): Promise<{ sessions: HolidaySession[]; url: string; hash: string } | undefined> {
  const pages: unknown[] = [];
  const digest = createHash('sha256');
  for (let page = 0; page < MAX_PAGES; page++) {
    const text = await get(momenceFeedUrl(program, page));
    if (!text) return;
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return;
    }
    digest.update(text);
    pages.push(body);
    const total = body?.pagination?.totalCount;
    if (!Number.isSafeInteger(total)) return;
    if ((page + 1) * PAGE_SIZE >= total) {
      // Between seasons the calendar is empty. That is an answer, not a failed read.
      const idle = total === 0 && Array.isArray(body.payload) && !body.payload.length;
      const sessions = idle ? [] : momenceSessions(pages, program);
      return sessions && { sessions, url: momenceFeedUrl(program, 0), hash: digest.digest('hex') };
    }
  }
}
