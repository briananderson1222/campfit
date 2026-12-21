import type { RolloutViewer } from './rollout';

/**
 * One viewer lookup shared by the pilot reads of a single request. Nothing
 * runs until a read actually needs the viewer (so switched-off pilots add no
 * reads), and every later caller gets the same promise. Create it inside the
 * request handler or page: never at module scope, never across requests.
 */
export function lazyViewer(load: () => Promise<RolloutViewer>): () => Promise<RolloutViewer> {
  let viewer: Promise<RolloutViewer> | null = null;
  return () => (viewer ??= load());
}
