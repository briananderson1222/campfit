/**
 * decided-changes.ts — do not ask a reviewer the same question about the same page.
 *
 * An approval changes the camp, so the next crawl reads the page once more
 * (crawl-pipeline.ts, `skipEligibleFingerprint`). A model then words a value
 * differently, or leaves a list entry out, and the diff reports a change to a
 * field the reviewer has just approved from that very text.
 *
 * A change is withheld only when a reviewer decided the field on this same
 * page text: the field was approved in review (`fieldSources[field]
 * .approvedAt`), or the reviewer kept the listing's value over the suggestion
 * (`reviewKept[field]`), and the page text this crawl read in full is the
 * text that proposal was read from in full (the same content fingerprint,
 * which also covers the schema, the hints and the provider). Once the text differs in any way, everything the model reports
 * as different is proposed: no narrower comparison (same excerpt, same row
 * labels) can show that a value did not change.
 *
 * Known limit: if a complete read missed something and the reviewer approved
 * it, a later read of the same text that finds it is withheld too. It is
 * named on the crawl log (`notProposedAgain`), and a manual edit or a
 * reviewer's recrawl after any page change lifts it.
 */
import { sameReviewEvidence } from '@kontourai/survey';
import type { ProposedChanges } from '@/lib/admin/types';

/** A camp's `fieldSources` entry, as review-apply writes it on approval. */
export interface DecidedFieldSource {
  subject?: string;
  field?: string;
  approvedAt?: string;
  excerpt?: string | null;
  /** Fingerprint of the page text the approved proposal was read from, in full (content-fingerprint.ts). Absent on older approvals, after a manual edit, and for an approval made from an incomplete read. */
  contentFingerprint?: string | null;
}

/** A camp's `reviewKept` entry, as review-apply writes it when a reviewer keeps the listing's value. */
export interface KeptField {
  at?: string;
  fingerprint?: string | null;
}

export interface DecidedChange {
  field: string;
  approvedAt: string;
  /** The reviewer kept the listing's value. Otherwise they approved the suggestion. */
  kept?: boolean;
}

/**
 * Split a computed diff into the changes to propose and the ones a reviewer
 * already decided from this same page text.
 *
 * `completeReadFingerprint` is the fingerprint of the text this crawl read,
 * and must be passed only for a complete read.
 */
export function withholdDecidedChanges(
  changes: ProposedChanges,
  fieldSources: Readonly<Record<string, DecidedFieldSource | undefined>>,
  completeReadFingerprint?: string,
  subject = 'camp',
  reviewKept: Readonly<Record<string, KeptField | undefined>> = {},
): { changes: ProposedChanges; decided: DecidedChange[]; warnings: string[] } {
  const kept: ProposedChanges = {};
  const decided: DecidedChange[] = [];
  for (const [field, diff] of Object.entries(changes)) {
    const source = fieldSources[field];
    if (source?.approvedAt && sameReviewEvidence(
      // Historical decisions were scoped by Camp.id and the JSON field key.
      { subject: source.subject ?? subject, field: source.field ?? field, fingerprint: source.contentFingerprint },
      { subject, field, fingerprint: completeReadFingerprint },
    )) {
      decided.push({ field, approvedAt: source.approvedAt });
    } else if (reviewKept[field]?.at && sameReviewEvidence(
      { subject, field, fingerprint: reviewKept[field]!.fingerprint },
      { subject, field, fingerprint: completeReadFingerprint },
    )) {
      decided.push({ field, approvedAt: reviewKept[field]!.at!, kept: true });
    } else {
      kept[field] = diff;
    }
  }
  const warnings = decided.map((item) => item.kept
    ? `${item.field}: not proposed again — the page text is unchanged since a reviewer kept the listing's value on ${item.approvedAt.slice(0, 10)}`
    : `${item.field}: read differently this time but not proposed again — the page text is unchanged since a reviewer approved this field on ${item.approvedAt.slice(0, 10)}`);
  return { changes: kept, decided, warnings };
}
