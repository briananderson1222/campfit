/**
 * Shared contract for the in-chat listing investigation (Survey).
 *
 * `investigateCamp` (lib/admin/investigate.ts) explains why a listing's
 * crawl or proposal looks the way it does, re-reads the saved website once,
 * or reads staff-reviewed screenshot or pasted text. It never writes camp
 * data, reviews or crawl freshness. Facts are suggestions only: each one is a
 * new value for a field that is still empty, with the exact source text it
 * was copied from. Staff decide whether to stage any of them.
 */

export const INVESTIGATE_ACTIONS = ['diagnose', 'read', 'extract', 'ask'] as const;
export type InvestigateAction = (typeof INVESTIGATE_ACTIONS)[number];

/** The only fields a finding may name. Scalar text and date fields; no contact details or links. */
export const FINDING_FIELDS = [
  'description',
  'organizationName',
  'address',
  'city',
  'state',
  'zip',
  'neighborhood',
  'interestingDetails',
  'registrationOpenDate',
  'registrationCloseDate',
] as const;
export type FindingField = (typeof FINDING_FIELDS)[number];

export const FINDING_LABELS: Record<FindingField, string> = {
  description: 'Description',
  organizationName: 'Organization',
  address: 'Street address',
  city: 'City',
  state: 'State',
  zip: 'ZIP code',
  neighborhood: 'Neighborhood',
  interestingDetails: 'Interesting details',
  registrationOpenDate: 'Registration opens',
  registrationCloseDate: 'Registration closes',
};

/** Dates are `YYYY-MM-DD`. `quote` is the exact source text the value was copied from. */
export type Finding = { field: string; value: string; quote: string };

export type Investigation = {
  reply: string;
  facts: Finding[];
  source: 'history' | 'website' | 'screenshot';
  /** Model id, only when a model actually answered. */
  model?: string;
  /** Short supporting lines: observed diagnostics, evidence for prices, ages or dates, and next steps. */
  details?: string[];
};

/**
 * The crawler's standard or focused-retry model, or one exact
 * `<model>@<provider>` id from the chat model catalog
 * (lib/admin/chat-models.ts). The server checks a custom id against the
 * current catalog and refuses it when it is not there.
 */
export type InvestigateModelChoice = 'standard' | 'retry' | `${string}@${string}`;

export type InvestigateInput = {
  campId: string;
  proposalId?: string;
  action: InvestigateAction;
  /** `extract` only: OCR text the staff member reviewed, or text pasted from the page. */
  text?: string;
  /**
   * `ask`: the staff member's question. `extract`: an optional instruction
   * that steers where to look in `text`. Untrusted, never source text: it
   * cannot supply values, quotes or evidence, or change which fields are read.
   */
  message?: string;
  /**
   * `ask` only: the previous assistant reply in this chat, so a follow-up can
   * refer to a read that just happened. Untrusted, unverified conversation:
   * never evidence, never facts, never pasted text or raw logs.
   */
  context?: InvestigateContext;
  model?: InvestigateModelChoice;
  signal?: AbortSignal;
};

export type InvestigateContext = { reply: string; details?: string[] };

/** Longest screenshot or pasted text accepted by `extract`. The server refuses longer text. */
export const INVESTIGATE_TEXT_MAX = 12000;
/** Longest question (`ask`) or instruction (`extract`). The server refuses longer messages. */
export const INVESTIGATE_MESSAGE_MAX = 500;
/** Characters of an `extract` instruction the model sees, after links and contact details are removed. */
export const INVESTIGATE_INSTRUCTION_MAX = INVESTIGATE_MESSAGE_MAX;
/** Bounds of the previous reply an `ask` may carry as conversation context. */
export const INVESTIGATE_CONTEXT_REPLY_MAX = 4000;
export const INVESTIGATE_CONTEXT_DETAILS = 8;
export const INVESTIGATE_CONTEXT_DETAIL_MAX = 300;
/** Length bounds of a fact's quote, for reading and for staging alike. */
export const FINDING_QUOTE_MIN = 3;
export const FINDING_QUOTE_MAX = 600;

export function isInvestigateAction(value: unknown): value is InvestigateAction {
  return typeof value === 'string' && (INVESTIGATE_ACTIONS as readonly string[]).includes(value);
}

export function isFindingField(value: unknown): value is FindingField {
  return typeof value === 'string' && (FINDING_FIELDS as readonly string[]).includes(value);
}
