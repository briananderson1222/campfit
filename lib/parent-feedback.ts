/**
 * Parent feedback: "Would you send your child back?" (migration 073).
 * Browser-safe contract shared by the route, repository and client.
 *
 * One answer per signed-in account, camp and attended calendar year (this
 * year or last, in the camp's local time). No child details, names, email or
 * free text. A camp shows a summary only once at least
 * FEEDBACK_MIN_ACCOUNTS accounts answered, counting each account's newest
 * attended year once, and a tag only once FEEDBACK_MIN_ACCOUNTS of those
 * answers chose it.
 */

export const FEEDBACK_ANSWERS = ['yes', 'maybe', 'no'] as const;
export const FEEDBACK_TAGS = ['pickup', 'communication', 'organization'] as const;
export const FEEDBACK_MIN_ACCOUNTS = 5;

export type FeedbackAnswer = (typeof FEEDBACK_ANSWERS)[number];
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

export type FeedbackResponse = { year: number; answer: FeedbackAnswer; tags: FeedbackTag[] };
export type FeedbackSummary = { count: number; yesPercent: number; tags: FeedbackTag[] };

export type FeedbackState = {
  signedIn: boolean;
  /** Years an answer can be given for, newest first. */
  years: number[];
  /** This account's own answers, newest year first. Empty when signed out. */
  mine: FeedbackResponse[];
  /** Null until enough accounts answered. */
  summary: FeedbackSummary | null;
};

export type FeedbackInput = { year: number; answer: FeedbackAnswer; tags: FeedbackTag[] };

const isAnswer = (v: unknown): v is FeedbackAnswer => FEEDBACK_ANSWERS.includes(v as FeedbackAnswer);
const isTag = (v: unknown): v is FeedbackTag => FEEDBACK_TAGS.includes(v as FeedbackTag);

function plainObject(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) &&
    Object.getPrototypeOf(body) === Object.prototype;
}

function exactKeys(body: Record<string, unknown>, keys: string[]) {
  const own = Object.keys(body);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(body, k));
}

const validYear = (year: unknown, years: readonly number[]): year is number =>
  typeof year === 'number' && Number.isInteger(year) && years.includes(year);

/** Calendar year in a time zone. */
export function localYear(timeZone: string, now: Date = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(now));
}

/** This year and last, newest first. */
export function feedbackYears(timeZone: string, now: Date = new Date()) {
  const year = localYear(timeZone, now);
  return [year, year - 1];
}

/** Sort tags in contract order. */
export const orderTags = (tags: readonly FeedbackTag[]) => FEEDBACK_TAGS.filter((t) => tags.includes(t));

/**
 * PUT body: exactly { year, answer, tags, attended: true }. Tags are unique.
 * `attended` is the parent's own statement that their child attended that year.
 */
export function parseFeedbackInput(body: unknown, years: readonly number[]): FeedbackInput | null {
  if (!plainObject(body) || !exactKeys(body, ['year', 'answer', 'tags', 'attended'])) return null;
  const { year, answer, tags, attended } = body;
  if (attended !== true || !validYear(year, years) || !isAnswer(answer)) return null;
  if (!Array.isArray(tags) || tags.length > FEEDBACK_TAGS.length || !tags.every(isTag) ||
      new Set(tags).size !== tags.length) return null;
  return { year, answer, tags: orderTags(tags) };
}

/** Owners can remove older answers even after they leave the public window. */
export function parseFeedbackDelete(body: unknown, years: readonly number[]): number | null {
  if (!plainObject(body) || !exactKeys(body, ['year']) || typeof body.year !== 'number' ||
      !Number.isInteger(body.year) || body.year < 2000 || body.year > years[0]) return null;
  return body.year;
}
