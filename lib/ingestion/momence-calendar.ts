import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { HolidaySession } from './holiday-calendar';

// Momence shows a provider's schedule in a widget that loads after the page.
// The same public feed the widget reads lists every session with its dates,
// hours and remaining places, so the page text never has to.
export type MomenceProgram = {
  host: number;
  location: number;
  tag: number;
  /** The studio name the provider ends each session title with. */
  site: string;
};

const FEED = 'https://readonly-api.momence.com/host-plugins/host/';
const PAGE_SIZE = 20;
const MAX_PAGES = 5;

export function momenceFeedUrl(program: MomenceProgram, page: number) {
  const query = new URLSearchParams();
  query.append('locationIds[]', String(program.location));
  query.append('tagIds[]', String(program.tag));
  query.append('sessionTypes[]', 'course');
  query.append('pageSize', String(PAGE_SIZE));
  query.append('page', String(page));
  return FEED + program.host + '/host-schedule/sessions?' + query;
}

// The provider's own page must still embed this host, studio and camp tag.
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
          list(tag.attr('tag_ids')).includes(program.tag)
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

const TITLE = /^(\d{4}) Summer Camp, Week (\d{1,2}) ?\((\d{1,2})\/(\d{1,2})-(\d{1,2})\/(\d{1,2})\), (Morning|Afternoon) - ([A-Z]+)$/;

/**
 * Every summer camp week the feed lists for one studio. Fail closed: an
 * unexpected title, studio, date or page count returns nothing, and the
 * listing is left for staff.
 */
export function momenceSessions(pages: unknown[], program: MomenceProgram): HolidaySession[] | undefined {
  const rows: Record<string, unknown>[] = [];
  let total: number | undefined;
  for (const [index, page] of pages.entries()) {
    const body = page as { payload?: unknown; pagination?: { page?: unknown; totalCount?: unknown } };
    if (!Array.isArray(body?.payload) || body.pagination?.page !== index) return;
    const count = body.pagination.totalCount;
    if (!Number.isSafeInteger(count) || (total !== undefined && count !== total)) return;
    total = count as number;
    rows.push(...(body.payload as Record<string, unknown>[]));
  }
  if (!total || rows.length !== total || new Set(rows.map((row) => row.id)).size !== total) return;
  const sessions: HolidaySession[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const title = TITLE.exec(typeof row.sessionName === 'string' ? row.sessionName.trim() : '');
    const start = local(row.startsAt);
    const end = local(row.endsAt);
    const places = row.remainingSpots as { remaining?: unknown; total?: unknown } | null;
    if (
      !title ||
      title[8] !== program.site ||
      row.hostId !== program.host ||
      row.type !== 'course' ||
      typeof row.isCancelled !== 'boolean' ||
      !start ||
      !end ||
      !Number.isSafeInteger(places?.remaining) ||
      !Number.isSafeInteger(places?.total)
    )
      return;
    if (row.isCancelled) continue;
    // The title states the week. The feed's own dates must say the same.
    const stated = (month: string, day: string) => `${title[1]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const morning = title[7] === 'Morning';
    if (
      start.date !== stated(title[3], title[4]) ||
      end.date !== stated(title[5], title[6]) ||
      start.time >= end.time ||
      (start.time < '12:00') !== morning
    )
      return;
    const key = `Week ${title[2]} · ${title[7]}`;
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
      const sessions = momenceSessions(pages, program);
      return sessions && { sessions, url: momenceFeedUrl(program, 0), hash: digest.digest('hex') };
    }
  }
}
