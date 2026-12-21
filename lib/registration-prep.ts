/**
 * Registration prep: the few things a family can do before a camp's
 * registration opens (make an account, find the waiver, apply for aid), as
 * staff read them on the provider's own page. One checklist per listing and
 * season. No server imports: the staff form and the family checklist run the
 * same rules in the browser.
 *
 * A checklist is shown to families only while all of these hold:
 *   - staff published it, and have not withdrawn it;
 *   - its season is the listing's current registration season;
 *   - the listing still has the website and community it had when reviewed;
 *   - its review has not expired;
 *   - at least one step has no do-by date, or one that has not passed.
 * Anything else hides it from families and tells staff why (prepState).
 *
 * It never changes the listing's registration status, dates, reminders,
 * verification or anything a family has saved. Check marks stay in the
 * family's browser and clear when the steps change (a new revision).
 */
import { registrationSeason, registrationSeasonLabel } from './registration-season';
import type { Camp } from './types';

export const PREP_MAX_STEPS = 6;
export const PREP_STEP_MAX = 240;
/** The longest a review can stand before staff look again. */
export const PREP_MAX_DAYS = 120;
export const PREP_DEFAULT_DAYS = 30;

export type PrepStep = { text: string; url: string | null; due: string | null };
export type PrepStatus = 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN';

/** A stored checklist, as staff see it. */
export type PrepRecord = {
  id: string;
  campId: string;
  season: number;
  status: PrepStatus;
  steps: PrepStep[];
  sourceUrl: string;
  revision: number;
  revisedAt: string;
  reviewedOn: string;
  expiresOn: string;
  reviewedBy: string;
  listingWebsite: string | null;
  listingCommunity: string;
  version: number;
};

/** What a family's browser receives: no staff identity, no record version. */
export type PrepChecklist = {
  id: string;
  campId: string;
  seasonLabel: string;
  /** Every step in order. A passed do-by date is marked, not dropped, so check marks keep their place. */
  steps: (PrepStep & { past: boolean })[];
  sourceUrl: string;
  revision: number;
  revisedAt: string;
  reviewedOn: string;
  /** Shown only because the viewer is staff. */
  preview: boolean;
};

export type PrepListing = Pick<Camp, 'websiteUrl' | 'communitySlug' | 'campType' | 'campTypes' | 'registrationSeason'>;

export type PrepState = 'live' | 'draft' | 'withdrawn' | 'source' | 'ended' | 'upcoming' | 'expired' | 'past';

export const PREP_STATE_LABELS: Record<PrepState, string> = {
  live: 'Live',
  draft: 'Draft',
  withdrawn: 'Withdrawn',
  source: 'Recheck · listing changed',
  ended: 'Season ended',
  upcoming: 'Later season',
  expired: 'Recheck · review expired',
  past: 'Every step has passed',
};

export const PREP_STATE_NOTES: Record<PrepState, string> = {
  live: 'Shown wherever registration prep is switched on.',
  draft: 'Hidden until you publish it.',
  withdrawn: 'Hidden. Edit and publish to show it again.',
  source: 'Hidden. The listing’s website or community changed after this review. Check the steps on the current site.',
  ended: 'Hidden. The listing has moved on to a later season.',
  upcoming: 'Hidden until this season is the listing’s current one.',
  expired: 'Hidden. Check the steps on the provider’s page again.',
  past: 'Hidden. Every step’s do-by date has passed.',
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isCivilDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 2020 && y <= 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The season the listing is registering for now, or a later one its registration fields already name. */
export function currentPrepSeason(listing: PrepListing, today: string): number {
  return Math.max(registrationSeason(today, listing), listing.registrationSeason ?? 0);
}

/** A family-facing link: a full http(s) address with no login details or spaces. */
export function prepLink(value: unknown): string | null | undefined {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return null;
  if (text.length > 2000 || /\s/.test(text) || !/^https?:\/\//i.test(text)) return undefined;
  const url = URL.parse(text);
  if (!url || url.username || url.password || !url.hostname.includes('.')) return undefined;
  return url.toString();
}

function sameSite(a: string | null | undefined, b: string | null | undefined) {
  return (a ?? '').trim() === (b ?? '').trim();
}

/** Why a stored checklist is or is not shown to families today. */
export function prepState(
  record: Pick<PrepRecord, 'status' | 'season' | 'steps' | 'expiresOn' | 'listingWebsite' | 'listingCommunity'>,
  listing: PrepListing,
  today: string,
): PrepState {
  if (record.status === 'WITHDRAWN') return 'withdrawn';
  if (record.status === 'DRAFT') return 'draft';
  if (!sameSite(record.listingWebsite, listing.websiteUrl) || record.listingCommunity !== listing.communitySlug) return 'source';
  const season = currentPrepSeason(listing, today);
  if (record.season < season) return 'ended';
  if (record.season > season) return 'upcoming';
  if (record.expiresOn < today) return 'expired';
  if (!record.steps.some((step) => !step.due || step.due >= today)) return 'past';
  return 'live';
}

/** The family-facing checklist, or null when it is not shown today. */
export function prepChecklist(record: PrepRecord, listing: PrepListing, today: string, preview = false): PrepChecklist | null {
  if (prepState(record, listing, today) !== 'live') return null;
  return {
    id: record.id,
    campId: record.campId,
    seasonLabel: registrationSeasonLabel(record.season, listing),
    steps: record.steps.map((step) => ({ ...step, past: Boolean(step.due && step.due < today) })),
    sourceUrl: record.sourceUrl,
    revision: record.revision,
    revisedAt: record.revisedAt,
    reviewedOn: record.reviewedOn,
    preview,
  };
}

/** Steps that differ in wording, link or date are new instructions: a family checks them again. */
export function stepsChanged(before: PrepStep[], after: PrepStep[]): boolean {
  const key = (steps: PrepStep[]) =>
    JSON.stringify(steps.map((s) => [s.text.replace(/\s+/g, ' ').trim(), s.url ?? '', s.due ?? '']));
  return key(before) !== key(after);
}

export type PrepInput = {
  season: number;
  steps: PrepStep[];
  sourceUrl: string;
  reviewedOn: string;
  expiresOn: string;
};

/**
 * What staff entered, checked. `seasons` are the seasons staff may choose
 * (registrationSeasonChoices). Returns a message naming the first problem.
 */
export function parsePrepInput(body: unknown, opts: { today: string; seasons: number[] }): { value: PrepInput } | { error: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const season = typeof input.season === 'string' && /^\d{4}$/.test(input.season) ? Number(input.season) : input.season;
  if (typeof season !== 'number' || !opts.seasons.includes(season)) return { error: 'Choose last, this or next season.' };

  if (!Array.isArray(input.steps) || !input.steps.length) return { error: 'Add at least one step.' };
  if (input.steps.length > PREP_MAX_STEPS * 2) return { error: `Keep it to ${PREP_MAX_STEPS} steps.` };
  const steps: PrepStep[] = [];
  for (const [i, raw] of input.steps.entries()) {
    const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const text = typeof row.text === 'string' ? row.text.replace(/\s+/g, ' ').trim() : '';
    const url = prepLink(row.url);
    const due = row.due == null || row.due === '' ? null : row.due;
    if (!text && url === null && due === null) continue;
    const n = i + 1;
    if (text.length < 3) return { error: `Step ${n}: say what to do.` };
    if (text.length > PREP_STEP_MAX) return { error: `Step ${n}: keep it under ${PREP_STEP_MAX} characters.` };
    if (url === undefined) return { error: `Step ${n}: the link must be a full http or https address.` };
    if (due !== null && !isCivilDate(due)) return { error: `Step ${n}: the do-by date is not a date.` };
    steps.push({ text, url, due: due as string | null });
  }
  if (!steps.length) return { error: 'Add at least one step.' };
  if (steps.length > PREP_MAX_STEPS) return { error: `Keep it to ${PREP_MAX_STEPS} steps.` };

  const sourceUrl = prepLink(input.sourceUrl);
  if (!sourceUrl) return { error: 'Add the provider page you checked, as a full http or https address.' };

  const { reviewedOn, expiresOn } = input;
  if (!isCivilDate(reviewedOn) || reviewedOn > opts.today || reviewedOn < addDays(opts.today, -30))
    return { error: 'The review date must be in the last 30 days.' };
  if (!isCivilDate(expiresOn) || expiresOn < opts.today || expiresOn <= reviewedOn || expiresOn > addDays(reviewedOn, PREP_MAX_DAYS))
    return { error: `Choose an expiry after today and within ${PREP_MAX_DAYS} days of the review.` };

  return { value: { season, steps, sourceUrl, reviewedOn, expiresOn } };
}

/** A recheck with no change: a new review date and expiry, and the same steps. */
export function parsePrepRecheck(body: unknown, today: string): { value: { reviewedOn: string; expiresOn: string } } | { error: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const expiresOn = input.expiresOn ?? addDays(today, PREP_DEFAULT_DAYS);
  if (!isCivilDate(expiresOn) || expiresOn <= today || expiresOn > addDays(today, PREP_MAX_DAYS))
    return { error: `Choose an expiry after today and within ${PREP_MAX_DAYS} days.` };
  return { value: { reviewedOn: today, expiresOn } };
}

// ---- Check marks, kept in the family's browser ----

export const prepMarksKey = (id: string) => 'campfit.prep.' + id;

export type PrepMarks = {
  done: number[];
  /** Marks from an earlier revision were dropped: say so once, then forget them. */
  cleared: boolean;
  /**
   * The stored marks belong to a later revision than this page shows: another
   * tab has newer steps. Show no marks, never write, and ask for a reload, so
   * an old tab cannot wipe or overwrite the family's newer progress.
   */
  newer: boolean;
};

/** The steps a family marked done, by position, for this revision. */
export function readPrepMarks(raw: string | null, revision: number, count: number): PrepMarks {
  let stored: unknown;
  try {
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    stored = null;
  }
  const value = (stored && typeof stored === 'object' ? stored : {}) as { r?: unknown; d?: unknown };
  const marked = Array.isArray(value.d) && value.d.length > 0;
  if (typeof value.r === 'number' && Number.isInteger(value.r) && value.r > revision)
    return { done: [], cleared: false, newer: true };
  if (value.r !== revision) return { done: [], cleared: marked, newer: false };
  const done = Array.isArray(value.d)
    ? [...new Set(value.d.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < count))].sort((a, b) => a - b)
    : [];
  return { done, cleared: false, newer: false };
}

/**
 * What to store after a family ticks or unticks a step, or null when the
 * stored marks have moved on to a later revision and must be left alone.
 * Reads the current value first, so another tab's newer write always wins.
 */
export function nextPrepMarks(raw: string | null, revision: number, count: number, index: number, checked: boolean): string | null {
  const current = readPrepMarks(raw, revision, count);
  if (current.newer) return null;
  const done = checked ? [...current.done, index] : current.done.filter((i) => i !== index);
  return writePrepMarks(revision, done);
}

export function writePrepMarks(revision: number, done: number[]): string {
  return JSON.stringify({ r: revision, d: [...new Set(done)].sort((a, b) => a - b) });
}

/** The first step still to do, if any. */
export function nextPrepStep(checklist: Pick<PrepChecklist, 'steps'>, done: number[]) {
  const index = checklist.steps.findIndex((step, i) => !step.past && !done.includes(i));
  return index < 0 ? null : { index, step: checklist.steps[index] };
}
