import { recoveryPreference, type RecoveryRead } from '@kontourai/directory';

// How the saved provider page was read on one date check. 'static' is the
// ordinary request, which may still escalate to a browser for an empty
// shell. 'browser' renders the page directly. Both keep robots and the
// guarded fetch. A required browser is never optional.
export const readMethods = ['static', 'browser'] as const;
export type ReadMethod = (typeof readMethods)[number];
export type MethodRead = { method: ReadMethod; outcome: RecoveryRead['outcome'] };

// One bound DateWatch row, reduced to the saved page's read record.
export type WatchRead = { at: string | Date; source?: unknown; reads?: unknown };

export const readEvidenceAge = 90 * 86400000;

// The fingerprint changes with the saved page and with a staff decision to
// require a browser, so either one restarts the evidence.
export function readSource(root: string, requiresRender: boolean) {
  return root + '|' + (requiresRender ? 'browser-required' : 'auto');
}

function validRead(read: unknown): read is MethodRead {
  const r = read as MethodRead;
  return !!r && readMethods.includes(r.method) && ['complete', 'partial', 'failed'].includes(r.outcome);
}

// Only rows written with an explicit method record count. Older rows cannot
// say whether a rendered page came from a required or an automatic browser.
export function recoveryReads(history: readonly WatchRead[] | null | undefined): RecoveryRead[] {
  return (history ?? []).flatMap((row) => {
    const at = new Date(row.at).getTime();
    if (!Number.isFinite(at) || typeof row.source !== 'string' || !Array.isArray(row.reads)) return [];
    return row.reads.filter(validRead).map((read) => ({ source: row.source as string, method: read.method, at, outcome: read.outcome }));
  });
}

// Prefer a method only after repeated complete reads of the same page.
// Every available method stays in the order so a failure can fall back.
export function readPlan(input: {
  root: string | null;
  requiresRender: boolean;
  history: readonly WatchRead[] | null | undefined;
  now: number;
}) {
  if (input.requiresRender) return { order: ['browser'] as ReadMethod[], status: 'required' as const };
  const fallback = ['static', 'browser'] as ReadMethod[];
  if (!input.root) return { order: fallback, status: 'insufficient' as const };
  const source = readSource(input.root, false);
  const reads = recoveryReads(input.history);
  const result = recoveryPreference(reads, { source, methods: readMethods, now: input.now, maxAge: readEvidenceAge });
  if (result.preferred !== 'browser') return { order: result.order as ReadMethod[], status: result.status };
  // Going straight to a browser skips the ordinary request. Keep doing so
  // only while that request recently returned a shell. Otherwise use the
  // ordinary order once, so a page that no longer needs scripts is noticed.
  const current = reads.filter((r) => r.at <= input.now).sort((a, b) => a.at - b.at);
  const start = current.findLastIndex((r) => r.source !== source) + 1;
  const ordinary = current.slice(start).filter((r) => r.method === 'static').at(-1);
  return ordinary && ordinary.outcome !== 'complete' && input.now - ordinary.at <= reprobeAge
    ? { order: result.order as ReadMethod[], status: 'preferred' as const }
    : { order: fallback, status: 'reprobe' as const };
}

export const reprobeAge = 30 * 86400000;

// Record what the saved page's read actually did. A rendered result from the
// ordinary request means the request returned a shell and a browser finished.
export function staticOutcome(page: { error?: string; ref?: string; rendered?: boolean }, renderer: boolean): MethodRead[] {
  if (page.ref && !page.error)
    return page.rendered
      ? [{ method: 'static', outcome: 'partial' }, { method: 'browser', outcome: 'complete' }]
      : [{ method: 'static', outcome: 'complete' }];
  if (page.error === 'browser')
    return renderer
      ? [{ method: 'static', outcome: 'partial' }, { method: 'browser', outcome: 'failed' }]
      : [{ method: 'static', outcome: 'partial' }];
  return [{ method: 'static', outcome: 'failed' }];
}

export function browserOutcome(page: { error?: string; ref?: string }): MethodRead[] {
  return [{ method: 'browser', outcome: page.ref && !page.error ? 'complete' : 'failed' }];
}

// Only a failure of the browser itself may fall back. A blocked, missing,
// redirected or rejected page is a property of the source, not the method.
export function browserFallback(error?: string) {
  return !!error && ['browser', 'adapter-error', 'timeout', 'unreadable'].includes(error);
}
