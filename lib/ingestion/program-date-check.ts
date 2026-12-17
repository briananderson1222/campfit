import { incompleteScheduleError, schedulePending } from './schedule-response';
import { changedFormat, changedRoute, matchesScheduleRoute } from './schedule-route';
import { compareHolidayCalendar, holidaySessions, type HolidaySession } from './holiday-calendar';
import { embedsMomence, readMomence } from './momence-calendar';
import { compareOccurrences } from '@kontourai/directory';
import { createGuardedFetch } from '@/lib/security/egress-url-policy';
import { stageChessOptions, compareRegistration } from './registration-tables';
import {
  scheduleDigest,
  hasVenueLinks,
  linkedCalendar,
  compareEvidenceDigest,
  compareScheduleEvidence,
} from './schedule-evidence';
import { compareCatalog } from './catalog-schedules';
import { compareBoulderSchedule, linkedBoulderSchedule } from './boulder-schedule';
import { snapshotIntegrityProblem } from './snapshot-integrity';
import { compareDiscoveryLink, comparePassWeeks } from './denver-program-dates';
import { compareWeeks, audubonWeeks, yampatikaWeeks } from './shared-week-dates';
import { compareOurayDates } from './ouray-dates';
import { createPreparedArtifact, prepareAndChunk, uniqueSection } from '@kontourai/traverse';
import { buildSnapshotSourceRef, fetchSource } from '@kontourai/traverse/fetch';
import { denverDate, summerYear, type Camp } from '../types';
import { CAMPFIT_FETCH_USER_AGENT } from './traverse-snapshot-store';
import type { TraverseRecrawlOptions, TraverseRecrawlResult } from './traverse-recrawl-adapter';
import { dateProgram, programReader } from './date-programs';

type Program = NonNullable<ReturnType<typeof dateProgram>>;

// The booking feed is a second, fixed public host. Same guard as any link
// CampFit follows from a provider page, with the bot's own name.
const fetchFeed = createGuardedFetch({ profile: 'discoveredLink', maxBytes: 2000000 });
async function feedText(url: string) {
  const response = await fetchFeed(url, {
    headers: { 'user-agent': CAMPFIT_FETCH_USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  }).catch(() => undefined);
  return response?.status === 200 ? response.text().catch(() => undefined) : undefined;
}
const months = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const span = /^([a-z]+) +(\d{1,2})\s*[-–]\s*(?:([a-z]+) +)?(\d{1,2}), 2027$/i;
function day(month: string, d: string) {
  const m = months.indexOf(month.toLowerCase());
  const date = new Date(Date.UTC(2027, m, Number(d)));
  if (m >= 0 && date.getUTCMonth() === m) return date.toISOString().slice(0, 10);
}

// Isolate one program before reading dates. No year inference from the
// capture time, the current listing, or an adjacent program.
function readDates(text: string, { heading, city, ages }: Program) {
  const clean = text.replace(/^(#{1,6} )\*\*(.+?)\*\*\s*$/gm, '$1$2');
  const section = uniqueSection(clean, heading);
  if (!section || /\b(?:cancelled|canceled|postponed|rescheduled)\b/i.test(section.text)) return;
  if (city === 'Denver') {
    const season = uniqueSection(clean, '2027 Summer Camps');
    const age = uniqueSection(clean, 'For Campers Ages ' + ages);
    if (
      section.depth !== 3 ||
      season?.depth !== 2 ||
      age?.depth !== 2 ||
      season.start >= age.start ||
      age.start >= section.start
    )
      return;
    if (
      /^#{1,2} (?!For Campers Ages \d+-\d+$)/m.test(clean.slice(season.end, age.start)) ||
      /^#{1,2} /m.test(clean.slice(age.end, section.start))
    )
      return;
    const lines = section.text
      .split('\n')
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean);
    const date =
      /^\*\*((?:June|July|August) .+?), 9:30 am[–-]3:30 pm(?:, no camps on June 18\\\*)?\*\*$/.exec(lines[0]);
    if (date && !/20\d\d|(?:June|July|August) \d/i.test(lines.slice(1).join(' ')))
      return [date[1] + ', 2027'];
    return;
  }
  if (section.depth !== 2) return;
  if (city === 'Woodland Park') {
    const lines = section.text
      .split('\n')
      .filter((line) => !/^!\[.*\]\(.*\)$/.test(line) && /20\d\d|^(January|February) \d/i.test(line));
    if (lines.length === 1) return lines;
    return;
  }
  const block = clean.slice(section.start).split(/^---$/m);
  if (block.length < 2 || /\b(?:cancelled|canceled|postponed|rescheduled)\b/i.test(block[0])) return;
  const lines = block[0].split('\n').filter(Boolean);
  const dates: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === '## Session ' + (dates.length + 1) + ' (9AM-4PM)' && lines[i + 1]?.startsWith('### ')) {
      dates.push(lines[++i].slice(4));
    } else if (
      /^#{1,2} |20\d\d|^### (?:June|July|August) /i.test(line) &&
      !/^## Overnight (?:camp|backcountry course|multisport adventure course|Hiking course)$/.test(line)
    )
      return;
  }
  return dates;
}

// Several expeditions share both a date and a session code. Treat the grade,
// trip and departure as part of the identity. Compare the entire table for
// this activity, including sessions which start on the same day.
function compareExpeditions(text: string, activity: string, schedules: Camp['schedules']) {
  const faq = uniqueSection(text, 'Expedition FAQs');
  const table = uniqueSection(text, 'Filter Available Camps');
  if (
    !faq?.text.includes(
      'Expeditions meet at [Peak Expeditionary School, 4617 Independence Street, Wheat Ridge Colorado 80033.]',
    ) ||
    !table?.text.includes('SESSION LOCATION DATE GRADE STATUS REGISTRATION LINK')
  )
    return;
  const expected = schedules.filter((s) => s.startDate?.startsWith('2027-'));
  const key = (label: string, start: string, end: string) => JSON.stringify([label, start, end]);
  const remaining = new Set(expected.map((s) => key(s.label, s.startDate!, s.endDate ?? '')));
  if (!expected.length || remaining.size !== expected.length) return;
  const prefix = 'Expedition ' + activity;
  const lines = text.split('\n').filter((line) => line.includes(prefix) && !line.startsWith('## '));
  if (
    lines.length !== expected.length ||
    /\b(?:cancelled|canceled|postponed|rescheduled)\b/i.test(table.text)
  )
    return;
  for (const line of lines) {
    if (!line.startsWith('**' + prefix + ' ') || !table.text.includes(line)) return;
    const row =
      /^(5|7|9)th-(6|8|12)th( Steamboat(?: All Female| LGBTQ\+)?| Curt Gowdy)? #(COEX(\d{6})-1WEX)\*\* CO - Expedition Camp (\d\d)\/(\d\d)\/27 - (\d\d)\/(\d\d)\/27 \1th - \2th Open \[Register Now\]\(https:\/\/campscui\.active\.com\/orgs\/Avid4AdventureNew\?season=\d+&session=\d+\)$/.exec(
        line.slice(prefix.length + 3),
      );
    if (!row) return;
    const [, lo, hi, trip, code, encoded, month, day, endMonth, endDay] = row;
    if (!['5-6', '7-8', '9-12'].includes(lo + '-' + hi)) return;
    if (encoded !== month + day + '27' || (activity === 'Multi-Sport') !== !!trip) return;
    // Biking and climbing omit the park in the table. Require exactly
    // one matching trip card for those grades before accepting its label.
    let location = trip?.trim().replace('All Female', 'Girls') ?? activity;
    if (activity === 'Mountain Biking' || activity === 'Rock Climbing') {
      const park = activity === 'Mountain Biking' ? 'WY - Curt Gowdy' : 'CO - Staunton';
      const cards = text
        .split(/^## /m)
        .filter(
          (card) =>
            card.startsWith(prefix + '\n') && card.includes('**Grades:** ' + lo + 'th - ' + hi + 'th\n'),
        );
      if (
        cards.length !== 1 ||
        !cards[0].includes('**Location:** ' + park + ' State Park\n') ||
        !cards[0].includes('**Departure:** Wheat Ridge, CO\n')
      )
        return;
      location = park.slice(5);
    }
    const label = location + ' · Grades ' + lo + '–' + hi + ' · ' + code;
    if (!remaining.delete(key(label, '2027-' + month + '-' + day, '2027-' + endMonth + '-' + endDay))) return;
  }
  return expected.length;
}

export function compareProgramDates(
  text: string,
  program: Program,
  camp: Pick<Camp, 'city' | 'schedules'>,
  html?: string,
  report?: (m: NonNullable<ReturnType<typeof compareCatalog>>) => void,
) {
  if (camp.city !== program.city) return;
  if (program.reader === 'calendar' || program.reader === 'venues' || program.reader === 'momence') return;
  if (program.reader === 'holiday') {
    const result = html && compareHolidayCalendar(html, program.winter, camp.schedules);
    if (result) report?.(result);
    return result && result.exact ? result.matched : undefined;
  }
  if (program.reader === 'table') {
    const result = html && compareRegistration(html, program.venue, camp.schedules, program.grades);
    if (result) report?.(result);
    return result && result.exact ? result.matched : undefined;
  }
  if (program.reader === 'modules')
    return html
      ? compareEvidenceDigest(scheduleDigest(html, 'body', text), program.slug, camp.schedules)
      : undefined;
  if (program.reader === 'static')
    return html ? compareScheduleEvidence(html, program.slug, camp.schedules) : undefined;
  if (program.reader === 'catalog') {
    if (!html) return;
    const result = compareCatalog(html, program.source, program.venue, program.school, camp.schedules);
    if (result) report?.(result);
    return result?.exact ? result.matched : undefined;
  }
  if (program.reader === 'cu') return; // Requires a separate verified PDF capture.
  if (program.reader === 'du') return html ? comparePassWeeks(html, camp.schedules) : undefined;
  if (program.reader === 'dps')
    return html ? compareDiscoveryLink(html, program.site, program.location, camp.schedules) : undefined;
  if (program.city === 'Steamboat Springs')
    return html ? compareWeeks(yampatikaWeeks(html, program.heading), camp.schedules) : undefined;
  if (program.city === 'Littleton') return compareWeeks(audubonWeeks(text), camp.schedules);
  if (program.city === 'Granby') return compareOurayDates(text, program.heading, camp.schedules);
  if (program.city === 'Wheat Ridge') return compareExpeditions(text, program.heading, camp.schedules);
  const dates = readDates(text, program);
  const expected = camp.schedules
    .filter((s) => s.startDate?.startsWith('2027-'))
    .map((s) => s.startDate + '/' + (s.endDate || s.startDate));
  const remaining = new Set(expected);
  if (!dates?.length || expected.length !== dates.length || remaining.size !== dates.length) return;
  for (const date of dates) {
    const m = span.exec(date);
    if (!m) return;
    const start = day(m[1], m[2]),
      end = day(m[3] ?? m[1], m[4]);
    if (!start || !end || end < start || !remaining.delete(start + '/' + end)) return;
  }
  return dates.length;
}

type DateRequest = Pick<TraverseRecrawlOptions, 'campId' | 'websiteUrl' | 'store' | 'fetchOptions'> & {
  current: Pick<Camp, 'city' | 'schedules'>;
  stageAdditions?: Camp;
  /** Test seam for a booking feed. Production reads through the guarded fetch. */
  readFeed?: (url: string) => Promise<string | undefined>;
  onCapture?: (details: {
    linked: boolean;
    status?: number;
    failure?: string;
    format?: string;
    route?: string[];
    intact?: boolean;
  }) => void;
};

async function capture(opts: DateRequest, linkedUrl?: string, format: 'html' | 'pdf' = 'html') {
  const url = linkedUrl ?? opts.websiteUrl;
  const pdf = format === 'pdf';
  const { snapshot, error } = await fetchSource(
    {
      id: linkedUrl ? opts.campId + '-schedule' : opts.campId,
      url,
      userAgent: CAMPFIT_FETCH_USER_AGENT,
      ...(pdf ? { contentType: 'pdf' as const } : {}),
    },
    opts.fetchOptions,
  );
  const integrity = snapshot && snapshotIntegrityProblem(snapshot);
  if (opts.onCapture) {
    const expected = new URL(url);
    const route =
      snapshot &&
      [...(snapshot.redirects ?? []), snapshot.url].map((href) => {
        if (href === url) return 'requested';
        const next = URL.parse(href);
        if (!next || next.origin !== expected.origin) return 'other origin';
        if (next.href === url + '/') return 'trailing slash';
        if (next.href + '/' === url) return 'slash removed';
        if (next.pathname === expected.pathname) return 'parameters changed';
        return 'other path';
      });
    opts.onCapture({
      linked: !!linkedUrl,
      status: snapshot?.status ?? error?.status,
      failure: error?.kind,
      format: snapshot?.contentType,
      route,
      intact: snapshot && !integrity,
    });
  }
  // A pending response can arrive before the normal redirect. Check status
  // first on either transport so a 202 never implies a moved schedule.
  const responseStatus = error?.status ?? snapshot?.status;
  if (responseStatus === 202) return { error: schedulePending };
  const incomplete = incompleteScheduleError(responseStatus);
  if (incomplete) return { error: incomplete };
  if (!snapshot || error) {
    const status = error?.kind === 'http-error' && error.status ? 'HTTP ' + error.status + '. ' : '';
    return { error: (error?.kind ?? 'no-snapshot') + ': ' + status + 'Could not read the program page.' };
  }
  if (snapshot.contentType !== format || snapshot.status !== 200 || (pdf && !snapshot.bodyBytes) || integrity)
    return { error: changedFormat };
  if (!matchesScheduleRoute(url, snapshot)) return { error: changedRoute };
  await opts.store.put(snapshot);
  return {
    text: pdf ? '' : prepareAndChunk(snapshot.body, 'html').fullText,
    html: snapshot.body,
    finalUrl: snapshot.url,
    ref: buildSnapshotSourceRef(snapshot),
    hash: snapshot.bodyHash,
  };
}
export type DateCaptures = Map<string, ReturnType<typeof capture>>;

// Exact checks never publish or grant verification. Only the scheduled or
// explicit staging path can return an additive diff for a separate review.
export async function checkProgram(
  opts: DateRequest,
  program: Program,
  pages: DateCaptures,
): Promise<TraverseRecrawlResult> {
  const started = Date.now();
  const page = pages.get(opts.websiteUrl) ?? capture(opts);
  pages.set(opts.websiteUrl, page);
  const data = await page;
  let count: number | undefined;
  let differences: string | undefined;
  let calendarSessions: HolidaySession[] | undefined;
  let calendarSource: { url: string; hash: string } | undefined;
  let document;
  let link;
  const venueLinks: string[] = [];
  const venueRefs: string[] = [];
  let venueError: string | undefined;
  if (data.text && summerYear(new Date()) === 2027) {
    if (program.reader === 'venues') {
      if (opts.current.city === program.city && hasVenueLinks(data.html, data.finalUrl, program)) {
        const saved = opts.current.schedules.filter((s) => s.startDate?.startsWith('2027-'));
        let matched = 0;
        let completed = 0;
        for (const venue of program.venues) {
          venueLinks.push(venue.url);
          const page = pages.get(venue.url) ?? capture(opts, venue.url);
          pages.set(venue.url, page);
          const child = await page;
          if (!child.html || !child.ref) {
            venueError = child.error;
            break;
          }
          venueRefs.push(child.ref);
          const rows = saved.filter((s) => s.label === venue.label);
          const exact = compareScheduleEvidence(child.html, venue.evidence, rows);
          if (!exact) break;
          matched += exact;
          completed++;
        }
        // Never clear a partial read or ignore extra rows from another campus.
        if (completed === program.venues.length && matched === saved.length) count = matched;
      }
    } else if (program.reader === 'cu' || program.reader === 'calendar') {
      const format = program.reader === 'cu' ? 'pdf' : program.format;
      link =
        program.reader === 'cu'
          ? linkedBoulderSchedule(data.html, opts.websiteUrl, program.ages)?.url
          : linkedCalendar(
              data.html,
              data.finalUrl,
              program.documentUrl,
              program.label,
              program.format === 'html' ? program.seasonHeading : undefined,
            );
      if (link) {
        const linked = pages.get(link) ?? capture(opts, link, format);
        pages.set(link, linked);
        document = await linked;
        if (program.reader === 'cu') {
          count = compareBoulderSchedule(program.ages, document.hash, opts.current);
        } else if (opts.current.city === program.city) {
          if (program.format === 'pdf') {
            count = compareEvidenceDigest(document.hash, program.slug, opts.current.schedules);
          } else if (document.html) {
            count = compareScheduleEvidence(document.html, program.slug, opts.current.schedules);
          }
        }
      }
    } else {
      // A booking calendar that only adds to the listing can be followed
      // without staff: the listing keeps every session it has.
      let read: { sessions: HolidaySession[]; result: ReturnType<typeof compareOccurrences> } | undefined;
      if (program.reader === 'holiday' && data.html && opts.current.city === program.city)
        read = holidaySessions(data.html, program.winter, opts.current.schedules);
      if (
        program.reader === 'momence' &&
        data.html &&
        opts.current.city === program.city &&
        embedsMomence(data.html, program.feed)
      ) {
        const feed = await readMomence(opts.readFeed ?? feedText, program.feed);
        if (feed) {
          // Compare the season the feed covers. Earlier years stay as they are.
          // An empty calendar is compared with what the listing still has ahead.
          const first = feed.sessions.map((s) => s.start).sort()[0] ?? denverDate();
          const saved = opts.current.schedules
            .filter((s) => s.startDate && s.startDate >= first)
            .map((s) => ({ key: s.label, start: s.startDate, end: s.endDate, from: s.startTime, to: s.endTime }));
          read = { sessions: feed.sessions, result: compareOccurrences(saved, feed.sessions, { complete: true }) };
          calendarSource = { url: feed.url, hash: feed.hash };
          if (!read.result.exact && !read.result.invalid && !read.result.duplicates)
            differences =
              'traverse-recrawl:program-mismatch: sessions ' +
              [read.result.matched, read.result.added, read.result.missing, read.result.changed].join('/');
        }
      }
      const r = read?.result;
      const idle = program.reader === 'momence' && !!read && !read.sessions.length;
      if (read && r && r.complete && !r.invalid && !r.duplicates && !r.missing && !r.changed && (read.sessions.length || idle)) {
        calendarSessions = read.sessions;
        count = read.sessions.length;
        differences = undefined;
      } else if (program.reader !== 'momence')
        count = compareProgramDates(data.text, program, opts.current, data.html, (result) => {
          if (!result.exact && !result.invalid && !result.duplicates)
            differences =
              'traverse-recrawl:program-mismatch: sessions ' +
              [result.matched, result.added, result.missing, result.changed].join('/');
        });
    }
  }
  const additions =
    !count &&
    differences &&
    opts.stageAdditions &&
    program.reader === 'table' &&
    opts.stageAdditions.city === program.city &&
    data.html &&
    data.text &&
    data.ref
      ? stageChessOptions(data.html, data.text, program.venue, opts.stageAdditions)
      : undefined;
  const error =
    count || additions || calendarSessions
      ? null
      : (data.error ??
        venueError ??
        document?.error ??
        differences ??
        'traverse-recrawl:program-mismatch: Compare the heading and all 2027 dates with the listing.');
  return {
    ok: !!(count || additions || calendarSessions),
    error,
    model: 'traverse:' + programReader,
    matchedItemName: count || additions || calendarSessions ? program.heading : null,
    snapshot: { ref: data.ref ?? null, bodyHash: data.hash ?? null },
    itemCount: count || additions || calendarSessions ? 1 : 0,
    ...(link ? { scheduleDocuments: [link] } : venueLinks.length ? { scheduleDocuments: venueLinks } : {}),
    rawExtraction: {
      via: programReader,
      dates: count ?? additions?.matched,
      ...(additions && data.text && data.ref
        ? {
            additions: additions.added,
            preparedArtifact: createPreparedArtifact(data.text, {
              preparationMode: 'markdown',
              sourceSnapshotRef: data.ref,
            }),
          }
        : {}),
      ...(venueRefs.length ? { documents: venueRefs } : {}),
      ...(document?.ref ? { document: document.ref } : {}),
    },
    warnings: [],
    operatorWarnings: additions
      ? [additions.warning]
      : calendarSessions && !count
        ? [program.heading + ' · The booking calendar lists no sessions now, and the listing has none ahead.']
        : count
        ? [
            ...(program.reader === 'catalog' && program.school
              ? ['The school-year heading is outdated. Only individually dated 2027 days were compared.']
              : []),
            program.heading +
              ' · ' +
              count +
              (program.reader === 'holiday'
                ? ' matching school-break days.'
                : program.reader === 'momence'
                  ? ' matching sessions on the booking calendar.'
                  : ' matching 2027 date ranges.') +
              ' Check hours, fees and registration separately.',
          ]
        : [],
    proposedChanges: additions?.changes ?? {},
    ...(calendarSessions ? { calendarSessions, ...(calendarSource ? { calendarSource } : {}) } : {}),
    overallConfidence: 0,
    providerCalls: 0,
    tokensUsed: null,
    latencyMs: Date.now() - started,
  };
}
