// The provider accepted the request without returning a completed schedule.
export const schedulePending = 'http-error: HTTP 202. Schedule response pending.';
// Preserve the status for diagnostics. Only these exact date-check errors
// qualify for a manual retry, never arbitrary HTTP failures from a full crawl.
const incompleteDocuments = new Map([
  [204, 'http-error: HTTP 204. Empty schedule response.'],
  [205, 'http-error: HTTP 205. Empty schedule response.'],
  [206, 'http-error: HTTP 206. Partial schedule response.'],
]);

export function incompleteScheduleError(status?: number) {
  return status === undefined ? undefined : incompleteDocuments.get(status);
}

export function incompleteScheduleStatus(error: string) {
  for (const [status, message] of incompleteDocuments) if (message === error) return status;
}
