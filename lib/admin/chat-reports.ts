import type { ToolName } from './chat-types';

/**
 * What each report is called and for. The one table for the chat's buttons,
 * its help, the model that picks a report, and the shared tool list.
 * Pure and safe in client bundles.
 */
export type ChatReportInfo = {
  /** On a button. */
  label: string;
  /** In "Showing the live … report." */
  noun: string;
  /** In "You can ask about: …". */
  covers: string;
  /** When to choose it, for a model. */
  about: string;
  /** Site admins only. */
  adminOnly?: true;
};

/** Longest camp name the listing report looks up. */
export const LISTING_QUERY_MAX = 80;

export const CHAT_REPORTS: Record<ToolName, ChatReportInfo> = {
  health: {
    label: 'Site health', noun: 'health',
    covers: 'crawler runs, success rates and setup readiness',
    about: 'Overall crawler and system health: recent runs, success rates, setup readiness.',
  },
  work: {
    label: 'Top priorities', noun: 'work queue',
    covers: 'what needs attention next',
    about: 'What needs attention next: the prioritized admin work queue.',
  },
  failures: {
    label: 'Recent failures', noun: 'failures',
    covers: 'crawl failures and blocked sources',
    about: 'Recent crawl failures and blocked sources, with the most affected listings.',
  },
  reviews: {
    label: 'Review queue', noun: 'reviews',
    covers: 'camp and provider changes waiting for a decision',
    about: 'Pending reviews and proposals waiting for a staff decision.',
  },
  coverage: {
    label: 'Coverage', noun: 'coverage',
    covers: 'listings missing dates, seasons or required facts',
    about: 'Data coverage: listings missing dates, seasons or required facts.',
  },
  links: {
    label: 'Added links', noun: 'link intake',
    covers: 'camp links you handed over and what became of each',
    about: 'Camp links staff handed over to add new camps or providers: which were read, what was drafted, how each first crawl went, and which wait for the browser crawler.',
  },
  usage: {
    label: 'Model usage', noun: 'usage',
    covers: 'tokens and spend for crawls',
    about: 'Model usage and token spend for crawls (admins only).',
    adminOnly: true,
  },
  listing: {
    label: 'Listing lookup', noun: 'listing',
    covers: 'one camp by name',
    about: 'One camp listing by name: status, open flags, recent reviews. Needs query = the camp name.',
  },
};
