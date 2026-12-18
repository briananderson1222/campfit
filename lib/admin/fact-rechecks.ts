import { fieldRechecks } from '@kontourai/directory';
import { programReader } from '@/lib/ingestion/date-programs';
import { ageCheck, openingCheck, sectionReader, venueReader } from '@/lib/ingestion/program-headings';

// Facts a complete page read confirms, named as review fields.
export const recheckedFacts = [
  'schedules',
  'ageGroups',
  'pricing',
  'registrationStatus',
  'registrationOpenDate',
  'registrationCloseDate',
  'description',
] as const;

// A pending review on any of these holds every automatic observation.
export const identityFields = [
  'name',
  'organizationName',
  'providerId',
  'websiteUrl',
  'applicationUrl',
  'address',
  'city',
  'state',
  'zip',
  'communitySlug',
  'campType',
  'campTypes',
];

// Limited readers confirm only what they compare. Unknown models are
// ordinary full extractions. A partial read confirms nothing.
const limited: Record<string, readonly string[]> = {
  ['traverse:' + programReader]: ['schedules'],
  [ageCheck]: ['ageGroups'],
  [openingCheck]: ['registrationOpenDate'],
  ['traverse:' + sectionReader]: ['ageGroups'],
  ['traverse:' + venueReader]: ['ageGroups', 'schedules', 'pricing'],
};

export type CrawlRead = {
  at: string | Date; status: string | null; model: string | null; partial: boolean; url: string | null;
  /** Set on a focused recheck: the only facts it asked for. */
  facts?: string[] | null;
  /** Answer tokens the read used. Null when it did not reach the model, and on reads logged before it was recorded. */
  tokens?: number | null;
  /** What the read's cost is worked out from, beside its answer tokens (model-prices.ts). */
  billed?: string | null;
  input?: number | null;
  cached?: number | null;
  cacheWrites?: number | null;
};

// A focused recheck confirms only the facts it asked for, never the whole
// page, even when it asked for every one of them.
function covers(read: Pick<CrawlRead, 'model' | 'partial' | 'facts'>): readonly string[] {
  if (read.partial) return [];
  if (Array.isArray(read.facts)) return recheckedFacts.filter((f) => read.facts!.includes(f));
  return read.model && Object.hasOwn(limited, read.model) ? limited[read.model] : recheckedFacts;
}

// The full read is due early only when every condition holds:
//  - the newest reads form one uninterrupted run on this exact URL (a read
//    of any other URL ends the evidence, so switching away and back never
//    bridges an older read), and that run holds a complete full read,
//  - exactly one later attempt exists and it succeeded but was limited or
//    partial (so a failing source keeps its normal backoff, and at most one
//    extra read follows each complete one),
//  - that later read was not itself a focused recheck (a recheck never
//    leads to another early read; the next read is the routine full one),
//  - one of the facts that later read did not confirm has expired and no
//    pending review touches it or the listing's identity.
// Malformed history, a read in the future or two reads at the same time
// fail closed. Otherwise the ordinary interval stands. Returns the
// confirmation time to schedule from, or null.
export function factRecheck(input: {
  reads: readonly CrawlRead[] | null | undefined;
  url: string | null;
  now: number;
  maxAge: number;
  reviews: readonly (readonly string[])[];
}) {
  if (!input.url || !Number.isFinite(input.now)) return null;
  const all: (CrawlRead & { time: number })[] = [];
  for (const r of input.reads ?? []) {
    const time = r && (typeof r.at === 'string' || r.at instanceof Date) ? new Date(r.at).getTime() : NaN;
    const facts = r?.facts;
    if (
      !Number.isFinite(time) || time > input.now ||
      (r.status !== null && typeof r.status !== 'string') ||
      (r.model !== null && typeof r.model !== 'string') ||
      typeof r.partial !== 'boolean' ||
      (r.url !== null && typeof r.url !== 'string') ||
      (facts != null && (!Array.isArray(facts) || facts.some((f) => typeof f !== 'string')))
    )
      return null;
    all.push({ ...r, time });
  }
  all.sort((a, b) => b.time - a.time);
  if (all.some((r, i) => i > 0 && r.time === all[i - 1].time)) return null;
  const end = all.findIndex((r) => r.url !== input.url);
  const reads = end < 0 ? all : all.slice(0, end);
  const ok = (r: (typeof reads)[number]) => r.status === 'ok' || r.status === 'no_changes';
  const fullIndex = reads.findIndex((r) => ok(r) && covers(r) === recheckedFacts);
  if (fullIndex !== 1 || !ok(reads[0]) || reads[0].facts != null) return null;
  const checked = new Map<string, number>();
  for (const read of reads.slice(0, 2).reverse())
    for (const field of covers(read)) checked.set(field, read.time);
  const result = fieldRechecks(
    recheckedFacts.map((field) => ({ field, checked: checked.get(field) ?? null, maxAge: input.maxAge })),
    { now: input.now, reviews: input.reviews, identity: identityFields },
  );
  if (!result.recheck.length) return null;
  return { fields: result.recheck, held: result.held, from: Math.min(...result.recheck.map((f) => checked.get(f)!)) };
}
