import { workQueue } from '@kontourai/directory';
import { humanizeFieldName } from './survey-presentation';
import type { RefreshRow } from './refresh-plan';
import { lastAttempt, refreshAction, refreshNext, type NextStep } from './refresh-action';

// One starting point for staff. Outstanding work is split by who moves it
// next: a person (needs) or the scheduler (handled). Resolutions are a
// separate audit trail and never count toward outstanding work.
export const lanes = ['needs', 'handled', 'resolved'] as const;
export type Lane = (typeof lanes)[number];
export const laneTitles: Record<Lane, string> = {
  needs: 'Needs you',
  handled: 'Being handled',
  resolved: 'Resolved',
};

// Every kind has one name and one full queue, used by the board, the sidebar
// and Ask CampFit alike. A kind is added here only when a person can close
// each of its items, so nothing sits on the board forever.
export type WorkKind =
  | 'proposal'
  | 'provider'
  | 'correction'
  | 'flag'
  | 'source'
  | 'listing'
  | 'draft'
  | 'lead'
  | 'request'
  | 'monitor';
export const kindTitles: Record<WorkKind, string> = {
  proposal: 'Camp changes',
  provider: 'Provider changes',
  correction: 'Corrections',
  flag: 'Staff flags',
  source: 'Source checks',
  listing: 'Refresh problems',
  draft: 'Camp drafts',
  lead: 'Provider leads',
  request: 'Private requests',
  monitor: 'Monitored camps',
};
export const kindQueues: Record<WorkKind, string> = {
  proposal: '/admin/changes',
  provider: '/admin/provider-changes',
  correction: '/admin/changes?tab=corrections',
  flag: '/admin/flags',
  source: '/admin/source-checks',
  listing: '/admin/crawls/refresh?view=problems',
  draft: '/admin/drafts?tab=drafts',
  lead: '/admin/drafts?tab=leads',
  request: '/admin/requests',
  monitor: '/admin/crawls/refresh?view=routine',
};

export type WorkItem = {
  key: string;
  kind: WorkKind;
  title: string;
  area: string | null;
  why: string;
  /** When the item became outstanding. Null when no time was recorded. */
  since: Date | null;
  last: { at: Date; label: string } | null;
  next: NextStep;
  urgent?: boolean;
  /** A reviewer has already saved decisions on this item. */
  started?: boolean;
};

export type PendingProposal = {
  id: string;
  campId: string;
  name: string;
  area: string;
  createdAt: Date;
  fields: string[];
  started: boolean;
  runStarted: Date | null;
};
export type PendingProviderProposal = {
  id: string;
  providerId: string;
  name: string;
  area: string | null;
  createdAt: Date;
  fields: string[];
};
export type OpenCorrection = {
  provider?:boolean;
  pickup?:boolean;
  recrawlRequest?:boolean;
  feedback?:boolean;
  id: string;
  campId: string;
  name: string;
  area: string;
  type: string;
  createdAt: Date;
};
export type OpenFlag = {
  id: string;
  entityType: string;
  name: string | null;
  area: string | null;
  comment: string;
  createdAt: Date;
  href: string | null;
};
export type Deferred = { camp: string; revisit: Date; actor: string };
/** A camp that is hidden from families until staff publish or decline it. */
export type OpenDraft = {
  id: string;
  name: string;
  area: string;
  createdAt: Date | null;
  /** Pending camp changes on this draft. They are reviewed before publishing. */
  pending: number;
  city: boolean;
};
/** A provider found by discovery that staff have not added or declined. */
export type OpenLead = {
  id: string;
  name: string;
  area: string;
  createdAt: Date;
  source: string;
  duplicate: boolean;
};
/**
 * A private request for a site admin. Only its kind and fixed topic reach the
 * board. The sender and the message stay in Private requests.
 */
export type OpenRequest = {
  id: string;
  kind: 'access' | 'message';
  /** The camp for an access request. Null for a message. */
  camp: string | null;
  area: string | null;
  topic: string;
  createdAt: Date;
};

export type Resolution = {
  key: string;
  kind: 'proposal' | 'provider' | 'correction' | 'flag' | 'source' | 'recovery' | 'dates';
  title: string;
  area: string | null;
  outcome: string;
  by: string;
  automatic: boolean;
  at: Date;
  detail: string | null;
  evidence: { label: string; href: string } | null;
  trail: { label: string; href: string };
};

export type WorkInput = {
  plan: RefreshRow[];
  checks: Set<string>;
  year: number;
  proposals: PendingProposal[];
  providers: PendingProviderProposal[];
  corrections: OpenCorrection[];
  flags: OpenFlag[];
  deferred: Deferred[];
  /** Start of each listing's current run of failed crawls, when recorded. */
  failing: Map<string, Date>;
  drafts?: OpenDraft[];
  leads?: OpenLead[];
  /** Site admins only. Callers pass none for a moderator. */
  requests?: OpenRequest[];
};

const reportTypes: Record<string, string> = {
  WRONG_INFO: 'Family reported wrong information',
  MISSING_INFO: 'Family reported missing information',
  CAMP_CLOSED: 'Family reported the camp closed',
  OTHER: 'Family sent a correction',
};

// Fixed wording per topic. A request's own text never reaches the board.
const requestTopics: Record<string, string> = {
  Privacy: 'Privacy request',
  Provider: 'Provider inquiry',
  Camp: 'Camp suggestion',
};

const listingReasons = new Set(['Ages differ on the new site', 'Provider moved', 'Evidence changed or expired']);

function fieldList(fields: string[]) {
  const names = fields.map(humanizeFieldName);
  if (!names.length) return 'Proposed changes';
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) : '');
}

function byNextAuto(a: WorkItem, b: WorkItem) {
  const at = (item: WorkItem) => (item.next.kind === 'auto' ? (item.next.at?.getTime() ?? 0) : 0);
  return at(a) - at(b) || a.key.localeCompare(b.key);
}

/**
 * Classify every outstanding item exactly once. Every open proposal is listed
 * individually, even when one listing carries several. A listing with pending
 * proposals is represented by those proposals rather than a second row.
 * A draft is its own decision (publish or decline), so it is listed beside
 * its proposals. A draft that only needs an edit is the draft row alone: both
 * would open the same camp.
 */
export function buildWork(input: WorkInput) {
  const decisions = new Map(input.plan.map((row) => [row.id, refreshAction(row, input.checks.has(row.id), input.year)]));
  const rows = new Map(input.plan.map((row) => [row.id, row]));
  const deferred = new Map(input.deferred.map((d) => [d.camp, d]));
  const needs: WorkItem[] = [];
  const failures = new Set<string>();
  const handled: WorkItem[] = [];

  for (const p of input.proposals) {
    const row = rows.get(p.campId);
    const decision = decisions.get(p.campId);
    // The listing-level reason explains conflicts and moves. Field names
    // explain an ordinary proposal.
    const why =
      decision?.group === 'review' && listingReasons.has(decision.reason)
        ? decision.reason + ' · ' + fieldList(p.fields)
        : fieldList(p.fields);
    needs.push({
      key: 'proposal:' + p.id,
      kind: 'proposal',
      title: p.name,
      area: p.area,
      why,
      since: p.createdAt,
      last: row ? lastAttempt(row) : p.runStarted ? { at: p.runStarted, label: 'Crawl proposed changes' } : null,
      next: {
        kind: 'action',
        label: p.started ? 'Continue review' : 'Review evidence',
        href: '/admin/changes/' + encodeURIComponent(p.id) + '?campId=' + encodeURIComponent(p.campId),
      },
      urgent: row?.urgent,
      started: p.started,
    });
  }

  for (const p of input.providers)
    needs.push({
      key: 'provider:' + p.id,
      kind: 'provider',
      title: p.name,
      area: p.area,
      why: fieldList(p.fields),
      since: p.createdAt,
      last: null,
      next: { kind: 'action', label: 'Review provider change', href: '/admin/provider-changes/' + encodeURIComponent(p.id) },
    });

  for (const c of input.corrections)
    needs.push({
      key: 'correction:' + c.id,
      kind: 'correction',
      title: c.name,
      area: c.area,
      why: c.provider ? c.pickup ? 'Provider supplied aftercare details' : c.type==='MISSING_INFO' ? 'Provider supplied missing details'
        : c.recrawlRequest ? 'Provider requested a website recheck' : c.feedback ? 'Provider responded to a proposal' : 'Provider sent a correction'
        : reportTypes[c.type] ?? reportTypes.OTHER,
      urgent: !!c.provider,
      since: c.createdAt,
      last: rows.get(c.campId) ? lastAttempt(rows.get(c.campId)!) : null,
      // Every correction opens on itself, never on the top of the queue.
      next: { kind: 'action', label: c.provider ? 'Review provider submission' : 'Investigate correction',
        href: '/admin/changes?tab=corrections' + (c.provider ? '&origin=provider' : '') + '&report=' + encodeURIComponent(c.id) },
    });

  for (const f of input.flags)
    needs.push({
      key: 'flag:' + f.id,
      kind: 'flag',
      title: f.name ?? 'Deleted record',
      area: f.area,
      why: f.comment.length > 140 ? f.comment.slice(0, 139) + '…' : f.comment,
      since: f.createdAt,
      last: null,
      next: { kind: 'action', label: 'Resolve flag', href: '/admin/flags?flag=' + encodeURIComponent(f.id) },
    });

  const drafts = new Set((input.drafts ?? []).map((d) => d.id));
  const needsEdit = (id: string) => {
    const decision = decisions.get(id);
    return decision?.group === 'check' && decision.action === 'edit' ? decision.reason : null;
  };
  for (const d of input.drafts ?? [])
    needs.push({
      key: 'draft:' + d.id,
      kind: 'draft',
      title: d.name.trim() || 'Unnamed camp',
      area: d.area,
      why:
        'Hidden from families · ' +
        (needsEdit(d.id) ??
          (d.pending
            ? 'Review its pending changes before publishing'
            : d.city
              ? 'Check the source, then publish or decline'
              : 'City missing')),
      since: d.createdAt,
      last: rows.get(d.id) ? lastAttempt(rows.get(d.id)!) : null,
      next: { kind: 'action', label: 'Review draft', href: '/admin/camps/' + encodeURIComponent(d.id) },
    });

  for (const l of input.leads ?? [])
    needs.push({
      key: 'lead:' + l.id,
      kind: 'lead',
      title: l.name.trim() || 'Unnamed provider',
      area: l.area,
      why: (l.source.trim() || 'Discovery') + (l.duplicate ? ' · Possible duplicate of a provider' : ' · Add or decline this provider'),
      since: l.createdAt,
      last: null,
      next: {
        kind: 'action',
        label: 'Review lead',
        href: '/admin/drafts?' + new URLSearchParams({ tab: 'leads', q: l.name.trim().slice(0, 160) }),
      },
    });

  for (const r of input.requests ?? [])
    needs.push({
      key: 'request:' + r.kind + ':' + r.id,
      kind: 'request',
      title: r.kind === 'access' ? (r.camp?.trim() || 'Unnamed camp') : (requestTopics[r.topic] ?? 'Private request'),
      area: r.area,
      why:
        r.kind === 'access'
          ? 'A provider asked for access to send updates'
          : 'Reply from your mailbox, then remove the message',
      since: r.createdAt,
      last: null,
      next:
        r.kind === 'access'
          ? { kind: 'action', label: 'Review access request', href: '/admin/requests?view=access' }
          : {
              kind: 'action',
              label: 'Open request',
              href: r.topic === 'Privacy' ? '/admin/requests' : '/admin/requests?view=provider',
            },
    });

  for (const row of input.plan) {
    const decision = decisions.get(row.id)!;
    if (decision.group === 'review') continue;
    // The draft row already opens this camp for the same edit.
    if (drafts.has(row.id) && needsEdit(row.id)) continue;
    const later = deferred.get(row.id);
    const item: WorkItem = {
      key: 'listing:' + row.id,
      // A source check has its own queue. Every other check is on the refresh queue.
      kind: decision.group !== 'check' ? 'monitor' : decision.action === 'source' ? 'source' : 'listing',
      title: row.name || 'Unnamed camp',
      area: row.area,
      why: decision.reason,
      // Only a recorded failure dates a check. Unknown starts stay undated.
      since: decision.group === 'check' ? (input.failing.get(row.id) ?? null) : null,
      last: lastAttempt(row),
      next: refreshNext(row, decision),
      urgent: row.urgent,
    };
    // A staff reminder is a scheduled return, not an automatic fix.
    if (decision.group === 'routine' && later && later.revisit.getTime() > Date.now()) {
      item.why = 'Staff asked to check later · ' + decision.reason;
      item.next = { kind: 'auto', label: 'Returns to Source checks', at: later.revisit };
    }
    if (row.problem || (!row.dates && row.watch.proof[0]?.error && !row.watch.reviewed)) failures.add(item.key);
    (decision.group === 'check' ? needs : handled).push(item);
  }

  const now = Date.now();
  const { open, digest, targets } = workQueue(needs, item => ({
    state: item.started ? 'started' : 'open',
    urgent: item.urgent, since: item.since?.getTime() ?? null, tie: item.key,
    signals: {
      failure: Number(failures.has(item.key)),
      overdue: Number(!!item.since && now - item.since.getTime() > 7 * day),
      change: Number(item.kind === 'proposal' || item.kind === 'provider'),
    },
  }));
  return { needs: open, handled: handled.sort(byNextAuto), digest, targets };
}

// Kinds appear in this order everywhere, so each one is always in the same
// place on the board. Items inside a kind keep the order they were given.
export const kindOrder = Object.keys(kindTitles) as WorkKind[];

export function groupByKind(items: WorkItem[]) {
  const groups = new Map<WorkKind, WorkItem[]>();
  for (const item of items) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);
  return kindOrder.filter((kind) => groups.has(kind)).map((kind) => ({ kind, items: groups.get(kind)! }));
}

const day = 86400000;

/**
 * Current age of outstanding work. This is a snapshot, not history. Items
 * without a recorded start are reported separately rather than as new.
 */
export function ageSummary(items: WorkItem[], now = Date.now()) {
  const dated = items.filter((item) => item.since);
  const ages = dated.map((item) => Math.max(0, (now - item.since!.getTime()) / day)).sort((a, b) => a - b);
  const median = ages.length
    ? ages.length % 2
      ? ages[(ages.length - 1) / 2]
      : (ages[ages.length / 2 - 1] + ages[ages.length / 2]) / 2
    : null;
  const kinds = groupByKind(dated).map(({ kind, items: list }) => ({
    kind,
    count: list.length,
    oldest: Math.max(...list.map((item) => (now - item.since!.getTime()) / day)),
  }));
  return {
    open: items.length,
    dated: ages.length,
    undated: items.length - ages.length,
    median,
    oldest: ages.length ? ages[ages.length - 1] : null,
    over7: ages.filter((age) => age > 7).length,
    over30: ages.filter((age) => age > 30).length,
    kinds: kinds.sort((a, b) => b.oldest - a.oldest),
  };
}

export function parseLane(value: string | undefined): Lane {
  return (lanes as readonly string[]).includes(value ?? '') ? (value as Lane) : 'needs';
}
