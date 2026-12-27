import type { Camp } from '@/lib/types';
import type { CampInput } from './adapter';
import type { ProposedChanges, FieldDiff } from '@/lib/admin/types';
import {
  projectProvenance,
  projectScheduleDomain,
  relationDomainIdentity,
  normalizeScalar,
} from './diff-policy';
import { lessSpecificName, plainLabel, sessionTitle } from './plain-label';
import { isTestimonial } from './evidence-scope';
import { compareRelation, compareValue } from './lookout-diff-adapter';

// A change to a field a reviewer approved within this window is still
// emitted, flagged `contradictsRecentApproval`, so the queue can order or
// group it. The extractor's self-reported confidence never decides whether a
// detected change reaches review: it is carried on the diff for ranking only.
const RECENT_APPROVAL_DAYS = 30;

/** Self-reported confidence for a field, or undefined when none was reported. */
function knownConfidence(confidence: Record<string, number>, field: string): number | undefined {
  const value = confidence[field];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Review signals shared by every emitted diff: the confidence when one was
 * reported (absent means unknown, not 0), and the recent-approval flag when
 * the change contradicts a value approved within RECENT_APPROVAL_DAYS.
 */
function reviewSignals(
  conf: number | undefined,
  src: { approvedAt?: string } | undefined,
  now: number,
): Pick<FieldDiff, 'confidence' | 'contradictsRecentApproval' | 'recentApprovalAt'> {
  const signals: Pick<FieldDiff, 'confidence' | 'contradictsRecentApproval' | 'recentApprovalAt'> = {};
  if (conf !== undefined) signals.confidence = conf;
  if (src?.approvedAt) {
    const daysSince = (now - new Date(src.approvedAt).getTime()) / 86400000;
    if (daysSince < RECENT_APPROVAL_DAYS) {
      signals.contradictsRecentApproval = true;
      signals.recentApprovalAt = src.approvedAt;
    }
  }
  return signals;
}

const SCALAR_FIELDS = [
  'name', 'organizationName', 'description', 'registrationStatus',
  'registrationOpenDate', 'registrationCloseDate', 'lunchIncluded', 'address', 'neighborhood',
  'city', 'websiteUrl', 'applicationUrl', 'contactEmail', 'contactPhone', 'socialLinks',
  'interestingDetails', 'paymentTerms', 'state', 'zip',
] as const;

const ARRAY_FIELDS = ['ageGroups', 'schedules', 'pricing'] as const;

const ENUM_ARRAY_FIELDS = ['campTypes', 'categories'] as const;

// A dates-only heading cannot establish which of several parallel tracks
// survived. Withhold that replacement instead of erasing the other tracks.
function preserveSessionLabels(stored: readonly unknown[], incoming: readonly unknown[]): unknown[] | null {
  const dates = (row: unknown) => {
    const { startDate, endDate } = projectScheduleDomain(row);
    return startDate && endDate ? startDate + '/' + endDate : undefined;
  };
  // Count distinct tracks only. Identical copies must still reach the
  // multiset comparison below so staff see additions and removals.
  const tracksByDate = (rows: readonly unknown[]) => {
    const distinct = new Map(rows.map(row => [JSON.stringify(projectScheduleDomain(row)), row]));
    return Map.groupBy(distinct.values(), dates);
  };
  const storedTracks = tracksByDate(stored);
  const proposedTracks = tracksByDate(incoming);
  const result = [];
  for (const row of incoming) {
    const key = dates(row);
    const existing = storedTracks.get(key);
    if (!key || !existing || !isPlainObject(row) || typeof row.label !== 'string' || !row.label.trim()) {
      result.push(row);
      continue;
    }
    const title = sessionTitle(row.label);
    const sameDates = proposedTracks.get(key)!;
    const parallel = existing.length > 1 || sameDates.length > 1;
    const fewer = sameDates.length < existing.length;
    const missingHours = !row.startTime && !row.endTime;
    if ((parallel && !title && missingHours) || (fewer && (!title || missingHours))) {
      return null;
    }
    const old = !parallel && projectScheduleDomain(existing[0]).label;
    result.push(old && (!title || title === sessionTitle(old)) ? { ...row, label: old } : row);
  }
  return result;
}

/**
 * A page that does not state a session's time is not evidence the time was
 * removed, and approving a session list writes every row's time. So a crawled
 * session with no time that is the same session as a stored one (same plain
 * label and dates, and the only stored session with them) keeps the stored
 * time, as the socialLinks merge below keeps unlinked profiles. A crawled
 * time that differs from the stored one is a change, proposed for review like
 * any other. The kept time carries no citation, so an approval does not
 * attest it again: whoever attested it before (a reviewer, a steward) still
 * stands, because the value did not change.
 */
export function keepUnstatedSessionTimes(currentItems: readonly unknown[], extractedRows: readonly unknown[]): unknown[] {
  const keyOf = (row: unknown): string => {
    const domain = projectScheduleDomain(row);
    return `${plainLabel(domain.label ?? '').toLowerCase()}|${domain.startDate ?? ''}|${domain.endDate ?? ''}`;
  };
  const stored = new Map<string, Record<string, unknown>[]>();
  for (const row of currentItems) {
    if (!isPlainObject(row)) continue;
    const key = keyOf(row);
    stored.set(key, [...(stored.get(key) ?? []), row]);
  }
  const incomingCounts = new Map<string, number>();
  for (const row of extractedRows) {
    const key = keyOf(row);
    incomingCounts.set(key, (incomingCounts.get(key) ?? 0) + 1);
  }
  return extractedRows.map((row) => {
    if (!isPlainObject(row)) return row;
    const key = keyOf(row);
    const matches = stored.get(key) ?? [];
    const only = matches.length === 1 ? matches[0]! : null;
    const result = { ...row };
    if (row.startTime == null && row.endTime == null && only && typeof only.startTime === 'string' &&
      typeof only.endTime === 'string' && only.startTime.trim() && only.endTime.trim()) {
      result.startTime = only.startTime;
      result.endTime = only.endTime;
    }
    // Grades or ages entered for a session stay unless the page states its own.
    for (const [low, high] of [['minGrade', 'maxGrade'], ['minAge', 'maxAge']] as const) {
      if (row[low] == null && row[high] == null && only && typeof only[low] === 'number' && typeof only[high] === 'number') {
        result[low] = only[low];
        result[high] = only[high];
      }
    }
    // Carry care hours only for the same session, never across simultaneous tracks.
    const same = only && incomingCounts.get(key) === 1 ? [only] : matches.filter(candidate =>
      candidate.startTime === row.startTime && candidate.endTime === row.endTime && row.startTime && row.endTime);
    if (same.length === 1) {
      for (const field of ['earlyDropOff', 'latePickup']) {
        const value = same[0]![field];
        if (result[field] == null && typeof value === 'string' && value.trim()) result[field] = value;
      }
    }
    return result;
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function computeDiff(
  current: Camp,
  extracted: Partial<CampInput>,
  confidence: Record<string, number>,
  excerpts: Record<string, string> = {},
  fieldSources: Record<string, { approvedAt?: string }> = {},
  sourceUrl = '',
  locators: Record<string, string> = {},
  rowCitations: Record<string, { excerpt: string; locator?: string }[]> = {},
  warnings: string[] = [],
): ProposedChanges {
  const changes: ProposedChanges = {};
  const now = Date.now();
  const fromReview = (field: string) => isTestimonial(excerpts[field] ?? '') ||
    rowCitations[field]?.some(row => isTestimonial(row.excerpt));

  // Scalar fields
  for (const field of SCALAR_FIELDS) {
    if (fromReview(field)) continue;
    const conf = knownConfidence(confidence, field);

    let extractedVal = (extracted as Record<string, unknown>)[field];
    if (extractedVal === undefined || extractedVal === null) continue;

    const currentVal = (current as unknown as Record<string, unknown>)[field];
    if (field === 'name' && lessSpecificName(currentVal, extractedVal)) {
      warnings.push('Kept the more specific listing name. Check the provider and venue before renaming.');
      continue;
    }
    // A page that links only some of a camp's profiles is not evidence the
    // others were removed, and approving replaces the stored object. Extracted
    // links are therefore merged over the current ones, never substituted.
    if (field === 'socialLinks' && isPlainObject(extractedVal) && isPlainObject(currentVal)) {
      extractedVal = { ...currentVal, ...extractedVal };
    }

    const comparison = compareValue(currentVal, extractedVal, normalizeScalar);
    if (comparison.changed && comparison.change) {
      const isEmpty = currentVal === null || currentVal === undefined || currentVal === '';
      changes[field] = {
        ...comparison.change,
        ...reviewSignals(conf, fieldSources[field], now),
        mode: isEmpty ? 'populate' : 'update',
        ...projectProvenance({ excerpt: excerpts[field], sourceUrl, locator: locators[field] }),
      };
    }
  }

  // Enum array fields (campTypes, categories) — support string or array from LLM
  for (const field of ENUM_ARRAY_FIELDS) {
    if (fromReview(field)) continue;
    const conf = knownConfidence(confidence, field);

    let extractedVal = (extracted as Record<string, unknown>)[field];
    if (extractedVal === undefined || extractedVal === null) continue;

    // If LLM returned a single string, wrap in array
    if (typeof extractedVal === 'string') extractedVal = [extractedVal];
    if (!Array.isArray(extractedVal) || extractedVal.length === 0) continue;

    const currentArr = (current as unknown as Record<string, unknown>)[field];
    const currentItems = Array.isArray(currentArr) ? currentArr : [];

    const comparison = compareValue(currentItems, extractedVal, normalizeScalar);
    if (comparison.changed && comparison.change) {
      const isEmpty = currentItems.length === 0;
      changes[field] = {
        ...comparison.change,
        ...reviewSignals(conf, fieldSources[field], now),
        mode: isEmpty ? 'populate' : 'update',
        ...projectProvenance({ excerpt: excerpts[field], sourceUrl, locator: locators[field] }),
        ...(rowCitations[field] ? { rowCitations: rowCitations[field] } : {}),
      };
    }
  }

  // Array fields — detect full replace vs additive
  for (const field of ARRAY_FIELDS) {
    if (fromReview(field)) continue;
    const conf = knownConfidence(confidence, field);

    const extractedValue = (extracted as Record<string, unknown>)[field];
    if (!Array.isArray(extractedValue) || extractedValue.length === 0) continue;

    const currentArr = (current as unknown as Record<string, unknown>)[field];
    const currentItems = Array.isArray(currentArr) ? currentArr : [];
    let extractedArr = extractedValue;
    if (field === 'schedules') {
      const labeled = preserveSessionLabels(currentItems, extractedValue);
      if (!labeled) {
        warnings.push('Session change withheld. Check the separate sessions sharing these dates and their hours.');
        continue;
      }
      extractedArr = keepUnstatedSessionTimes(currentItems, labeled);
    }
    const identity = relationDomainIdentity(field);

    // One Lookout multiset call supplies equality and additive/replace facts.
    const relation = compareRelation(currentItems, extractedArr, identity);
    if (relation.changed && relation.change) {
      // Check if extracted is purely additive (all current items still present)
      const isAdditive = currentItems.length > 0 &&
        relation.allCurrentRetained &&
        extractedArr.length > currentItems.length &&
        relation.hasNovelCandidate;

      changes[field] = {
        ...relation.change,
        ...reviewSignals(conf, fieldSources[field], now),
        mode: currentItems.length === 0 ? 'populate' : isAdditive ? 'add_items' : 'update',
        ...projectProvenance({ excerpt: excerpts[field], sourceUrl, locator: locators[field] }),
        ...(rowCitations[field] ? { rowCitations: rowCitations[field] } : {}),
      };
    }
  }

  return changes;
}

/**
 * Mean of the diffs' reported confidences, for queue ordering. Diffs with no
 * reported confidence are left out of the mean; when none reported one, the
 * result is 0 so an all-unknown proposal sorts with the least confident.
 */
export function computeOverallConfidence(proposedChanges: ProposedChanges): number {
  const known = (Object.values(proposedChanges) as FieldDiff[])
    .map((d) => d.confidence)
    .filter((c): c is number => typeof c === 'number');
  if (known.length === 0) return 0;
  const avg = known.reduce((sum, c) => sum + c, 0) / known.length;
  return Math.round(avg * 100) / 100;
}
