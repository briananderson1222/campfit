// Always send the observed run and website. The route checks both against
// the current listing and rejects retries while a proposal is open.
export async function retryCrawl(
  campId: string,
  failedRunId: string,
  websiteUrl: string,
  mode: 'full' | 'dates' | 'default',
) {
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
  if (!response.ok || !body?.runId) throw new Error(body?.error ?? 'Failed to retry crawl');
  return body.runId as string;
}
