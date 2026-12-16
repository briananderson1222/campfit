import { parseSnapshotSourceRef, type SnapshotStore } from '@kontourai/traverse/fetch';
import { getReviewSnapshot } from '@/lib/ingestion/review-snapshot';
import { resolveCitationText, storedPreparedArtifact } from './citation-text';
import type { CampChangeProposal } from './types';

type Evidence = Pick<CampChangeProposal, 'snapshotRef' | 'snapshotBodyHash' | 'rawExtraction'>;

// A readable capture is not itself proof of a claim. Apply still checks
// each selected excerpt and associated row citations.
export async function reviewEvidence(row: Evidence, store: SnapshotStore) {
  if (!row.snapshotRef || !row.snapshotBodyHash) return 'missingRef';
  try {
    const ref = parseSnapshotSourceRef(row.snapshotRef);
    if (!ref || ref.bodyHash !== row.snapshotBodyHash) return 'mismatch';
    const snapshot = await getReviewSnapshot(store, ref);
    if (!snapshot) return 'unavailable';
    const text = resolveCitationText({
      snapshotRef: row.snapshotRef,
      snapshot,
      preparedArtifact: storedPreparedArtifact(row.rawExtraction),
    });
    return text.ok ? 'intact' : 'unreadable';
  } catch {
    return 'unavailable';
  }
}
export type ReviewEvidence = Awaited<ReturnType<typeof reviewEvidence>>;

export async function checkReviewEvidence<T extends Evidence>(
  rows: T[],
  store: SnapshotStore,
  record: (row: T, state: ReviewEvidence) => void,
) {
  let next = 0;
  async function worker() {
    while (next < rows.length) {
      const row = rows[next++];
      record(row, await reviewEvidence(row, store));
    }
  }
  await Promise.all(Array.from({ length: Math.min(rows.length, 4) }, worker));
}
