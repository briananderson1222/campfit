import { looksLikeArtifactName } from '@/lib/ingestion/content-guards';
import { isValidHttpUrl } from './onboarding-validation';

// A site admin's typed request to change one field on one camp, read in the
// admin chat without a model. Pure and safe to import from client code: the
// card uses it to prefill and check the form, and the route checks every
// value again with the same rules (chat-edit-repository.ts does the write).
//
// Only a short allowlist of plain single-value camp fields can be changed
// here. A value can be replaced but never cleared. Notes, contacts, dates,
// schedules, prices, verification and several edits at once are out of
// scope: those keep their own editors and review paths.

export const CHAT_EDIT_FIELDS = [
  'name',
  'description',
  'city',
  'neighborhood',
  'address',
  'zip',
  'registrationStatus',
  'websiteUrl',
] as const;
export type ChatEditField = (typeof CHAT_EDIT_FIELDS)[number];

export const CHAT_EDIT_LABELS: Record<ChatEditField, string> = {
  name: 'Name',
  description: 'Description',
  city: 'City',
  neighborhood: 'Neighborhood',
  address: 'Address',
  zip: 'ZIP code',
  registrationStatus: 'Registration status',
  websiteUrl: 'Website',
};

/** Longest value each field accepts, in characters. */
export const CHAT_EDIT_MAX: Record<ChatEditField, number> = {
  name: 160,
  description: 2000,
  city: 80,
  neighborhood: 80,
  address: 200,
  zip: 10,
  registrationStatus: 20,
  websiteUrl: 2048,
};

/** Statuses a person may set. UNKNOWN would clear the status, so it is not offered. */
export const CHAT_EDIT_STATUSES = ['OPEN', 'COMING_SOON', 'WAITLIST', 'FULL', 'CLOSED'] as const;
export type ChatEditStatus = (typeof CHAT_EDIT_STATUSES)[number];
export const CHAT_EDIT_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  COMING_SOON: 'Coming soon',
  WAITLIST: 'Waitlist',
  FULL: 'Full',
  CLOSED: 'Closed',
  UNKNOWN: 'Unknown',
};

/** Longest chat message read as an edit command. */
export const CHAT_EDIT_COMMAND_MAX = 600;
/** How long a preview may be confirmed, in minutes. */
export const CHAT_EDIT_TICKET_MINUTES = 15;
export const CHAT_EDIT_ID_MAX = 128;
export const CHAT_EDIT_BODY_MAX = 16_384;
export const CHAT_EDIT_ACTION = 'chat_edit_camp_field';

export type ChatEdit = { field: ChatEditField; value: string };

// Words people use for each field, longest first so "website url" wins over "website".
const FIELD_ALIASES: Array<[string, ChatEditField]> = (
  [
    ['registration status', 'registrationStatus'],
    ['registration', 'registrationStatus'],
    ['enrollment status', 'registrationStatus'],
    ['status', 'registrationStatus'],
    ['website url', 'websiteUrl'],
    ['website address', 'websiteUrl'],
    ['website', 'websiteUrl'],
    ['web site', 'websiteUrl'],
    ['homepage', 'websiteUrl'],
    ['site', 'websiteUrl'],
    ['url', 'websiteUrl'],
    ['street address', 'address'],
    ['address', 'address'],
    ['zip code', 'zip'],
    ['zipcode', 'zip'],
    ['postal code', 'zip'],
    ['zip', 'zip'],
    ['neighborhood', 'neighborhood'],
    ['neighbourhood', 'neighborhood'],
    ['city', 'city'],
    ['camp name', 'name'],
    ['program name', 'name'],
    ['listing name', 'name'],
    ['name', 'name'],
    ['title', 'name'],
    ['description', 'description'],
    ['summary', 'description'],
  ] as Array<[string, ChatEditField]>
).sort((a, b) => b[0].length - a[0].length);

const STATUS_WORDS: Record<string, ChatEditStatus> = {
  open: 'OPEN',
  'open for registration': 'OPEN',
  'coming soon': 'COMING_SOON',
  coming_soon: 'COMING_SOON',
  'not open yet': 'COMING_SOON',
  waitlist: 'WAITLIST',
  'wait list': 'WAITLIST',
  'wait-list': 'WAITLIST',
  waitlisted: 'WAITLIST',
  full: 'FULL',
  'sold out': 'FULL',
  closed: 'CLOSED',
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const ALIAS_PATTERN = FIELD_ALIASES.map(([alias]) => escape(alias)).join('|');
// "change the city to Boulder", "please set the camp's website to https://…".
const COMMAND = new RegExp(
  `^(?:please\\s+)?(?:(?:can|could|will|would)\\s+you\\s+)?(?:change|update|set|edit|correct|fix)\\s+` +
    `(?:the\\s+)?(?:(?:camp|listing|program)(?:'s|’s)?\\s+)?(${ALIAS_PATTERN})\\s+(?:to|=)\\s+(.+)$`,
  'i',
);
// A second instruction in the same message: never guess which one was meant.
const SECOND_EDIT = new RegExp(
  `(?:\\band\\b|[,;&]|\\balso\\b|\\bthen\\b)\\s*(?:(?:please\\s+)?(?:change|update|set|edit|correct|fix|clear|remove|delete)\\b|(?:the\\s+)?(?:${ALIAS_PATTERN})\\s+(?:to|=)\\s)`,
  'i',
);
// Control characters other than tab and newline, and bidirectional overrides.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const CLEARING = /^(?:nothing|none|blank|empty|null|n\/a|na|-+|clear(?:ed)?|remove(?:d)?|delete(?:d)?)$/i;
const ZIP = /^\d{5}(?:-\d{4})?$/;

function fieldFor(alias: string): ChatEditField | null {
  const key = alias.toLowerCase().replace(/\s+/g, ' ');
  return FIELD_ALIASES.find(([a]) => a === key)?.[1] ?? null;
}

function stripQuotes(value: string): string {
  const m = /^(["'“‘`])([\s\S]*)(["'”’`])$/.exec(value);
  return m ? m[2]!.trim() : value;
}

/** A registration status from a person's words or its stored code. */
export function statusFromWords(raw: string): ChatEditStatus | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (Object.hasOwn(STATUS_WORDS, key)) return STATUS_WORDS[key]!;
  const code = raw.trim().toUpperCase();
  return (CHAT_EDIT_STATUSES as readonly string[]).includes(code) ? (code as ChatEditStatus) : null;
}

/** Keep requests to edit a record in the local confirmation flow, including
 * incomplete requests that still need a field or value from the person. */
export function isChatEditRequest(text: string): boolean {
  return /^(?:please\s+)?(?:(?:can|could|will|would)\s+you\s+)?(?:change|update|set|edit|correct|fix)\s+/i.test(text.trim());
}

/**
 * Reads one unambiguous edit from a typed chat message, or null. Only
 * commands that start with the instruction and name exactly one allowed
 * field are read: questions, negations, several edits, empty values and
 * anything that fails the field's rules give null.
 */
export function parseChatEdit(text: string): ChatEdit | null {
  if (typeof text !== 'string' || text.length > CHAT_EDIT_COMMAND_MAX) return null;
  const line = text.trim();
  if (!line || /[\r\n]/.test(line) || UNSAFE.test(line) || line.endsWith('?')) return null;
  const match = COMMAND.exec(line);
  if (!match) return null;
  const field = fieldFor(match[1]!);
  if (!field) return null;
  let value = match[2]!.trim();
  if (SECOND_EDIT.test(value)) return null;
  // A sentence-final period or exclamation mark is punctuation, not part of the value.
  value = value.replace(/[.!]+$/, '').trim();
  value = stripQuotes(value);
  if (field === 'registrationStatus') {
    const status = statusFromWords(value);
    return status ? { field, value: status } : null;
  }
  const checked = checkChatEditValue(field, value);
  return 'value' in checked ? { field, value: checked.value } : null;
}

export function isChatEditField(value: unknown): value is ChatEditField {
  return typeof value === 'string' && (CHAT_EDIT_FIELDS as readonly string[]).includes(value);
}

/**
 * The normalized value for a field, or why it cannot be saved. The same
 * rules run in the card and on the server.
 */
export function checkChatEditValue(field: ChatEditField, raw: unknown): { value: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'Enter a value.' };
  const multiline = field === 'description';
  let value = raw.replace(/\r\n?/g, '\n').trim();
  if (!multiline && /\n/.test(value)) return { error: 'Keep this on one line.' };
  if (!multiline) value = value.replace(/[ \t]+/g, ' ');
  if (!value || CLEARING.test(value)) return { error: 'Enter the new value. Clearing a field is not available here.' };
  if (value.length > CHAT_EDIT_MAX[field]) return { error: `Keep it under ${CHAT_EDIT_MAX[field]} characters.` };
  if (UNSAFE.test(value)) return { error: 'Remove control characters.' };
  switch (field) {
    case 'registrationStatus': {
      const status = statusFromWords(value);
      return status ? { value: status } : { error: 'Choose Open, Coming soon, Waitlist, Full or Closed.' };
    }
    case 'websiteUrl': {
      if (!isValidHttpUrl(value)) return { error: 'Enter a full http or https website address.' };
      const url = new URL(value);
      if (url.username || url.password || !url.hostname.includes('.'))
        return { error: 'Enter a public website address.' };
      return { value };
    }
    case 'zip':
      return ZIP.test(value) ? { value } : { error: 'Enter a 5-digit ZIP code.' };
    case 'name':
      if (value.length < 2 || looksLikeArtifactName(value)) return { error: 'Enter the program name as shown by the provider.' };
      return { value };
    case 'city':
    case 'neighborhood':
      if (!/^[\p{L}\p{M}][\p{L}\p{M}0-9 .'’-]*$/u.test(value)) return { error: 'Use letters, spaces, periods, apostrophes or hyphens.' };
      return { value };
    case 'address':
      if (!/[\p{L}0-9]/u.test(value) || /https?:\/\//i.test(value)) return { error: 'Enter a street address.' };
      return { value };
    case 'description':
      if (value.length < 10) return { error: 'Write at least 10 characters.' };
      return { value };
  }
}

/** A stored value as text for comparison and display; empty is null. */
export function chatEditText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value);
  return text.trim() === '' ? null : text;
}

/** How a value reads on the card. */
export function displayChatEditValue(field: ChatEditField, value: string | null): string {
  if (value == null) return 'Empty';
  if (field === 'registrationStatus') return CHAT_EDIT_STATUS_LABELS[value] ?? value;
  return value;
}

// ── request bodies ───────────────────────────────────────────────────────

const CAMP_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const HASH = /^[0-9a-f]{64}$/;
const TICKET = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREVIEW_KEYS = ['action', 'campId', 'field', 'value'];
const COMMIT_KEYS = ['action', 'campId', 'field', 'value', 'currentHash', 'ticket', 'confirmed'];

export type ChatEditRequest =
  | { kind: 'preview'; campId: string; field: ChatEditField; value: string }
  | {
      kind: 'commit';
      campId: string;
      field: ChatEditField;
      value: string;
      /** The server's hash of the current value the preview showed. */
      currentHash: string;
      ticket: string;
    };

function sameKeys(body: Record<string, unknown>, keys: string[]) {
  const got = Object.keys(body);
  return got.length === keys.length && got.every((k) => keys.includes(k));
}

/** Strict request parsing: exact keys, bounded ids and the field's own value rules. */
export function parseChatEditRequest(body: unknown): { request: ChatEditRequest } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send a JSON object' };
  const input = body as Record<string, unknown>;
  const kind = input.action;
  if (kind !== 'preview' && kind !== 'commit') return { error: 'Unknown action' };
  if (!sameKeys(input, kind === 'preview' ? PREVIEW_KEYS : COMMIT_KEYS)) return { error: 'Send only the edit fields' };
  const { campId, field } = input;
  if (typeof campId !== 'string' || !campId || campId.length > CHAT_EDIT_ID_MAX || !CAMP_ID.test(campId))
    return { error: 'Choose a listing' };
  if (!isChatEditField(field)) return { error: 'Choose a field that can be edited here' };
  const checked = checkChatEditValue(field, input.value);
  if ('error' in checked) return checked;
  if (kind === 'preview') return { request: { kind, campId, field, value: checked.value } };
  // The commit repeats the preview exactly: the stored value, not a new one.
  if (checked.value !== input.value) return { error: 'Preview the edit again' };
  if (input.confirmed !== true) return { error: 'Confirm the edit before saving it' };
  if (typeof input.ticket !== 'string' || !TICKET.test(input.ticket)) return { error: 'Preview the edit again' };
  if (typeof input.currentHash !== 'string' || !HASH.test(input.currentHash)) return { error: 'Preview the edit again' };
  return {
    request: { kind, campId, field, value: checked.value, currentHash: input.currentHash, ticket: input.ticket },
  };
}

// ── responses ────────────────────────────────────────────────────────────

export type ChatEditPreview = {
  ticket: string;
  campId: string;
  campName: string;
  field: ChatEditField;
  label: string;
  current: string | null;
  /** Echoed back on commit; the commit fails when the value changed since. */
  currentHash: string;
  proposed: string;
  /** Pending reviews that would change this same field. */
  pendingReviews: number;
  /** The listing currently reads as verified; saving withdraws this field's verification. */
  listingVerified: boolean;
  expiresInMinutes: number;
};

export type ChatEditSaved = { ok: true; campId: string; field: ChatEditField; value: string };
