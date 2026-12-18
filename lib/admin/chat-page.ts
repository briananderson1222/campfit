/**
 * Page context for Ask CampFit (pure: no I/O, safe in client bundles).
 *
 * The floating chat tells the server which admin page it is on with a fixed
 * key from this table, never the URL. Everything a model may learn about the
 * page (label, one-line description, relevant reports) is static text below,
 * so record ids, query parameters, names and page content never leave the
 * browser through it. Unknown pages, the Work page and the private admin-only
 * pages (Camp staff, Private requests, User accounts) have no context.
 */
import type { ToolName } from './chat-types';

export type ChatPageInfo = {
  /** Shown to staff and the model, e.g. "Source checks". */
  label: string;
  /** One sentence about what staff do on the page. Static, safe for the model. */
  about: string;
  /**
   * Reports that help on this page, most relevant first. The first one a
   * person may read is the page's suggestion and fallback. Never `listing`
   * (it needs a camp name), never `usage` first (it is admin only).
   */
  tools: readonly [ToolName, ...ToolName[]];
  /** The page has the camp/proposal Ask CampFit investigation panel. */
  investigation?: 'camp' | 'proposal';
};

export const CHAT_PAGES = {
  'camp-changes': {
    label: 'Camp changes review queue',
    about: 'Pending camp change proposals and reported issues waiting for a staff decision.',
    tools: ['reviews', 'work'],
  },
  'camp-change': {
    label: 'Camp change review',
    about: 'One proposed camp change, compared field by field with its quoted evidence before it is applied in Survey.',
    tools: ['reviews', 'coverage'],
    investigation: 'proposal',
  },
  'provider-changes': {
    label: 'Provider changes review queue',
    about: 'Pending provider change proposals waiting for a staff decision.',
    tools: ['reviews', 'work'],
  },
  'provider-change': {
    label: 'Provider change review',
    about: 'One proposed provider change and its evidence, waiting for a staff decision.',
    tools: ['reviews', 'work'],
  },
  'staff-flags': {
    label: 'Staff flags',
    about: 'Listings staff flagged for a closer look, and their verification history.',
    tools: ['work', 'reviews'],
  },
  'source-checks': {
    label: 'Source checks',
    about: 'Camps the crawler could not confirm on the provider page, with failed crawls, blocked sources and retries.',
    tools: ['failures', 'health', 'coverage'],
  },
  'crawler-diagnostics': {
    label: 'Crawler diagnostics',
    about: 'Every failed read in the last 45 days, with the reason, the source and a way to retry it.',
    tools: ['failures', 'health'],
  },
  'drafts-and-leads': {
    label: 'Drafts and leads',
    about: 'Camp drafts to publish, provider leads to add, possible duplicates and the decision history.',
    tools: ['work', 'links', 'coverage'],
  },
  camps: {
    label: 'Camps',
    about: 'The camp records staff can search, open and edit, with views of what is missing this season.',
    tools: ['coverage', 'work'],
  },
  'new-camp': {
    label: 'New camp form',
    about: 'Adding a new camp record by hand.',
    tools: ['coverage', 'work', 'links'],
  },
  camp: {
    label: 'Camp record',
    about: 'One camp record: its facts, sessions, sources and recent reviews.',
    tools: ['coverage', 'failures', 'reviews'],
    investigation: 'camp',
  },
  providers: {
    label: 'Providers',
    about: 'Camp provider records and their pending changes.',
    tools: ['reviews', 'work', 'links'],
  },
  'new-provider': {
    label: 'New provider form',
    about: 'Adding a new provider record by hand.',
    tools: ['reviews', 'work', 'links'],
  },
  provider: {
    label: 'Provider record',
    about: 'One provider record: its details, camps and pending changes.',
    tools: ['reviews', 'coverage'],
  },
  'crawl-monitor': {
    label: 'Crawl monitor',
    about: 'Recent crawl runs, their outcomes and model spend.',
    tools: ['health', 'failures', 'links', 'usage'],
  },
  'refresh-queue': {
    label: 'Refresh queue (coverage)',
    about: 'Listings that need refreshed dates, seasons or required facts, grouped by next step.',
    tools: ['coverage', 'work'],
  },
  'discovery-sources': {
    label: 'Discovery sources',
    about: 'Aggregator sites used to discover new camps, and how their crawls are going.',
    tools: ['health', 'failures'],
  },
  'discovery-source': {
    label: 'Discovery source',
    about: 'One aggregator site used to discover new camps, and its recent crawls.',
    tools: ['health', 'failures'],
  },
  insights: {
    label: 'Insights',
    about: 'Charts of crawls, date discovery and reviews, public coverage and outcome figures.',
    tools: ['health', 'failures', 'coverage', 'usage'],
  },
} as const satisfies Record<string, ChatPageInfo>;

export type ChatPageKey = keyof typeof CHAT_PAGES;

/** What the floating chat needs: a key to send back, a label to show, a report to suggest. */
export type ChatPage = { key: ChatPageKey; label: string; tool: ToolName };

/** Exact key lookup only (no prototype keys, no paths, no partial matches). */
export function isChatPageKey(value: unknown): value is ChatPageKey {
  return typeof value === 'string' && value.length <= 40 && Object.prototype.hasOwnProperty.call(CHAT_PAGES, value);
}

export function chatPageInfo(key: ChatPageKey): ChatPageInfo {
  return CHAT_PAGES[key];
}

const STATIC: Record<string, ChatPageKey> = {
  changes: 'camp-changes',
  'provider-changes': 'provider-changes',
  flags: 'staff-flags',
  'source-checks': 'source-checks',
  drafts: 'drafts-and-leads',
  camps: 'camps',
  'camps/new': 'new-camp',
  providers: 'providers',
  'providers/new': 'new-provider',
  crawls: 'crawl-monitor',
  'crawls/refresh': 'refresh-queue',
  'crawls/diagnostics': 'crawler-diagnostics',
  discovery: 'discovery-sources',
  insights: 'insights',
};

/** `/admin/<section>/<one record>` pages. The record segment is matched, never kept. */
const RECORD: Record<string, ChatPageKey> = {
  changes: 'camp-change',
  'provider-changes': 'provider-change',
  camps: 'camp',
  providers: 'provider',
  discovery: 'discovery-source',
};

/** Pages under a record section that are not records. */
const NOT_RECORD = new Set(['changes/survey-fixture']);

/**
 * The admin page a pathname shows, or undefined for the Work page, private
 * admin-only pages and anything unknown. Query strings and fragments are
 * ignored; the result never contains any part of the path.
 */
export function chatPageForPath(pathname: string): ChatPage | undefined {
  if (typeof pathname !== 'string' || pathname.length > 512) return undefined;
  const path = pathname.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');
  const segments = path.split('/');
  if (segments[0] !== '' || segments[1] !== 'admin') return undefined;
  const rest = segments.slice(2);
  if (!rest.length || rest.length > 2 || rest.some(segment => !segment)) return undefined;
  const joined = rest.join('/');
  let key: ChatPageKey | undefined = Object.prototype.hasOwnProperty.call(STATIC, joined) ? STATIC[joined] : undefined;
  if (!key && rest.length === 2 && !NOT_RECORD.has(joined) && Object.prototype.hasOwnProperty.call(RECORD, rest[0]!)) {
    key = RECORD[rest[0]!];
  }
  if (!key) return undefined;
  const info = CHAT_PAGES[key];
  return { key, label: info.label, tool: info.tools[0] };
}

/** The page's reports this person may read, most relevant first. */
export function pageTools(key: ChatPageKey, allowed: readonly ToolName[]): ToolName[] {
  return CHAT_PAGES[key].tools.filter(tool => allowed.includes(tool));
}
