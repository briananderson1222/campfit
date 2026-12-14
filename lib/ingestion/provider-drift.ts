import { createHash } from 'node:crypto';
import { fetchSource } from '@kontourai/forage/fetch';
import { buildSnapshotSourceRef, createInMemorySnapshotStore, toForageFetchOptions } from '@kontourai/traverse/fetch';
import type { FetchSourceOptions, SnapshotStore } from '@kontourai/traverse/fetch';
import type { IngestionSourceConfig } from './sources';
import type { TraversePipelineSourceResult } from './traverse-pipeline';
import { runLookoutCheck } from './lookout-check-adapter';
import { providerSourceToLookoutSource } from './lookout-sources';

// A validator for the HTML at the starting URL cannot cover linked pages
// or the result of running JavaScript. Only check single, plain pages.
export function canCheckProviderPage(src: IngestionSourceConfig) {
  return !src.render && (src.maxPages ?? 1) <= 1 && (src.maxDepth ?? 0) <= 0;
}

export async function checkProviderPage(src: IngestionSourceConfig, store: SnapshotStore, options?: FetchSourceOptions) {
  // Keep validators separate from the review evidence. A CHECK may succeed
  // while the subsequent fetch, extraction or review write fails. Stage it
  // until all items from the same page have reached their destinations.
  const source = providerSourceToLookoutSource(src);
  const id = 'campfit-processed:' + createHash('sha256').update(JSON.stringify([src.key, src.url, !!src.catalog])).digest('hex');
  const staged = createInMemorySnapshotStore();
  const result = await runLookoutCheck({ ...source, id }, {
    store: { ...staged, latest: key => store.latest(key) },
    fetchSource,
    fetchOptions: toForageFetchOptions(options),
  });
  return {
    result,
    async recordSuccess(read: TraversePipelineSourceResult) {
      if (result.kind === 'error' || !read.ok || read.incomplete || read.rendered || read.shellEscalation ||
          read.unroutedPrograms || !read.snapshotRef || !read.itemCount || read.routedProposalIds.length !== read.itemCount) return;
      const checked = await staged.latest(id);
      if (!checked) return;
      const extracted = await store.latest(src.key);
      if (!extracted || buildSnapshotSourceRef(extracted) !== read.snapshotRef ||
          extracted.url !== checked.url || extracted.bodyHash !== checked.bodyHash ||
          extracted.body !== checked.body || extracted.contentType !== checked.contentType) return;
      await store.put(checked);
    },
  };
}
