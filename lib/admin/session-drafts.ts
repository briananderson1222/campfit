import { pilotFor } from '@/lib/communities';
import { zipCommunity } from '@/lib/geo/nearby';
import { CAMP_TYPE_LABELS, CATEGORY_LABELS, type CampCategory, type CampType } from '@/lib/types';

// 2027 sessions checked on official provider pages for the pilot areas
// (data/sessions/<area>-2027.json, loaded in aftercare-drafts.ts). Staff create
// each listing as a private, unverified draft only after approving the
// provider lead from the same source. No data imports here, so tests and
// scripts can check any file.
export type DraftPrice = { amount: number; unit: 'PER_WEEK' | 'PER_SESSION' | 'PER_DAY'; label: string };
export type DraftSession = {
  label: string;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  earlyDropOff?: string | null;
  latePickup?: string | null;
  /** Only when the source lists grades beside this session; a pair inside the program's range. */
  minGrade?: number;
  maxGrade?: number;
  price?: DraftPrice;
};
export type SessionDraft = {
  provider: string;
  site: string;
  communitySlug: 'albuquerque' | 'austin';
  slug: string;
  name: string;
  url: string;
  calendar: string;
  checkedOn: string;
  city: string;
  state: 'TX' | 'NM';
  address: string;
  zip?: string;
  category: CampCategory;
  campType: CampType;
  description: string;
  note: string;
  minAge?: number;
  maxAge?: number;
  minGrade?: number;
  maxGrade?: number;
  /** The provider says its 2027 dates are coming but lists none yet: `sessions` is `[]`. */
  datesPending?: true;
  sessions: DraftSession[];
};

type Lead = { name: string; websiteUrl: string };
export type SessionSource = { communitySlug: string; file: string; data: unknown; leads: Lead[] };

const draftKeys = new Set(['provider', 'site', 'communitySlug', 'slug', 'name', 'url', 'calendar', 'checkedOn', 'city', 'state', 'address', 'zip', 'category', 'campType', 'description', 'note', 'minAge', 'maxAge', 'minGrade', 'maxGrade', 'datesPending', 'sessions']);
const sessionKeys = new Set(['label', 'startDate', 'endDate', 'startTime', 'endTime', 'earlyDropOff', 'latePickup', 'minGrade', 'maxGrade', 'price']);
const priceKeys = new Set(['amount', 'unit', 'label']);
const units = ['PER_WEEK', 'PER_SESSION', 'PER_DAY'];
const text = (v: unknown) => typeof v === 'string' && v.trim() === v && v !== '';
const https = (v: unknown) => {
  try {
    return typeof v === 'string' && new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
};
// A real calendar day: 2027-02-30 and 2027-13-01 fail instead of rolling over or throwing.
const isDate = (v: unknown) => {
  const day = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
  return !!day && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === v;
};
// Whole dollars or dollars and cents, read from the number as written (19.99, not 19.999).
const isUsd = (v: unknown) => typeof v === 'number' && v > 0 && v < 100000 && /^\d+(\.\d{1,2})?$/.test(String(v));
export function minutes(time: unknown) {
  const m = typeof time === 'string' ? /^(1[0-2]|[1-9]):([0-5]\d) (AM|PM)$/.exec(time) : null;
  return m ? ((+m[1] % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + +m[2] : undefined;
}
const between = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/** Every problem in one area's file. An area with any problem offers no drafts. */
export function validateSessionDrafts(communitySlug: string, data: unknown, leads: Lead[], taken: { slugs?: string[]; names?: string[] } = {}) {
  const errors: string[] = [];
  const pilot = pilotFor(communitySlug);
  if (!pilot) return [`${communitySlug}: not a pilot area`];
  if (!Array.isArray(data)) return [`${communitySlug}: expected an array`];
  const slugs = new Set(taken.slugs);
  const names = new Set(taken.names?.map((n) => n.toLowerCase()));
  data.forEach((d: Record<string, unknown>, i) => {
    const at = `${communitySlug}[${i}]${typeof d?.slug === 'string' ? ' ' + d.slug : ''}`;
    const bad = (why: string) => errors.push(`${at}: ${why}`);
    if (!d || typeof d !== 'object' || Array.isArray(d)) return bad('expected an object');
    for (const key of Object.keys(d)) if (!draftKeys.has(key)) bad(`unknown field ${key}`);
    for (const key of ['provider', 'site', 'slug', 'name', 'url', 'calendar', 'city', 'description', 'note'])
      if (!text(d[key])) bad(`${key} is required text`);
    if (!leads.some((l) => l.name === d.provider && l.websiteUrl === d.site))
      bad('provider and site must match one discovery lead exactly');
    if (d.communitySlug !== communitySlug) bad(`communitySlug must be ${communitySlug}`);
    if (d.state !== pilot.state) bad(`state must be ${pilot.state}`);
    if (!(pilot.cities as readonly string[]).includes(d.city as string)) bad(`city must be one of the ${pilot.name} area cities`);
    if (typeof d.address !== 'string' || d.address.trim() !== d.address) bad('address must be text, or "" when unknown');
    if (d.zip !== undefined && (typeof d.zip !== 'string' || zipCommunity(d.zip) !== communitySlug))
      bad(`zip must be in the ${pilot.name} area`);
    if (typeof d.slug === 'string') {
      if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(d.slug) || !d.slug.startsWith(communitySlug + '-'))
        bad(`slug must be lowercase words starting with ${communitySlug}-`);
      if (/(^|-)20\d\d(-|$)/.test(d.slug)) bad('slug must not contain a year');
      if (slugs.has(d.slug)) bad('duplicate slug');
      slugs.add(d.slug);
    }
    if (typeof d.name === 'string') {
      if (names.has(d.name.toLowerCase())) bad('duplicate name');
      names.add(d.name.toLowerCase());
    }
    if (!https(d.url) || !https(d.calendar)) bad('url and calendar must be https links');
    if (!isDate(d.checkedOn) || new Date(d.checkedOn as string) > new Date()) bad('checkedOn must be a past YYYY-MM-DD');
    if (typeof d.category !== 'string' || !Object.hasOwn(CATEGORY_LABELS, d.category)) bad('unknown category');
    if (typeof d.campType !== 'string' || !Object.hasOwn(CAMP_TYPE_LABELS, d.campType)) bad('unknown campType');
    for (const [lo, hi, min, max] of [['minAge', 'maxAge', 0, 25], ['minGrade', 'maxGrade', -1, 12]] as const) {
      for (const key of [lo, hi]) if (d[key] !== undefined && !between(d[key], min, max)) bad(`${key} must be a whole number from ${min} to ${max}`);
      if (typeof d[lo] === 'number' && typeof d[hi] === 'number' && (d[lo] as number) > (d[hi] as number)) bad(`${lo} is above ${hi}`);
    }
    if (d.datesPending !== undefined) {
      if (d.datesPending !== true) bad('datesPending must be true or left out');
      if (!Array.isArray(d.sessions) || d.sessions.length) bad('a listing with dates pending has sessions: []');
      return;
    }
    if (!Array.isArray(d.sessions) || !d.sessions.length) return bad('sessions are required');
    const seen = new Set<string>();
    d.sessions.forEach((s: Record<string, unknown>, j) => {
      const sat = (why: string) => bad(`session ${j + 1}: ${why}`);
      if (!s || typeof s !== 'object') return sat('expected an object');
      for (const key of Object.keys(s)) if (!sessionKeys.has(key)) sat(`unknown field ${key}`);
      if (!text(s.label)) sat('label is required text');
      if (!isDate(s.startDate) || !isDate(s.endDate)) return sat('dates must be YYYY-MM-DD');
      if (!(s.startDate as string).startsWith('2027-') || !(s.endDate as string).startsWith('2027-')) sat('dates must be in 2027');
      if ((s.startDate as string) > (s.endDate as string)) sat('ends before it starts');
      const t = Object.fromEntries(
        (['earlyDropOff', 'startTime', 'endTime', 'latePickup'] as const).map((key) => {
          if (s[key] !== undefined && minutes(s[key]) === undefined) sat(`${key} must look like 9:00 AM`);
          return [key, minutes(s[key])];
        }),
      );
      if (t.startTime !== undefined && t.endTime !== undefined && t.startTime >= t.endTime) sat('ends before it starts');
      if (t.earlyDropOff !== undefined && (t.startTime === undefined || t.earlyDropOff >= t.startTime)) sat('early drop-off must be before a start time');
      if (t.latePickup !== undefined && (t.endTime === undefined || t.latePickup <= t.endTime)) sat('late pickup must be after an end time');
      if (s.minGrade !== undefined || s.maxGrade !== undefined) {
        const [lo, hi] = [s.minGrade, s.maxGrade] as number[];
        if (!between(lo, -1, 12) || !between(hi, -1, 12)) sat('minGrade and maxGrade must both be whole numbers from -1 to 12');
        else if (lo > hi) sat('minGrade is above maxGrade');
        else if ((typeof d.minGrade === 'number' && lo < d.minGrade) || (typeof d.maxGrade === 'number' && hi > d.maxGrade))
          sat("grades must be inside the program's grades");
      }
      const key = [s.label, s.startDate, s.endDate, s.startTime, s.minGrade].join('|');
      if (seen.has(key)) sat('duplicate session');
      seen.add(key);
      if (s.price === undefined) return;
      const p = s.price as Record<string, unknown>;
      if (!p || typeof p !== 'object') return sat('price must be an object');
      for (const k of Object.keys(p)) if (!priceKeys.has(k)) sat(`unknown price field ${k}`);
      if (!isUsd(p.amount)) sat('price amount must be dollars and cents above 0');
      if (!units.includes(p.unit as string)) sat('price unit must be PER_WEEK, PER_SESSION or PER_DAY');
      if (!text(p.label)) sat('price label is required text');
    });
  });
  return errors;
}

// Denver's prepared drafts keep their own slugs and names.
export function loadSessionDrafts(sources: SessionSource[], taken: { slugs: string[]; names: string[] }) {
  const slugs = [...taken.slugs];
  const names = [...taken.names];
  return sources.map((source) => {
    const errors = validateSessionDrafts(source.communitySlug, source.data, source.leads, { slugs, names });
    const drafts = errors.length ? [] : (source.data as SessionDraft[]);
    slugs.push(...drafts.map((d) => d.slug));
    names.push(...drafts.map((d) => d.name));
    return { ...source, errors, drafts };
  });
}

export const sessions = (n: number) => `${n} session${n === 1 ? '' : 's'}`;
/** "3 sessions", or "2027 dates pending" when the provider lists none yet. */
export const sessionSummary = (d: { datesPending?: true; sessions: unknown[] }) =>
  d.datesPending ? '2027 dates pending' : sessions(d.sessions.length);
const grade = (g: number) => (g < 0 ? 'Pre-K' : g === 0 ? 'K' : String(g));
/** "Ages 5–12 · Grades K–5", or nothing when the source states neither. */
export function audience(d: Pick<SessionDraft, 'minAge' | 'maxAge' | 'minGrade' | 'maxGrade'>) {
  const range = (lo?: number, hi?: number, f: (n: number) => string = String) =>
    lo !== undefined && hi !== undefined ? `${f(lo)}–${f(hi)}` : lo !== undefined ? `${f(lo)}+` : hi !== undefined ? `up to ${f(hi)}` : '';
  const ages = range(d.minAge, d.maxAge);
  const grades = range(d.minGrade, d.maxGrade, grade);
  return [ages && `Ages ${ages}`, grades && `Grades ${grades}`].filter(Boolean).join(' · ');
}

export const formatPrice = (p: DraftPrice) =>
  `$${p.amount.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(p.amount) ? 0 : 2 })} ${
    { PER_WEEK: 'per week', PER_SESSION: 'per session', PER_DAY: 'per day' }[p.unit]
  } (${p.label})`;
