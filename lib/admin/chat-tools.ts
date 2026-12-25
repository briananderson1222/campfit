import type { AdminAccess } from './access';
import type { ChatCard, ChatReport, ToolName } from './chat-types';
import { LISTING_QUERY_MAX } from './chat-reports';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { directory, statewide } from '@/lib/communities';
import { summerYear } from '@/lib/types';
import { operationSummary } from './operations';
import { coverageSummary, refreshPlan } from './refresh-plan';
import { refreshAction, refreshEvidenceHref, refreshTarget } from './refresh-action';
import { ageSummary, buildWork, kindQueues, kindTitles, type WorkItem } from './work-queue';
import {
  failingSince,
  openCorrections,
  pendingProposals,
  pendingProviderProposals,
  workInput,
} from './work-repository';
import { sourceReviewIds } from './source-decisions';
import { extractionCost, providerFailures, recoveryMetric, share, tokensPerSuccess } from './outcome-metrics';
import { getSchedule } from './schedule-repository';
import { recentIntake, scoreIntake } from './link-intake';
import { getRecentCrawlRuns } from './crawl-repository';
import { getVerifiedCoverageMetric } from './metrics-repository';
import { runOutcome } from '@/app/admin/crawls/camp-log-view';

// Read-only reports for the admin chat. Every figure comes from the same
// helpers as the Work and Insights pages, with the same community scope. Rows carry
// only a short cleaned listing name, fixed vocabulary and counts. Never
// comments, notes, people, email, raw errors or external links.

export const MAX_ROWS = 5;
export { LISTING_QUERY_MAX };
const day = 86400000;

type Row = NonNullable<ChatCard['rows']>[number];
type Metric = NonNullable<ChatCard['metrics']>[number];

/** Undefined for a site admin. A moderator's list, possibly empty, otherwise. */
export function chatScope(access: AdminAccess): string[] | undefined {
  return access.isAdmin ? undefined : [...access.communities];
}

const NAME_MAX = 60;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const LINKISH = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/gi;
const EMAILISH = /\S+@\S+\.\S+/g;

/** A short display name. Links, addresses and control characters are removed. */
export function cleanName(value: string | null | undefined, fallback = 'Unnamed listing') {
  const text = (value ?? '')
    .replace(INVISIBLE, ' ')
    .replace(LINKISH, ' ')
    .replace(EMAILISH, ' ')
    .replace(/[<>`*_[\]|\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return fallback;
  return text.length > NAME_MAX ? text.slice(0, NAME_MAX - 1).trimEnd() + '…' : text;
}

/** Only links to this app's admin pages, built here, ever leave this module. */
export function internalHref(href: string) {
  if (!href.startsWith('/admin') || href.startsWith('//') || /[\s\\]/.test(href)) return '/admin';
  const next = href.charAt(6);
  return next === '' || next === '/' || next === '?' || next === '#' ? href : '/admin';
}

function row(title: string, detail: string, href?: string, campId?: string): Row {
  return {
    title,
    detail,
    ...(href ? { href: internalHref(href) } : {}),
    ...(campId ? { campId } : {}),
  };
}

function area(slug: string | null | undefined) {
  if (!slug) return null;
  if (slug === statewide) return 'Colorado';
  return directory.areas.find((a) => a.slug === slug)?.name ?? null;
}

function shortDate(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Denver' });
}

function ageDays(since: Date | null | undefined, now = Date.now()) {
  return since ? Math.max(0, Math.floor((now - new Date(since).getTime()) / day)) : null;
}

function plural(n: number, one: string, many = one + 's') {
  return n + ' ' + (n === 1 ? one : many);
}

function pct(part: number, whole: number) {
  const value = share(part, whole);
  return value === null ? '—' : value + '%';
}

function joinDetail(parts: Array<string | null | undefined | false>) {
  return parts.filter(Boolean).join(' · ');
}

function scopeLabel(scope: string[] | undefined) {
  if (!scope) return 'all communities';
  const names = scope.map(area).filter(Boolean);
  return names.length ? names.join(', ') : 'no assigned communities';
}

function report(summary: string, card: ChatCard): ChatReport {
  return { summary, card: { ...card, rows: card.rows?.slice(0, MAX_ROWS) } };
}

export async function runChatTool(access: AdminAccess, tool: ToolName, query?: string): Promise<ChatReport> {
  const scope = chatScope(access);
  switch (tool) {
    case 'health':
      return health(scope);
    case 'work':
      return work(scope);
    case 'failures':
      return failures(scope);
    case 'reviews':
      return reviews(scope);
    case 'coverage':
      return coverage(scope);
    case 'links':
      return links(scope);
    case 'usage':
      // Model usage is site-wide. Checked here too, whatever the caller did.
      if (!access.isAdmin)
        return report('Model usage is available to site admins only.', { title: 'Model usage' });
      return usage();
    case 'listing':
      return listing(scope, query);
    default:
      return report('That report is not available.', { title: 'Unknown report' });
  }
}

// ── health ────────────────────────────────────────────────────────────────

async function health(scope: string[] | undefined): Promise<ChatReport> {
  const [plan, enabled, runs, verified] = await Promise.all([
    refreshPlan(scope),
    getSchedule().then((s) => s.enabled),
    getRecentCrawlRuns(5, scope),
    getVerifiedCoverageMetric(scope),
  ]);
  const { coverage: cov, unreadable, failures: failing } = operationSummary(plan);
  const troubled = runs
    .map((run) => ({ run, outcome: runOutcome(run) }))
    .filter(({ run, outcome }) => run.status === 'FAILED' || outcome.failed > 0);

  const rows: Row[] = [];
  if (!enabled)
    rows.push(row('Daily refresh is paused', 'Scheduled crawls will not run until it is turned back on', scope ? '/admin/crawls' : '/admin/crawls#schedule'));
  for (const { run, outcome } of troubled.slice(0, 3))
    rows.push(
      row(
        'Crawl ' + (shortDate(run.startedAt) ?? 'run'),
        joinDetail([
          run.status === 'FAILED' ? 'Run failed' : null,
          plural(outcome.failed, 'error'),
          `${run.processedCamps}/${run.totalCamps} listings`,
        ]),
        '/admin/crawls?runId=' + encodeURIComponent(run.id),
      ),
    );
  if (failing) rows.push(row('Failing listings', plural(failing, 'listing') + ' with a crawl problem', '/admin/crawls/refresh?view=failed'));
  if (unreadable)
    rows.push(row('Unreadable date pages', plural(unreadable, 'listing') + ' missing dates', '/admin/crawls/refresh?view=unreadable'));

  const incidents = (enabled ? 0 : 1) + troubled.length;
  const summary =
    `Daily refresh is ${enabled ? 'on' : 'paused'} for ${scopeLabel(scope)}. ` +
    (cov.public
      ? `${pct(cov.full, cov.public)} of ${plural(cov.public, 'public listing')} had a full page read in the last 30 days. `
      : 'No public listings; ') +
    `${plural(failing, 'listing')} failing` +
    (troubled.length ? ` and ${plural(troubled.length, 'recent crawl')} with errors.` : '. No recent crawl errors.');
  return report(summary, {
    title: 'System health',
    metrics: [
      { label: 'Daily refresh', value: enabled ? 'On' : 'Paused' },
      { label: 'Public listings', value: String(cov.public) },
      { label: 'Full reads in 30 days', value: pct(cov.full, cov.public) },
      { label: 'With season dates', value: pct(cov.dated, cov.public) },
      { label: 'Verified', value: verified.total ? verified.pct + '%' : '—' },
      { label: 'Due now', value: String(cov.due) },
      { label: 'Failing', value: String(failing) },
      { label: 'Incidents', value: String(incidents) },
    ],
    rows,
    link: { label: 'Open insights', href: '/admin/insights' },
  });
}

// ── work ──────────────────────────────────────────────────────────────────

async function work(scope: string[] | undefined): Promise<ChatReport> {
  // The same list as the Work page, including its admin-only private requests.
  const input = await workInput(scope);
  const { proposals, providers, corrections, flags } = input;
  const { needs, handled } = buildWork(input);
  const age = ageSummary(needs);
  const proposalCamp = new Map(proposals.map((p) => [p.id, p]));
  const correctionCamp = new Map(corrections.map((c) => [c.id, c.campId]));
  const providerFields = new Map(providers.map((p) => [p.id, p.fields.length]));
  const flagTypes = new Map(flags.map((f) => [f.id, f.entityType]));

  const rows = needs
    .slice(0, MAX_ROWS)
    .map((item) => workRow(item, proposalCamp, correctionCamp, providerFields, flagTypes));
  const urgent = needs.filter((i) => i.urgent).length;
  const first = needs[0];
  const summary = needs.length
    ? `${plural(needs.length, 'item')} need you in ${scopeLabel(scope)}` +
      (age.oldest !== null ? `; the oldest has waited ${plural(Math.floor(age.oldest), 'day')}` : '') +
      (urgent ? `; ${urgent} near a registration opening` : '') +
      `. Start with ${workRow(first, proposalCamp, correctionCamp, providerFields, flagTypes).title}` +
      ` (${kindTitles[first.kind].toLowerCase()}).`
    : `Nothing needs you in ${scopeLabel(scope)}. ${plural(handled.length, 'item')} are being handled automatically.`;
  return report(summary, {
    title: 'Needs you',
    metrics: [
      { label: 'Needs you', value: String(needs.length) },
      { label: 'Being handled', value: String(handled.length) },
      { label: 'Near opening', value: String(urgent) },
      { label: 'Over 7 days', value: String(age.over7) },
      { label: 'Oldest', value: age.oldest === null ? '—' : plural(Math.floor(age.oldest), 'day') },
    ],
    rows,
    link: { label: 'Open work', href: '/admin?work=needs' },
  });
}

function workRow(
  item: WorkItem,
  proposals: Map<string, { campId: string; fields: string[]; started: boolean }>,
  corrections: Map<string, string>,
  providerFields: Map<string, number>,
  flagTypes: Map<string, string>,
): Row {
  const [, id] = splitKey(item.key);
  const waited = ageDays(item.since);
  const age = waited === null ? null : 'waiting ' + plural(waited, 'day');
  const href = item.next.kind === 'action' ? item.next.href : kindQueues[item.kind];
  const where = area(item.area);
  switch (item.kind) {
    case 'proposal': {
      const p = proposals.get(id);
      return row(
        cleanName(item.title),
        joinDetail([
          kindTitles.proposal,
          p ? plural(p.fields.length, 'field') : null,
          p?.started ? 'review started' : null,
          item.urgent && 'registration opening soon',
          age,
          where,
        ]),
        href,
        p?.campId,
      );
    }
    case 'provider':
      return row(
        cleanName(item.title, 'Unnamed provider'),
        joinDetail([kindTitles.provider, plural(providerFields.get(id) ?? 0, 'field'), age, where]),
        href,
      );
    case 'correction':
      // The type label is fixed vocabulary. The family's message is never shown.
      return row(cleanName(item.title), joinDetail([item.why, age, where]), href, corrections.get(id));
    case 'flag':
      // Flag comments stay on the Staff flags page.
      // A person's name is never shown here.
      return row(
        flagTypes.get(id) === 'PERSON' ? 'Person record' : cleanName(item.title, 'Deleted record'),
        joinDetail(['Open staff flag', age, where]),
        href,
      );
    case 'draft':
      return row(cleanName(item.title, 'Unnamed camp'), joinDetail(['Camp draft, hidden from families', age, where]), href, id);
    case 'lead':
      // Where a lead was found is free text from its source, so it stays on the page.
      return row(cleanName(item.title, 'Unnamed provider'), joinDetail(['Provider lead', age, where]), href);
    case 'request':
      // Fixed wording only. The sender and the message stay in Private requests.
      return row(
        id.startsWith('access:') ? 'Access request' : (Object.hasOwn(REQUEST_TITLES, item.title) ? item.title : 'Private request'),
        joinDetail(['Private request', age]),
        href,
      );
    default:
      return row(
        cleanName(item.title),
        joinDetail([kindTitles[item.kind], item.why, item.urgent && 'registration opening soon', age, where]),
        href,
        id,
      );
  }
}

// The fixed titles the board gives a message. Anything else is not repeated.
const REQUEST_TITLES: Record<string, true> = { 'Privacy request': true, 'Provider inquiry': true, 'Camp suggestion': true };

function splitKey(key: string) {
  const at = key.indexOf(':');
  return [key.slice(0, at), key.slice(at + 1)] as const;
}

// ── failures ──────────────────────────────────────────────────────────────

async function failures(scope: string[] | undefined): Promise<ChatReport> {
  const year = summerYear(new Date());
  const [plan, checks, since, providers, recovery] = await Promise.all([
    refreshPlan(scope),
    sourceReviewIds(scope),
    failingSince(scope),
    providerFailures(scope),
    recoveryMetric(scope),
  ]);
  const checked = new Set(checks);
  const broken = plan.filter((r) => r.problem);
  const reasons = new Map<string, number>();
  for (const r of broken) reasons.set(r.problem!, (reasons.get(r.problem!) ?? 0) + 1);
  const ranked = [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const now = Date.now();
  const over7 = broken.filter((r) => {
    const s = since.get(r.id);
    return s && now - s.getTime() > 7 * day;
  }).length;

  const ordered = [...broken].sort(
    (a, b) =>
      Number(b.urgent) - Number(a.urgent) ||
      Number(b.visible) - Number(a.visible) ||
      (since.get(a.id)?.getTime() ?? Infinity) - (since.get(b.id)?.getTime() ?? Infinity) ||
      a.id.localeCompare(b.id),
  );
  const rows = ordered.slice(0, MAX_ROWS).map((r) => {
    const decision = refreshAction(r, checked.has(r.id), year);
    const target = refreshTarget(r, decision);
    const first = since.get(r.id);
    return row(
      cleanName(r.name),
      joinDetail([
        r.problem,
        first ? 'failing since ' + shortDate(first) : null,
        r.dateOnly ? 'automatic date retry queued' : r.hold ? r.hold : null,
        r.urgent && 'registration opening soon',
        area(r.area),
      ]),
      target?.href ?? '/admin/crawls/diagnostics?campId=' + encodeURIComponent(r.id),
      r.id,
    );
  });

  const top = ranked[0];
  const summary = broken.length
    ? `${plural(broken.length, 'listing')} failing in ${scopeLabel(scope)}. ` +
      `Most common cause: ${top[0]} (${top[1]}). ` +
      `${plural(providers.repeated, 'provider')} failed in repeated runs; ` +
      `${recovery.auto} of ${recovery.failing} failures in 30 days recovered without staff.`
    : `No listings are failing in ${scopeLabel(scope)}. ` +
      `${recovery.auto} of ${recovery.failing} failures in 30 days recovered without staff.`;
  const metrics: Metric[] = [
    { label: 'Failing listings', value: String(broken.length) },
    { label: 'Failing over 7 days', value: String(over7) },
    { label: 'Repeat providers', value: String(providers.repeated) },
    { label: 'Recovered automatically', value: pct(recovery.auto, recovery.failing) },
    ...ranked.slice(0, 3).map(([label, n]) => ({ label, value: String(n) })),
  ];
  return report(summary, {
    title: 'Crawl failures',
    metrics,
    rows,
    link: { label: 'Crawler diagnostics', href: '/admin/crawls/diagnostics' },
  });
}

// ── reviews ───────────────────────────────────────────────────────────────

async function reviews(scope: string[] | undefined): Promise<ChatReport> {
  const [proposals, providers, corrections, plan] = await Promise.all([
    pendingProposals(scope),
    pendingProviderProposals(scope),
    openCorrections(scope),
    refreshPlan(scope),
  ]);
  const year = summerYear(new Date());
  const rows = new Map(plan.map((r) => [r.id, r]));
  // A listing's review is a blocker when its evidence changed or it is
  // holding back the date check for that listing.
  const blocker = (campId: string) => {
    const r = rows.get(campId);
    if (!r) return null;
    if (r.conflict) return refreshAction(r, false, year).reason;
    if (r.watch.hold === 'Review program or dates first') return 'Holding date checks';
    return null;
  };
  const now = Date.now();
  const enriched = proposals.map((p) => ({ p, blocker: blocker(p.campId), age: ageDays(p.createdAt, now) ?? 0 }));
  const blocked = enriched.filter((e) => e.blocker);
  const over7 = enriched.filter((e) => e.age > 7).length;
  const over30 = enriched.filter((e) => e.age > 30).length;
  const started = proposals.filter((p) => p.started).length;
  const ordered = [...enriched].sort(
    (a, b) =>
      Number(!!b.blocker) - Number(!!a.blocker) ||
      Number(!!rows.get(b.p.campId)?.urgent) - Number(!!rows.get(a.p.campId)?.urgent) ||
      b.age - a.age ||
      a.p.id.localeCompare(b.p.id),
  );
  const out = ordered.slice(0, MAX_ROWS).map(({ p, blocker: why, age }) =>
    row(
      cleanName(p.name),
      joinDetail([
        why,
        plural(p.fields.length, 'field'),
        p.started ? 'review started' : null,
        rows.get(p.campId)?.urgent && 'registration opening soon',
        'waiting ' + plural(age, 'day'),
        area(p.area),
      ]),
      '/admin/changes/' + encodeURIComponent(p.id) + '?campId=' + encodeURIComponent(p.campId),
      p.campId,
    ),
  );
  const oldest = enriched.reduce((m, e) => Math.max(m, e.age), 0);
  const summary = proposals.length
    ? `${plural(proposals.length, 'camp review')} pending in ${scopeLabel(scope)}` +
      `, ${over7} older than 7 days (oldest ${plural(oldest, 'day')}). ` +
      (blocked.length ? `${plural(blocked.length, 'review')} block other work; start there.` : 'None are blocking other work.') +
      (providers.length ? ` ${plural(providers.length, 'provider review')} also waiting.` : '')
    : `No camp reviews pending in ${scopeLabel(scope)}.` +
      (providers.length ? ` ${plural(providers.length, 'provider review')} waiting.` : '');
  return report(summary, {
    title: 'Pending reviews',
    metrics: [
      { label: 'Camp reviews', value: String(proposals.length) },
      { label: 'Provider reviews', value: String(providers.length) },
      { label: 'Corrections', value: String(corrections.length) },
      { label: 'Over 7 days', value: String(over7) },
      { label: 'Over 30 days', value: String(over30) },
      { label: 'Blocking', value: String(blocked.length) },
      { label: 'Started', value: String(started) },
    ],
    rows: out,
    link: { label: 'Open review queue', href: '/admin/changes' },
  });
}

// ── coverage ──────────────────────────────────────────────────────────────

async function coverage(scope: string[] | undefined): Promise<ChatReport> {
  const year = summerYear(new Date());
  const [plan, checks] = await Promise.all([refreshPlan(scope), sourceReviewIds(scope)]);
  const checked = new Set(checks);
  const cov = coverageSummary(plan);
  const gaps = plan.filter((r) => r.visible && !r.dates);
  const decided = gaps.map((r) => ({ r, d: refreshAction(r, checked.has(r.id), year) }));
  const leads = decided.filter(({ d }) => d.reason === 'Possible session dates').length;
  const held = gaps.filter((r) => r.watch.hold && !r.watch.observeOnly).length;
  const waiting = gaps.filter((r) => r.watch.revisit || r.watch.announced).length;
  const rank = ({ r, d }: (typeof decided)[number]) =>
    (r.urgent ? 0 : 4) + (d.group === 'check' ? 0 : d.group === 'review' ? 1 : 2);
  const ordered = [...decided].sort(
    (a, b) => rank(a) - rank(b) || (a.r.watch.next ?? Infinity) - (b.r.watch.next ?? Infinity) || a.r.id.localeCompare(b.r.id),
  );
  const rows = ordered.slice(0, MAX_ROWS).map(({ r, d }) =>
    row(
      cleanName(r.name),
      joinDetail([
        d.reason,
        r.watch.hold && !r.watch.observeOnly ? 'date check held: ' + r.watch.hold.toLowerCase() : null,
        r.urgent && 'registration opening soon',
        r.watch.checked ? 'last date check ' + shortDate(r.watch.checked) : 'no date check yet',
        area(r.area),
      ]),
      refreshTarget(r, d)?.href ?? refreshEvidenceHref(r.id),
      r.id,
    ),
  );
  const summary =
    `${cov.dated} of ${plural(cov.public, 'public listing')} in ${scopeLabel(scope)} have ${year} season dates; ` +
    `${plural(gaps.length, 'listing')} still missing them.` +
    (leads ? ` ${plural(leads, 'listing')} have possible dates to check.` : '') +
    (held ? ` ${held} date checks are held.` : '');
  return report(summary, {
    title: 'Date coverage',
    metrics: [
      { label: 'Public listings', value: String(cov.public) },
      { label: 'With dates', value: pct(cov.dated, cov.public) },
      { label: 'Missing dates', value: String(gaps.length) },
      { label: 'Possible dates', value: String(leads) },
      { label: 'Checks held', value: String(held) },
      { label: 'Waiting for release', value: String(waiting) },
    ],
    rows,
    link: { label: 'Coverage queue', href: '/admin/crawls/refresh' },
  });
}

// ── usage (site admins only) ──────────────────────────────────────────────

async function usage(): Promise<ChatReport> {
  const [cost, providers] = await Promise.all([extractionCost(), providerFailures(undefined)]);
  const perSuccess = tokensPerSuccess(cost);
  const rows = providers.top.map((p) =>
    row(
      p.provider ? cleanName(p.name, 'Unnamed provider') : 'Listing without a provider',
      joinDetail([
        `${p.failed} of ${p.checks} runs failed`,
        plural(p.listings, 'listing'),
        p.reason,
        p.failing ? 'still failing' : 'recovered',
      ]),
      p.provider ? '/admin/providers/' + encodeURIComponent(p.provider) : '/admin/source-checks',
    ),
  );
  const summary =
    (cost.calls
      ? `${Math.round(cost.tokens).toLocaleString('en-US')} output tokens measured across ${plural(cost.calls, 'model call')} in 30 days` +
        (perSuccess !== null ? `, about ${perSuccess.toLocaleString('en-US')} per successful extraction` : '') +
        `. Usage was reported for ${pct(cost.reported, cost.calls)} of calls, so this is a floor.`
      : 'No metered model calls in the last 30 days.') +
    ` ${plural(providers.repeated, 'provider')} failed in repeated runs (${providers.stillFailing} still failing).`;
  return report(summary, {
    title: 'Model usage',
    metrics: [
      { label: 'Output tokens (30 days)', value: Math.round(cost.tokens).toLocaleString('en-US') },
      { label: 'Model calls', value: String(cost.calls) },
      { label: 'Usage reported', value: pct(cost.reported, cost.calls) },
      { label: 'AI successes', value: String(cost.modelSuccesses) },
      { label: 'Tokens per success', value: perSuccess === null ? '—' : perSuccess.toLocaleString('en-US') },
      { label: 'Repeat providers', value: String(providers.repeated) },
    ],
    rows,
    link: { label: 'AI usage', href: '/admin/crawls/usage' },
  });
}

// ── listing search ────────────────────────────────────────────────────────

/** Escape LIKE wildcards so a search for "50%" matches the text "50%". */
export function likePattern(query: string) {
  return '%' + query.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

export function normalizeListingQuery(query: string | undefined) {
  const text = (query ?? '').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > LISTING_QUERY_MAX) return null;
  return text;
}

type ListingRow = {
  id: string;
  name: string;
  area: string;
  status: string;
  reviews: number;
  flagged: boolean;
  crawled: Date | null;
  total: number;
};

async function listing(scope: string[] | undefined, query: string | undefined): Promise<ChatReport> {
  const text = normalizeListingQuery(query);
  if (!text)
    return report(`Give a listing name between 2 and ${LISTING_QUERY_MAX} characters to search.`, {
      title: 'Listing search',
      link: { label: 'Open camps', href: '/admin/camps' },
    });
  const { rows } = await getPool().query<ListingRow>(
    `SELECT c.id, c.name, c."communitySlug" AS area, c."directoryStatus" AS status,
       (SELECT count(*)::int FROM "CampChangeProposal" p WHERE p."campId"=c.id AND p.status='PENDING') AS reviews,
       EXISTS (SELECT FROM "ReviewFlag" f WHERE f."entityType"='CAMP' AND f."entityId"=c.id AND f.status='OPEN') AS flagged,
       c."lastCrawledAt" AS crawled, count(*) OVER ()::int AS total
     FROM "Camp" c
     WHERE ${ACTIVE_CAMP_SQL}
       AND c.name ILIKE $1 ESCAPE '\\'
       AND ($2::text[] IS NULL OR c."communitySlug" = ANY($2::text[]))
     ORDER BY (lower(c.name) = lower($3)) DESC, (c.name ILIKE $4 ESCAPE '\\') DESC, c.name, c.id
     LIMIT $5`,
    [likePattern(text), scope ?? null, text, likePattern(text).slice(1), MAX_ROWS],
  );
  const total = rows[0]?.total ?? 0;
  const out = rows.map((r) =>
    row(
      cleanName(r.name),
      joinDetail([
        area(r.area),
        r.status === 'PUBLISHED' ? 'Published' : r.status === 'DRAFT' ? 'Draft' : null,
        r.reviews ? plural(r.reviews, 'pending review') : null,
        r.flagged ? 'open staff flag' : null,
        r.crawled ? 'last read ' + shortDate(r.crawled) : 'never read',
      ]),
      '/admin/camps/' + encodeURIComponent(r.id),
      r.id,
    ),
  );
  const summary = total
    ? `${plural(total, 'listing')} in ${scopeLabel(scope)} match` +
      (total > MAX_ROWS ? `; showing the first ${MAX_ROWS}.` : '.')
    : `No active listings in ${scopeLabel(scope)} match that name.`;
  return report(summary, {
    title: 'Listing search',
    metrics: [{ label: 'Matches', value: String(total) }],
    rows: out,
    link: { label: 'Open camps', href: '/admin/camps' },
  });
}

/** Links staff handed over, newest first, and how each drafted camp's first crawl went. */
async function links(scope: string[] | undefined): Promise<ChatReport> {
  const rows = await recentIntake(scope, 40).catch(() => null);
  if (!rows) return report('The record of handed-over links is unavailable right now.', { title: 'Added links' });
  const score = scoreIntake(rows);
  if (!rows.length) {
    return report(
      'No camp links have been handed over yet. Paste links into this chat, or use Add camps from links on the crawl monitor.',
      { title: 'Added links', link: { label: 'Open crawl monitor', href: '/admin/crawls' } },
    );
  }
  const site = (url: string) => {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'a link'; }
  };
  const summary =
    `Of the last ${plural(score.links, 'link')} handed over in ${scopeLabel(scope)}: ${score.added} added camps, ` +
    `${score.listed} were already listed, ${score.queued} wait for the browser crawler and ${score.failed} could not be read. ` +
    (score.camps
      ? `${plural(score.camps, 'drafted camp')}: ${score.review} with details ready for review, ${score.read} read with nothing new, ` +
        `${score.campFailed} failed their first crawl and ${score.waiting} not crawled yet.`
      : 'No camps were drafted.');
  return report(summary, {
    title: 'Added links',
    metrics: [
      { label: 'Links', value: String(score.links) },
      { label: 'Camps drafted', value: String(score.camps) },
      { label: 'Ready for review', value: String(score.review) },
      { label: 'First crawl failed', value: String(score.campFailed) },
      { label: 'Waiting for browser', value: String(score.queued) },
      { label: 'Could not be read', value: String(score.failed) },
    ],
    rows: rows.slice(0, MAX_ROWS).map(item => {
      const live = item.camps.filter(camp => !camp.archived);
      const failed = live.filter(camp => camp.state === 'failed').length;
      const ready = live.filter(camp => camp.state === 'review').length;
      return row(
        cleanName(item.providerName, site(item.url)),
        joinDetail([
          item.status === 'added' ? plural(live.length, 'camp') + ' drafted'
            : item.status === 'listed' ? 'already listed'
            : item.status === 'queued' ? 'waiting for the browser crawler'
            : 'could not be read',
          ready ? `${ready} ready for review` : null,
          failed ? `${failed} failed first crawl` : null,
          item.status === 'failed' && item.detail ? item.detail : null,
          site(item.url),
          shortDate(item.submitted),
        ]),
        item.provider ? `/admin/providers/${item.provider}` : '/admin/crawls',
      );
    }),
    link: { label: 'Open camp drafts', href: '/admin/drafts?tab=drafts' },
  });
}
