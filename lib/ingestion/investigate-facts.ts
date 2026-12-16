/**
 * investigate-facts.ts — the deterministic gate between a model's answer and
 * a staff-facing fact suggestion (lib/admin/investigate.ts).
 *
 * Source text (a provider page, OCR of a screenshot, pasted text) is
 * untrusted, and so is anything a model says about it. A suggestion survives
 * only when every check here passes:
 *
 *  - the field is on the allowlist and is still empty on the listing;
 *  - the quote is copied exactly (up to whitespace) from the source text;
 *  - the value is copied from the quote (dates: the quote states that exact
 *    day, month and year);
 *  - neither value nor quote carries an email, phone number or link;
 *  - the value has the field's shape;
 *  - no other suggestion gives the field a different value, and registration
 *    does not close before it opens.
 *
 * The same rules decide again when staff stage a fact
 * (lib/admin/investigate-review.ts), so a fact shown here is one that can be
 * staged unless the listing or its reviews changed. Nothing here can invent,
 * reword or complete a value.
 */
import {
  FINDING_FIELDS,
  FINDING_QUOTE_MAX,
  FINDING_QUOTE_MIN,
  isFindingField,
  type Finding,
  type FindingField,
} from '@/lib/admin/investigate-types';
import { registrationDateInQuote } from './session-year';

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/** Collapse whitespace and drop control or invisible characters. */
export function normalizeSpace(value: string) {
  return value.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)|\b[a-z0-9-]+\.(?:com|org|net|edu|gov|us|io|co|camp|info|biz)\b/i;
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/;

/** True when the text holds an email address, phone number or link. */
export function hasContactOrLink(value: string) {
  return EMAIL.test(value) || LINK.test(value) || PHONE.test(value);
}

/** The text with links, email addresses and phone numbers replaced by markers. */
export function redactContacts(value: string) {
  return value
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/gi, '[link removed]')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email removed]')
    .replace(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[phone removed]')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|edu|gov|us|io|co|camp|info|biz)\b\S*/gi, '[link removed]')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*/gi, '[link removed]');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function iso(year: number, month: number, day: number) {
  const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

/**
 * Every calendar date the text states with an explicit day, month and
 * four-digit year, as `YYYY-MM-DD`. "March 3", "next spring" or "3/3" state
 * no year and yield nothing. Numeric dates are read month first (US).
 */
export function explicitDates(text: string): string[] {
  const found = new Set<string>();
  const add = (value: string | null) => value && found.add(value);
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(iso(+m[1], +m[2], +m[3]));
  for (const m of text.matchAll(new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi')))
    add(iso(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]));
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\.?,?\\s+(\\d{4})\\b`, 'gi')))
    add(iso(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]));
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) add(iso(+m[3], +m[1], +m[2]));
  return [...found];
}

type Rule = { min: number; max: number; shape?: RegExp };

const RULES: Record<FindingField, Rule> = {
  description: { min: 20, max: 1200 },
  organizationName: { min: 2, max: 120 },
  address: { min: 5, max: 160, shape: /^(?=.*\d)(?=.*\p{L})[\p{L}\d .,'#&/-]+$/u },
  city: { min: 2, max: 60, shape: /^\p{L}[\p{L} .'-]*$/u },
  // Only a two-letter code, as the listing stores it.
  state: { min: 2, max: 2, shape: /^[A-Z]{2}$/ },
  zip: { min: 5, max: 10, shape: /^\d{5}(?:-\d{4})?$/ },
  neighborhood: { min: 2, max: 80, shape: /^[\p{L}\d][\p{L}\d .'&/-]*$/u },
  interestingDetails: { min: 10, max: 600 },
  registrationOpenDate: { min: 10, max: 10, shape: /^\d{4}-\d{2}-\d{2}$/ },
  registrationCloseDate: { min: 10, max: 10, shape: /^\d{4}-\d{2}-\d{2}$/ },
};

export const FINDINGS_MAX = FINDING_FIELDS.length;

function isDateField(field: FindingField) {
  return field === 'registrationOpenDate' || field === 'registrationCloseDate';
}

export type FindingContext = {
  /** The whole source text the model was shown. */
  source: string;
  /** Allowlisted fields that are empty on the listing and not already proposed. */
  missing: ReadonlySet<FindingField>;
  now: Date;
};

/**
 * Keep only exact, cited, new values. One per field, in the order given.
 * `dropped` counts the suggestions that failed a check or conflicted.
 */
export function validateFindings(raw: unknown, ctx: FindingContext): { facts: Finding[]; dropped: number } {
  const source = normalizeSpace(ctx.source);
  const year = ctx.now.getUTCFullYear();
  const items = Array.isArray(raw) ? raw.slice(0, 40) : [];
  return consistentFindings(items.map((item) => checkFinding(item, { source, missing: ctx.missing, year })));
}

export type FindingCheck = {
  /** Whitespace-normalized source text the quote must come from, when it is known. */
  source?: string;
  missing?: ReadonlySet<FindingField>;
  /** Current UTC year: dates must fall within a year before and two after. */
  year: number;
};

/** One suggestion against the field rules shared by reading and staging. */
export function checkFinding(item: unknown, ctx: FindingCheck): Finding | null {
  if (!item || typeof item !== 'object') return null;
  const { field, value, quote } = item as Record<string, unknown>;
  if (!isFindingField(field) || (ctx.missing && !ctx.missing.has(field))) return null;
  if (typeof value !== 'string' || typeof quote !== 'string') return null;
  const v = field === 'state' ? normalizeSpace(value).toUpperCase() : normalizeSpace(value);
  const q = normalizeSpace(quote);
  const rule = RULES[field];
  if (v.length < rule.min || v.length > rule.max || (rule.shape && !rule.shape.test(v))) return null;
  if (q.length < FINDING_QUOTE_MIN || q.length > FINDING_QUOTE_MAX) return null;
  if (ctx.source !== undefined && !ctx.source.includes(q)) return null;
  if (/[<>`]/.test(v) || hasContactOrLink(v) || hasContactOrLink(q)) return null;
  if (isDateField(field)) {
    const y = Number(v.slice(0, 4));
    if (!explicitDates(q).includes(v) || !registrationDateInQuote(q, v) || y < ctx.year - 1 || y > ctx.year + 2) return null;
  } else if (field === 'state' ? !new RegExp(`\\b${v}\\b`).test(q) : !q.toLowerCase().includes(v.toLowerCase())) {
    return null;
  }
  return { field, value: v, quote: q };
}

/** Registration may not close before it opens. Either day may be missing. */
export function registrationDatesInOrder(open: string | null | undefined, close: string | null | undefined) {
  return !open || !close || open <= close;
}

/**
 * Checked suggestions (null for a failed one) down to one per field. A
 * repeat of the same value is ignored; different values for one field drop
 * that field. Registration dates that would close before they open, with
 * each other or with the listing's `current` day, are dropped.
 */
export function consistentFindings(
  checked: readonly (Finding | null)[],
  current: { registrationOpenDate?: string | null; registrationCloseDate?: string | null } = {},
): { facts: Finding[]; dropped: number } {
  const byField = new Map<string, Finding | null>();
  let dropped = 0;
  for (const fact of checked) {
    const prior = fact ? byField.get(fact.field) : null;
    if (!fact) dropped++;
    else if (prior === undefined) byField.set(fact.field, fact);
    else if (prior === null || prior.value === fact.value) dropped++;
    else {
      byField.set(fact.field, null);
      dropped += 2;
    }
  }
  let facts = [...byField.values()].filter((f): f is Finding => f !== null);
  const day = (field: string) => facts.find((f) => f.field === field)?.value;
  const open = day('registrationOpenDate') ?? current.registrationOpenDate;
  const close = day('registrationCloseDate') ?? current.registrationCloseDate;
  if (!registrationDatesInOrder(open, close)) {
    const dates = facts.filter((f) => isDateField(f.field as FindingField));
    dropped += dates.length;
    facts = facts.filter((f) => !dates.includes(f));
  }
  return { facts, dropped };
}

export const EVIDENCE_TOPICS = ['price', 'age', 'date', 'session'] as const;
const TOPIC_LABELS: Record<(typeof EVIDENCE_TOPICS)[number], string> = {
  price: 'Price',
  age: 'Ages',
  date: 'Dates',
  session: 'Sessions',
};
export const EVIDENCE_MAX = 6;

/**
 * Supporting lines for prices, ages and dates: only exact quotes from the
 * source, labelled by topic. These are never findings and never staged.
 */
export function validateEvidence(raw: unknown, sourceText: string): string[] {
  const source = normalizeSpace(sourceText);
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(raw) ? raw.slice(0, 20) : []) {
    if (!item || typeof item !== 'object') continue;
    const { topic, quote } = item as Record<string, unknown>;
    if (typeof topic !== 'string' || !(EVIDENCE_TOPICS as readonly string[]).includes(topic) || typeof quote !== 'string') continue;
    const q = normalizeSpace(quote);
    if (q.length < 4 || q.length > 300 || !source.includes(q) || hasContactOrLink(q) || seen.has(q)) continue;
    seen.add(q);
    lines.push(`${TOPIC_LABELS[topic as keyof typeof TOPIC_LABELS]}: “${q}”`);
    if (lines.length >= EVIDENCE_MAX) break;
  }
  return lines;
}

function nameKey(value: string) {
  return normalizeSpace(value).toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** True when the source text names the listing exactly (ignoring case and punctuation). */
export function mentionsListing(sourceText: string, name: string) {
  const key = nameKey(name);
  return key.length >= 3 && (' ' + nameKey(sourceText) + ' ').includes(' ' + key + ' ');
}
