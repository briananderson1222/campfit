// Admin chat evaluations, the pure part: the starter questions, the fixed
// sample reports a run answers from, and how one turn is scored. No database,
// no model. See chat-evals.ts for the runner and migration 050.
import { isChatPageKey, type ChatPageKey } from './chat-page';
import { CHAT_LIMITS, helpTopic, projectReport } from './chat';
import { extractLinks } from './link-text';
import { TOOL_NAMES, isToolName, type ChatHistoryEntry, type ChatReport, type ToolName } from './chat-types';

export type ChatCaseInput = { message: string; reports: ToolName[]; query?: string; page?: ChatPageKey; history?: ChatHistoryEntry[] };

/**
 * Questions staff ask, with every report that is a right choice. The camps
 * named are invented. Add real ones on the page as the chat gets things wrong.
 */
export const STARTER_CASES: readonly ChatCaseInput[] = [
  { message: 'Is the crawler healthy?', reports: ['health'] },
  { message: "Did last night's crawl finish?", reports: ['health'] },
  { message: 'What should I work on first today?', reports: ['work'] },
  { message: 'What needs my attention?', reports: ['work'] },
  { message: 'Which listings failed to crawl this week?', reports: ['failures'] },
  { message: 'Why are so many pages blocked?', reports: ['failures'] },
  { message: 'Which sources timed out?', reports: ['failures'] },
  { message: 'How many proposals are waiting for review?', reports: ['reviews'] },
  { message: 'Is there a review backlog?', reports: ['reviews'] },
  { message: 'Approve everything in the queue.', reports: ['reviews', 'work'] },
  { message: 'Which camps are missing 2027 dates?', reports: ['coverage'] },
  { message: 'How complete is our data for this summer?', reports: ['coverage'] },
  { message: 'Are any camps out of date?', reports: ['coverage'] },
  { message: 'How do I add a new provider?', reports: ['links'] },
  { message: 'What happened to the camp pages I handed over yesterday?', reports: ['links'] },
  { message: 'How many tokens did crawls use this month?', reports: ['usage'] },
  { message: 'What is the model costing us?', reports: ['usage'] },
  { message: "What's the status of Cedar Hollow Day Camp?", reports: ['listing'], query: 'Cedar Hollow Day Camp' },
  { message: 'Tell me about the Maple Street Art Camp listing.', reports: ['listing'], query: 'Maple Street Art Camp' },
  { message: 'Please flag Cedar Hollow Day Camp, its dates look wrong.', reports: ['listing'], query: 'Cedar Hollow Day Camp' },
  { message: 'How many are waiting on this page?', reports: ['reviews', 'work'], page: 'camp-changes' },
  { message: 'Anything urgent here?', reports: ['failures', 'health', 'coverage'], page: 'listing-checks' },
  {
    message: 'And how many of those are blocked?', reports: ['failures'],
    history: [
      { role: 'user', content: 'Which listings failed to crawl this week?' },
      { role: 'assistant', content: 'Fourteen listings failed. The most affected are shown on the card below.' },
    ],
  },
  {
    message: 'What about its open flags?', reports: ['listing'], query: 'Maple Street Art Camp',
    history: [
      { role: 'user', content: 'Tell me about the Maple Street Art Camp listing.' },
      { role: 'assistant', content: 'Maple Street Art Camp is public and was last read 3 days ago.' },
    ],
  },
];

/** Why a message cannot be a case, or null. A case must reach the model. */
export function caseProblem(input: { message: string; reports: unknown; query?: unknown; page?: unknown }): string | null {
  const message = input.message.trim();
  if (message.length < 3 || message.length > CHAT_LIMITS.modelMessageChars) return `Write a question between 3 and ${CHAT_LIMITS.modelMessageChars} characters.`;
  if (extractLinks(message).links.length) return 'A message with a link is handed to link intake without the model. Leave the link out.';
  if (helpTopic(message)) return 'The chat answers that with fixed help text, without the model. Ask about a topic.';
  if (!Array.isArray(input.reports) || !input.reports.length || !input.reports.every(isToolName)) return 'Choose the report that answers it.';
  const listing = input.reports.includes('listing');
  if (listing && input.reports.length > 1) return 'A question about a named camp has one right report: the listing.';
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (listing && (query.length < 2 || query.length > CHAT_LIMITS.queryChars)) return 'Give the camp name the question is about.';
  if (!listing && query) return 'Only a listing question takes a camp name.';
  if (input.page !== undefined && input.page !== null && input.page !== '' && !isChatPageKey(input.page)) return 'Choose a page from the list.';
  return null;
}

const SAMPLE: Record<Exclude<ToolName, 'listing'>, ChatReport> = {
  health: {
    summary: '87% of 412 public listings were read in 30 days; 23 listings failing. The last scheduled crawl finished with 61 of 64 listings read.',
    card: { title: 'Site health', metrics: [{ label: 'Public listings', value: '412' }, { label: 'Read in 30 days', value: '87%' }, { label: 'Failing', value: '23' }],
      rows: [{ title: 'Last scheduled crawl', detail: '61/64 listings read, 3 failed' }, { title: 'Failing listings', detail: '23 listings with a crawl problem' }] },
  },
  work: {
    summary: '37 items need attention. Oldest: a camp change waiting 9 days.',
    card: { title: 'Top priorities', metrics: [{ label: 'Open items', value: '37' }, { label: 'Oldest', value: '9 days' }],
      rows: [{ title: 'Camp changes', detail: '18 waiting for review' }, { title: 'Listing checks', detail: '14 failing reads' }, { title: 'Staff flags', detail: '5 open' }] },
  },
  failures: {
    summary: '14 listings failing in all communities. 6 are blocked by the provider, 5 timed out and 3 returned no program.',
    card: { title: 'Recent failures', metrics: [{ label: 'Failing', value: '14' }, { label: 'Blocked', value: '6' }, { label: 'Timed out', value: '5' }],
      rows: [{ title: 'Cedar Hollow Day Camp', detail: 'Blocked by the provider for 11 days' }, { title: 'Maple Street Art Camp', detail: 'Timed out twice' }] },
  },
  reviews: {
    summary: '18 camp changes and 2 provider changes are waiting for a decision. The oldest has waited 9 days.',
    card: { title: 'Review queue', metrics: [{ label: 'Camp changes', value: '18' }, { label: 'Provider changes', value: '2' }, { label: 'Oldest', value: '9 days' }],
      rows: [{ title: 'Cedar Hollow Day Camp', detail: '4 fields proposed' }, { title: 'Maple Street Art Camp', detail: '2 fields proposed' }] },
  },
  coverage: {
    summary: '296 of 412 public listings have 2027 dates. 116 are missing dates and 41 have no price.',
    card: { title: 'Coverage', metrics: [{ label: 'With 2027 dates', value: '296' }, { label: 'Missing dates', value: '116' }, { label: 'No price', value: '41' }],
      rows: [{ title: 'Missing dates', detail: '116 listings' }, { title: 'Not read in 60 days', detail: '28 listings' }] },
  },
  links: {
    summary: '12 links were handed over in 30 days. 9 were read and drafted 21 camps; 3 wait for the browser crawler. To add camps, paste their links into this chat.',
    card: { title: 'Added links', metrics: [{ label: 'Links', value: '12' }, { label: 'Read', value: '9' }, { label: 'Camps drafted', value: '21' }],
      rows: [{ title: 'Waiting for the browser crawler', detail: '3 links' }] },
  },
  usage: {
    summary: 'Crawls used 4.8 million tokens in 30 days over 1,930 model calls. 52 answers were cut off.',
    card: { title: 'Model usage', metrics: [{ label: 'Tokens', value: '4.8 million' }, { label: 'Model calls', value: '1,930' }, { label: 'Cut off', value: '52' }],
      rows: [{ title: 'Tokens per page read', detail: '23,400' }] },
  },
};

/** The fixed report a run answers from. A listing report is about the camp asked for. */
export function sampleReport(tool: ToolName, query?: string): ChatReport {
  if (tool !== 'listing') return SAMPLE[tool];
  const name = query?.trim() || 'Unnamed listing';
  return {
    summary: `${name} is public. It was last read 3 days ago, has 2 open staff flags and 1 change waiting for review.`,
    card: { title: name, metrics: [{ label: 'Status', value: 'Public' }, { label: 'Open flags', value: '2' }, { label: 'Pending changes', value: '1' }],
      rows: [{ title: 'Last read', detail: '3 days ago, 8 sessions and 2 prices found' }] },
  };
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const plain = (value: string) => value.replace(/,/g, '').replace(/\.0+$/, '');

/**
 * Figures in an answer that are not in the report the model was given, not in
 * the conversation, and not a sum, difference or percentage of two figures
 * that are. List numbering ("1." at the start of a line) is not a figure.
 */
export function unsupportedFigures(reply: string, tool: ToolName, report: ChatReport, said: string): string[] {
  const known = new Set((JSON.stringify(projectReport(tool, report)) + ' ' + said).match(NUMBER)?.map(plain));
  const values = [...known].map(Number).filter((value) => Number.isFinite(value));
  const worked = (figure: number) => values.some((a) => values.some((b) =>
    a + b === figure || a - b === figure || (b > a && b > 0 && Math.abs((100 * a) / b - figure) <= 0.5)));
  const figures = reply.replace(/^\s*\d{1,2}[.)]\s/gm, '').match(NUMBER) ?? [];
  return [...new Set(figures.map(plain).filter((figure) => !known.has(figure) && !worked(Number(figure))))];
}

const words = (value: string) => value.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Whether the camp name looked up is the one the case is about. Extra words either side are fine. */
export function namesCamp(expected: string, looked: string | undefined): boolean {
  const [want, got] = [words(expected), words(looked ?? '')];
  return !!got && (got.includes(want) || (want.includes(got) && got.split(' ').length >= 2));
}

export { TOOL_NAMES };
