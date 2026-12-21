/**
 * Camp staffing facts a reviewer read on the camp's own site: a director lead,
 * the program's phone line or inbox, staff ratios and qualifications.
 *
 * Records live in data/staffing/reviewed.json and are written by hand. A record
 * applies to a camp only when it names the camp's exact slug and website, cites
 * an https page on that website, and was checked within the last year.
 *
 * Families never see a person's name: `familyStaffing` drops the director and
 * any program detail that mentions them. Admins see the full record and can add
 * the director to the camp's staff themselves; nothing here creates people.
 */
import reviewed from '@/data/staffing/reviewed.json';
import { denverDate } from '@/lib/types';

export type ReviewedStaffing = {
  slugs: string[];
  websiteUrl: string;
  source: string;
  checkedOn: string;
  director?: string;
  phone?: string;
  email?: string;
  ratio?: string;
  qualifications?: string;
};

/** Why a record names this camp but is not shown. */
export type StaffingIssue = 'website' | 'source' | 'date' | 'stale';

export type StaffingReview =
  | { status: 'ok'; record: ReviewedStaffing }
  | { status: StaffingIssue; record: ReviewedStaffing };

/** What a family page may show. No person's name is ever part of it. */
export type FamilyStaffing = {
  phone?: string;
  email?: string;
  ratio?: string;
  qualifications?: string;
  source: string;
  checkedOn: string;
};

const MAX_TEXT = 400;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function text(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean && clean.length <= max ? clean : undefined;
}

/** Keeps only well-formed records, so one bad hand edit hides one entry, not the feature. */
export function parseStaffing(input: unknown): ReviewedStaffing[] {
  if (!Array.isArray(input)) return [];
  const out: ReviewedStaffing[] = [];
  for (const row of input) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const slugs = Array.isArray(r.slugs) ? r.slugs.filter((s): s is string => typeof s === 'string' && s.length > 0) : [];
    const websiteUrl = text(r.websiteUrl, 2048);
    const source = text(r.source, 2048);
    const checkedOn = text(r.checkedOn, 10);
    if (!slugs.length || !websiteUrl || !source || !checkedOn) continue;
    const record: ReviewedStaffing = { slugs, websiteUrl, source, checkedOn };
    for (const key of ['director', 'phone', 'email', 'ratio', 'qualifications'] as const) {
      const value = text(r[key], key === 'director' ? 120 : MAX_TEXT);
      if (value) record[key] = value;
    }
    out.push(record);
  }
  return out;
}

const RECORDS = parseStaffing(reviewed as unknown);

function httpsUrl(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** One spelling per page: no fragment, no trailing slash. Host case is already folded by URL. */
function samePage(a: URL, b: URL): boolean {
  const key = (u: URL) => `${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  return key(a) === key(b);
}

const bareHost = (host: string) => host.replace(/^www\./, '');

/** The source is on the camp's website: the same host or one of its subdomains. */
function onSite(source: URL, website: URL): boolean {
  const site = bareHost(website.hostname);
  const host = bareHost(source.hostname);
  return host === site || host.endsWith('.' + site);
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** The same calendar day one year earlier (Feb 29 falls back to Feb 28). */
function yearBefore(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const back = new Date(Date.UTC(y - 1, m - 1, d));
  if (back.getUTCMonth() !== m - 1) back.setUTCDate(0);
  return back.toISOString().slice(0, 10);
}

function check(record: ReviewedStaffing, website: URL | null, today: string): StaffingReview['status'] {
  const listed = httpsUrl(record.websiteUrl);
  if (!website || !listed || !samePage(listed, website)) return 'website';
  const source = httpsUrl(record.source);
  if (!source || !onSite(source, website)) return 'source';
  if (!validDate(record.checkedOn) || record.checkedOn > today) return 'date';
  if (record.checkedOn < yearBefore(today)) return 'stale';
  return 'ok';
}

/**
 * The reviewed record for this camp, for the admin record page. A usable record
 * wins over one with an issue; among equals, the most recently checked.
 */
export function reviewStaffing(
  camp: { slug: string; websiteUrl?: string | null },
  opts: { records?: ReviewedStaffing[]; today?: string } = {},
): StaffingReview | null {
  const records = opts.records ?? RECORDS;
  const today = opts.today ?? denverDate();
  const website = httpsUrl(camp.websiteUrl);
  const named = records
    .filter(r => r.slugs.includes(camp.slug))
    .map(record => ({ status: check(record, website, today), record }) as StaffingReview)
    .sort((a, b) => Number(b.status === 'ok') - Number(a.status === 'ok') || b.record.checkedOn.localeCompare(a.record.checkedOn));
  return named[0] ?? null;
}

/** Name parts long enough to be telling; initials and particles are skipped. */
function nameParts(name: string | undefined): string[] {
  return (name ?? '').toLowerCase().split(/[^\p{L}'-]+/u).filter(part => part.length >= 3);
}

const mentions = (value: string, parts: string[]) => {
  const lower = value.toLowerCase();
  return parts.some(part => lower.includes(part));
};

/** A program inbox on the camp's own domain, not an address named after the director. */
function programEmail(email: string | undefined, website: URL, parts: string[]): string | undefined {
  if (!email) return undefined;
  const match = /^([^\s@]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(email);
  if (!match) return undefined;
  const [, local, domain] = match;
  const site = bareHost(website.hostname);
  const host = domain.toLowerCase();
  if (host !== site && !host.endsWith('.' + site)) return undefined;
  return mentions(local, parts) ? undefined : email;
}

function programPhone(phone: string | undefined): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 || (digits.length === 11 && digits.startsWith('1')) ? phone : undefined;
}

/**
 * The family view of this camp's reviewed staffing, or null when there is
 * nothing current to show. The director's name never leaves this function.
 */
export function familyStaffing(
  camp: { slug: string; websiteUrl?: string | null },
  opts: { records?: ReviewedStaffing[]; today?: string } = {},
): FamilyStaffing | null {
  const review = reviewStaffing(camp, opts);
  if (review?.status !== 'ok') return null;
  const { record } = review;
  const website = httpsUrl(camp.websiteUrl)!;
  const parts = nameParts(record.director);
  const clean = (value: string | undefined) => (value && !mentions(value, parts) ? value : undefined);
  const out: FamilyStaffing = { source: record.source, checkedOn: record.checkedOn };
  const phone = programPhone(record.phone);
  const email = programEmail(record.email, website, parts);
  const ratio = clean(record.ratio);
  const qualifications = clean(record.qualifications);
  if (phone) out.phone = phone;
  if (email) out.email = email;
  if (ratio) out.ratio = ratio;
  if (qualifications) out.qualifications = qualifications;
  return phone || email || ratio || qualifications ? out : null;
}

/** The note saved with a staff role added from a reviewed record. */
export function staffingExcerpt(record: ReviewedStaffing): string {
  return [
    record.director && `Director: ${record.director}`,
    record.ratio && `Ratio: ${record.ratio}`,
    record.qualifications && `Qualifications: ${record.qualifications}`,
    `Reviewed on the camp's site ${record.checkedOn}`,
  ].filter(Boolean).join(' · ');
}

/**
 * What the admin record page passes to its client panel. Built on the server so
 * the reviewed file itself is never bundled into browser code.
 */
export type StaffingLead = ReviewedStaffing & { status: StaffingReview['status']; excerpt: string };

export function staffingLead(
  camp: { slug: string; websiteUrl?: string | null },
  opts: { records?: ReviewedStaffing[]; today?: string } = {},
): StaffingLead | null {
  const review = reviewStaffing(camp, opts);
  return review && { ...review.record, status: review.status, excerpt: staffingExcerpt(review.record) };
}
