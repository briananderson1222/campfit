/** How long a click waits for its crawl to start before pointing to all crawls. */
const WAIT_MS = 30_000;

// Always send the observed run and website. The route checks both against
// the current listing and rejects retries while a proposal is open.
/** Asks for the retry and returns where to follow it. */
export async function retryCrawl(
  campId: string,
  failedRunId: string,
  websiteUrl: string,
  mode: 'full' | 'dates' | 'default',
  everyMs = 2000,
): Promise<string> {
  const response = await fetch('/api/admin/camps/' + encodeURIComponent(campId) + '/crawl', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      failedRunId,
      websiteUrl,
      ...(mode === 'full' ? { fullRecrawl: true } : mode === 'dates' ? { datesOnly: true } : {}),
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.waiting?.id) throw new Error(body?.error ?? 'Failed to retry crawl');
  for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
    await new Promise((resolve) => setTimeout(resolve, everyMs));
    // A missed check is not a stopped crawl. Look again.
    const request = await fetch('/api/admin/crawl/request/' + body.waiting.id)
      .then((answer) => (answer.ok ? answer.json() : null), () => null) as { runId: string | null; error: string | null } | null;
    if (request?.runId) return '/admin/crawls?runId=' + encodeURIComponent(request.runId);
    if (request?.error) throw new Error(request.error);
  }
  return '/admin/crawls';
}
