import type { Snapshot, SnapshotStore } from '@kontourai/traverse/fetch';
import { isSnapshotIntact } from './snapshot-integrity';

export type CaptureIdentity = Pick<Snapshot, 'sourceId' | 'bodyHash' | 'fetchedAt' | 'url'>;
export type CaptureStore = SnapshotStore & {
  getCapture?: (ref: CaptureIdentity) => Promise<Snapshot | undefined>;
};

/** A later fetch of identical bytes is a different capture. */
export async function getReviewSnapshot(store: CaptureStore, ref: CaptureIdentity): Promise<Snapshot | undefined> {
  if (!/^[a-f0-9]{64}$/.test(ref.bodyHash)) return undefined;
  const matches = (item: Snapshot) => item.sourceId === ref.sourceId && item.url === ref.url &&
    item.fetchedAt === ref.fetchedAt && item.bodyHash === ref.bodyHash && isSnapshotIntact(item);
  const snapshot = store.getCapture ? await store.getCapture(ref) : await store.get(ref.sourceId, ref.bodyHash);
  if (snapshot && matches(snapshot)) return snapshot;
  if (!store.getCapture && snapshot && snapshot.fetchedAt !== ref.fetchedAt) {
    return (await store.list(ref.sourceId)).find(matches);
  }
  return undefined;
}
