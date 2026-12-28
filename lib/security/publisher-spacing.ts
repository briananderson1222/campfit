// The iD Tech crawler policy asks for two seconds between requests.
// Share one clock per process across readers and aliases. A retry or redirect
// can make several requests even when the source is a single page.
let nextRead = 0;
export async function waitForPublisher(hostname: string, signal?: AbortSignal): Promise<void> {
  if (!/(^|\.)idtech\.com\.?$/i.test(hostname)) return;
  for (;;) {
    signal?.throwIfAborted();
    const now = performance.now();
    if (now >= nextRead) {
      nextRead = now + 2000;
      return;
    }
    // Another reader can claim the slot while this one sleeps.
    await new Promise<void>(resolve => setTimeout(resolve, Math.ceil(nextRead - now)));
  }
}
