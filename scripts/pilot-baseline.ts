/**
 * scripts/pilot-baseline.ts — read-only pilot baseline (roadmap A).
 * Prints aggregate counts only. See docs/pilot-baseline.md.
 *
 * Dry run, no database:
 *   pnpm exec tsx scripts/pilot-baseline.ts --fixture tests/fixtures/pilot-baseline/synthetic-camps.json --as-of 2026-12-21
 *
 * Read-only against the database in DATABASE_URL (public projection, SELECT only):
 *   pnpm exec tsx scripts/pilot-baseline.ts --community denver [--cohort /private/path/cohort.json]
 *
 * Options:
 *   --fixture <file>     Camp projections as a JSON array. Never touches the database.
 *   --scenarios <file>   Family scenarios (default: the frozen 20 in tests/fixtures/pilot-baseline).
 *   --community <slug>   Repeat or comma-separate (duplicates count once). Default: every public community.
 *   --cohort <file>      JSON array of camp ids or slugs. Keep it outside the repository.
 *   --as-of <date>       Denver date for the projection (fixture only; the database run uses today).
 *   --year <year>        Session year. Default: the summer season of --as-of.
 *   --recent-days <n>    Age limit for a recent provider calendar observation. Default 14.
 *   --care-rules <file>  Reviewed care sheets (lib/care-quote.ts CareRules) as a JSON array. Fixture runs only;
 *                        the database run reads published sheets read-only.
 *   --json               Print the full aggregate report as JSON.
 *
 * With GITHUB_ACTIONS=true the output is public: community slugs become a
 * count and a custom --scenarios file reports totals without per-scenario rows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isCalendarDate, MEASURES, parseScenarios, pilotBaseline, projectFixtureCamps, publicView, type PilotBaselineView,
} from '@/lib/pilot-baseline';
import { denverDate, summerYear, type Camp } from '@/lib/types';
import type { CareRules } from '@/lib/care-quote';
import { enterPublicReporting, publicCi } from './public-report';

const DEFAULT_SCENARIOS = 'tests/fixtures/pilot-baseline/scenarios.json';
const COMMUNITY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseArgs(argv: string[]) {
  const args = { fixture: null as string | null, scenarios: DEFAULT_SCENARIOS, communities: [] as string[],
    cohort: null as string | null, asOf: null as string | null, year: null as number | null, recentDays: 14, json: false,
    careRules: null as string | null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value`);
      return next;
    };
    if (flag === '--fixture') args.fixture = value();
    else if (flag === '--scenarios') args.scenarios = value();
    else if (flag === '--community') {
      const slugs = value().split(',').map(s => s.trim()).filter(Boolean);
      if (!slugs.length) throw new Error('--community needs at least one slug');
      // The message never repeats the value: it may be private text.
      if (!slugs.every(slug => COMMUNITY_SLUG.test(slug))) throw new Error('--community takes lower-case community slugs');
      args.communities.push(...slugs);
    }
    else if (flag === '--cohort') args.cohort = value();
    else if (flag === '--as-of') args.asOf = value();
    else if (flag === '--year') args.year = Number(value());
    else if (flag === '--recent-days') args.recentDays = Number(value());
    else if (flag === '--json') args.json = true;
    else if (flag === '--care-rules') args.careRules = value();
    else throw new Error(`Unknown option ${flag}`);
  }
  args.communities = [...new Set(args.communities)];
  if (args.asOf !== null && !isCalendarDate(args.asOf)) throw new Error('--as-of must be a real YYYY-MM-DD date');
  if (args.asOf && !args.fixture) throw new Error('--as-of applies only with --fixture; the database run projects today');
  if (args.careRules && !args.fixture) throw new Error('--care-rules applies only with --fixture; the database run reads published care rules');
  if (args.year !== null && !(Number.isInteger(args.year) && args.year >= 2000 && args.year <= 2100)) throw new Error('--year must be a four-digit year');
  if (!Number.isInteger(args.recentDays) || args.recentDays < 0) throw new Error('--recent-days must be a whole number');
  return args;
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as unknown;

/** A JSON array of care sheets, grouped by camp ID (the fixture camp's own id). */
export function careRulesFixture(value: unknown): Record<string, CareRules[]> {
  if (!Array.isArray(value) || !value.every(r => r && typeof r === 'object' && typeof r.campId === 'string' && Number.isInteger(r.season)
    && Array.isArray(r.options) && Array.isArray(r.fees))) throw new Error('--care-rules must be a JSON array of care sheets');
  const out: Record<string, CareRules[]> = {};
  // A fixture may leave out closures and the operating week: none, and Monday to Friday.
  for (const rules of value as (Omit<CareRules, 'closedDates' | 'operatingWeekdays'> & Partial<Pick<CareRules, 'closedDates' | 'operatingWeekdays'>>)[])
    (out[rules.campId] ??= []).push({ ...rules, closedDates: rules.closedDates ?? [], operatingWeekdays: rules.operatingWeekdays ?? [1, 2, 3, 4, 5] });
  return out;
}

async function databaseCamps(communities: string[]): Promise<{ camps: Camp[]; careRules: Record<string, CareRules[]> }> {
  const { loadLocalEnv } = await import('./load-env');
  loadLocalEnv();
  const { getAllCamps, getDistinctCommunities } = await import('@/lib/camp-repository');
  const { getPool } = await import('@/lib/db');
  try {
    const slugs = communities.length ? communities : [...new Set((await getDistinctCommunities()).map(c => c.communitySlug))];
    const camps = (await Promise.all(slugs.map(getAllCamps))).flat();
    // SELECT only. Before migration 062, no sheets: every quote stays incomplete.
    const { publishedCareRules } = await import('@/lib/care-quote-repository');
    const careRules = await publishedCareRules(camps.map(c => c.id)).catch(() => ({}));
    return { camps, careRules };
  } finally {
    await getPool().end();
  }
}

const pct = (n: number, d: number) => (d ? `${Math.round((1000 * n) / d) / 10}%` : '–');

export function textReport(report: PilotBaselineView, source: string): string {
  const s = report.sessions;
  const lines = [
    `Pilot baseline · ${source} · as of ${report.asOf} · ${report.year} sessions`,
    `Cohort: ${report.cohort.camps} summer day listings from ${report.cohort.providers} providers, ${report.cohort.campsWithDatedSessions} with dated ${report.year} sessions` +
      (report.cohort.campsWithoutProvider ? `; ${report.cohort.campsWithoutProvider} name no provider` : '') +
      (report.scope.cohortListRequested !== null ? ` (cohort list of ${report.scope.cohortListRequested})` : ''),
    '',
    `Dated sessions                 ${s.datedSessions}`,
    ...([
      ['Standard time range', s.withTimeRange],
      ['Dollar signal', s.withPriceSignal],
      ['Time range and dollar signal', s.withTimeRangeAndPriceSignal],
      ['Unambiguous tuition', s.withTuitionEstimate],
      ['Complete quote', s.withCompleteQuote],
      ['Late pickup field', s.withLatePickupField],
      ['Care after regular hours', s.withAftercareAfterRegularHours],
      ['Early drop-off field', s.withEarlyDropOffField],
      ['Stated ages or grades', s.withKnownEligibility],
      [`Offered in last ${report.rules.recentAvailabilityDays} days`, s.withRecentAvailability],
    ] as const).map(([label, n]) => `  ${label.padEnd(29)}${String(n).padStart(5)}  ${pct(n, s.datedSessions)}`),
    `Unknown: ${Object.entries(s.unknown).map(([k, n]) => `${k} ${n}`).join(' · ')}`,
    '',
    `Scenarios (${report.scenarios.total}): at least ${report.rules.minOptions} options across ${report.rules.minProviders} providers`,
    ...MEASURES.map(m => `  ${m.padEnd(31)}${String(report.scenarios.met[m]).padStart(3)} / ${report.scenarios.total}`),
    `Missing fact: ${Object.entries(report.scenarios.missingFacts).sort((a, b) => b[1]! - a[1]!).map(([k, n]) => `${k} ${n}`).join(' · ') || 'none'}`,
    ...(report.scenarios.rows.length ? ['', 'Scenario  days  fit  +tuition  complete  fit+recent  missing fact'] : []),
    ...report.scenarios.rows.map(r => [
      r.id.padEnd(8), String(r.requestedDays).padStart(5),
      `${r.measures.scheduleFit.options}/${r.measures.scheduleFit.providers}`.padStart(5),
      `${r.measures.scheduleFitWithTuition.options}/${r.measures.scheduleFitWithTuition.providers}`.padStart(10),
      `${r.measures.completeQuote.options}/${r.measures.completeQuote.providers}`.padStart(10),
      `${r.measures.scheduleFitRecentlyAvailable.options}/${r.measures.scheduleFitRecentlyAvailable.providers}`.padStart(12),
      `  ${r.missingFact ?? '–'}`,
    ].join('')),
    ...(report.scenarios.rows.length ? ['(options/providers)'] : []),
  ];
  return lines.join('\n');
}

/** What the command prints. In public CI, operator inputs are reduced to counts (publicView). */
export function renderReport(report: ReturnType<typeof pilotBaseline>, options: { fixture: boolean; json: boolean; scenarios: string; publicOutput: boolean }) {
  const frozen = path.resolve(options.scenarios) === path.resolve(DEFAULT_SCENARIOS);
  const view = options.publicOutput ? publicView(report, frozen) : report;
  return options.json
    ? JSON.stringify({ source: options.fixture ? 'fixture' : 'database', ...view }, null, 2)
    : textReport(view, options.fixture ? 'fixture (no database)' : 'database (read-only)');
}

async function main(write: (...args: unknown[]) => void) {
  const args = parseArgs(process.argv.slice(2));
  const scenarios = parseScenarios(readJson(args.scenarios));
  const cohort = args.cohort ? readJson(args.cohort) : null;
  if (cohort !== null && !(Array.isArray(cohort) && cohort.every(v => typeof v === 'string'))) {
    throw new Error('--cohort must be a JSON array of camp ids or slugs');
  }
  const asOf = args.asOf ?? denverDate();
  const loaded = args.fixture
    ? { camps: projectFixtureCamps(readJson(args.fixture) as Partial<Camp>[], asOf), careRules: args.careRules ? careRulesFixture(readJson(args.careRules)) : undefined }
    : await databaseCamps(args.communities);
  const camps = loaded.camps;
  const report = pilotBaseline(camps, scenarios, {
    asOf,
    year: args.year ?? summerYear(new Date(`${asOf}T19:00:00Z`)),
    recentDays: args.recentDays,
    scope: { communities: args.communities, camps: (cohort as string[] | null) ?? undefined },
    careRules: loaded.careRules,
  });
  write(renderReport(report, { fixture: !!args.fixture, json: args.json, scenarios: args.scenarios, publicOutput: publicCi() }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = enterPublicReporting();
  main(write).catch((error: Error) => {
    // Messages can name inputs; public logs get a fixed line instead.
    if (publicCi()) write('Pilot baseline failed. Rerun locally for the reason.');
    else console.error(error.message);
    process.exit(1);
  });
}
