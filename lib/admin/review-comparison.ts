import { createHash } from 'node:crypto';
import { prepareAndChunk } from '@kontourai/traverse';
import type { SnapshotStore } from '@kontourai/traverse/fetch';
import { discoveryRoot } from '@/lib/ingestion/date-links';
import { isReviewableSnapshot } from '@/lib/ingestion/review-snapshot';
import { resolveReviewExcerpt } from './review-excerpt-resolution';
import type { CampChangeProposal } from './types';

type Review = Pick<
  CampChangeProposal,
  'id' | 'campId' | 'createdAt' | 'appliedFields' | 'proposedChanges' | 'sourceUrl' | 'providerId'
>;

// Keep follow-up captures in their own namespace. They must never enter
// the extraction cache, become the proposal's evidence, or unlock approval.
export function comparisonTarget(review: Review, website: unknown) {
  if (typeof website !== 'string') return;
  const url = discoveryRoot(website.replace(/^http:\/\//, 'https://'));
  if (!url) return;
  const identity = [review.id, review.campId, review.providerId, review.sourceUrl, website];
  return { url, id: 'comparison-' + createHash('sha256').update(JSON.stringify(identity)).digest('hex') };
}

export async function reviewComparison(
  review: Review,
  website: unknown,
  store: SnapshotStore,
  now = Date.now(),
) {
  const target = comparisonTarget(review, website);
  if (!target) return;
  const page = await store.latest(target.id);
  if (!page || page.sourceId !== target.id || page.contentType !== 'html' || !isReviewableSnapshot(page))
    return;
  const at = Date.parse(page.fetchedAt);
  if (!(at > new Date(review.createdAt).getTime() && at <= now && now - at < 7 * 86400000)) return;
  const route = [...(page.redirects ?? []), page.url];
  const host = new URL(target.url).hostname.replace(/^www\./, '');
  if (
    route[0] !== target.url ||
    route.some(
      (href) => discoveryRoot(href) !== href || new URL(href).hostname.replace(/^www\./, '') !== host,
    )
  )
    return;
  const prepared = prepareAndChunk(page.body, 'html');
  if (prepared.error || !prepared.fullText.trim()) return;
  const found: string[] = [];
  const missing: string[] = [];
  const unquoted: string[] = [];
  for (const [field, diff] of Object.entries(review.proposedChanges)) {
    if (review.appliedFields?.includes(field)) continue;
    // A list's leading quote only covers the first row. Do not imply the
    // same schedule, prices, ages or hours are still being offered.
    if (
      Array.isArray(diff?.new) ||
      typeof diff?.excerpt !== 'string' ||
      !diff.excerpt.trim() ||
      (diff.sourceUrl && diff.sourceUrl !== review.sourceUrl)
    )
      unquoted.push(field);
    else if (resolveReviewExcerpt(diff.excerpt, prepared.fullText).state === 'verified') found.push(field);
    else missing.push(field);
  }
  return { at: page.fetchedAt, url: page.url, found, missing, unquoted };
}
