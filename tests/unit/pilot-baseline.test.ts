import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  eligibility, evaluateOption, evaluateScenario, hoursFit, isCalendarDate, parseScenarios, pilotBaseline, projectFixtureCamps,
  providerKey, scenarioDates, selectCohort, type FamilyScenario,
} from '@/lib/pilot-baseline';
import { parseArgs, renderReport, textReport } from '@/scripts/pilot-baseline';
import type { Camp, CampSchedule } from '@/lib/types';

const fixture = (name: string) => JSON.parse(fs.readFileSync(`tests/fixtures/pilot-baseline/${name}`, 'utf8')) as unknown;
const AS_OF = '2026-12-21';
const RECENT = { since: '2026-12-07', until: AS_OF };

const session = (over: Partial<CampSchedule> = {}): CampSchedule => ({
  id: 's1', label: 'Week', startDate: '2027-06-14', endDate: '2027-06-18', startTime: '08:00', endTime: '17:30',
  earlyDropOff: null, latePickup: null, ...over,
});
const weekly = (amount: number) => ({ id: `r${amount}`, scheduleId: null, label: 'Weekly tuition', amount, unit: 'PER_WEEK' as const,
  durationWeeks: null, ageQualifier: null, discountNotes: null });
const camp = (id: string, providerId: string, over: Partial<Camp> = {}) => projectFixtureCamps([{
  id, slug: id, providerId, ageGroups: [{ id: 'g', label: 'K-5', minAge: null, maxAge: null, minGrade: 0, maxGrade: 5 }],
  schedules: [session({ id: `${id}-s` })], pricing: [weekly(300)], ...over,
}], AS_OF)[0]!;
const scenario: FamilyScenario = { id: 'T1', summary: 'test', grade: 2, age: 7, from: '2027-06-14', to: '2027-06-18', dropOff: '08:30', pickUp: '17:00' };
const rules = { minOptions: 3, minProviders: 2, recent: RECENT };

describe('scenarios', () => {
  it('freezes 20 valid synthetic scenarios with unique ids', () => {
    const scenarios = parseScenarios(fixture('scenarios.json'));
    expect(scenarios).toHaveLength(20);
    expect(new Set(scenarios.map(s => s.id)).size).toBe(20);
  });

  it('expands requested weekdays and rejects unusable scenarios', () => {
    expect(scenarioDates({ ...scenario, from: '2027-06-07', to: '2027-06-18' })).toHaveLength(10);
    expect(scenarioDates({ ...scenario, weekdays: [1, 3, 5] })).toEqual(['2027-06-14', '2027-06-16', '2027-06-18']);
    expect(() => parseScenarios([scenario, scenario])).toThrow(/repeated id/);
    // "12:00" does not say which half of the day it is.
    expect(() => parseScenarios([{ ...scenario, pickUp: '12:00' }])).toThrow(/dropOff/);
    expect(() => parseScenarios([{ ...scenario, from: '2027-06-19', to: '2027-06-20' }])).toThrow(/no requested days/);
    // Date.parse would roll February 30 over to March 2.
    expect(isCalendarDate('2027-02-30')).toBe(false);
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(() => parseScenarios([{ ...scenario, from: '2027-02-30', to: '2027-03-05' }])).toThrow(/real dates/);
  });

  it('refuses scenarios outside the report year instead of reporting fits for sessions it did not count', () => {
    const camps = [camp('a', 'p'), camp('b', 'q'), camp('c', 'r')];
    expect(() => pilotBaseline(camps, [scenario], { asOf: AS_OF, year: 2028 })).toThrow(/Scenario 1: dated 2027, not the 2028 season/);
    expect(() => pilotBaseline(camps, [{ ...scenario, from: '2027-12-27', to: '2028-01-07' }], { asOf: AS_OF, year: 2027 })).toThrow(/2027-2028/);
    expect(() => pilotBaseline(camps, [scenario], { asOf: '2026-02-30', year: 2027 })).toThrow(/asOf/);
    expect(pilotBaseline(camps, [scenario], { asOf: AS_OF, year: 2027 }).scenarios.met.scheduleFit).toBe(1);
  });
});

describe('options', () => {
  it('prefers session audiences, then grades over ages, and keeps missing audiences unknown', () => {
    const groups = { ageGroups: [{ id: 'g', label: '', minAge: 8, maxAge: 12, minGrade: null, maxGrade: null }] };
    expect(eligibility(session(), groups, { age: 7, grade: 2 })).toBe('ineligible');
    expect(eligibility(session({ minGrade: 1, maxGrade: 3, minAge: 9 }), groups, { age: 7, grade: 2 })).toBe('eligible');
    expect(eligibility(session(), { ageGroups: [] }, { age: 7, grade: 2 })).toBe('unknown');
  });

  it('fits regular hours, listed extended care, and separates short from unknown hours', () => {
    expect(hoursFit(session(), 510, 1020)).toEqual({ fits: true, extended: false });
    expect(hoursFit(session({ startTime: '09:00', endTime: '16:00', earlyDropOff: '7:30 AM', latePickup: '5:30 PM' }), 480, 1050))
      .toEqual({ fits: true, extended: true });
    expect(hoursFit(session({ endTime: '15:00' }), 510, 1020)).toEqual({ fits: false, reason: 'hours-short' });
    expect(hoursFit(session({ endTime: null }), 510, 1020)).toEqual({ fits: false, reason: 'hours-unknown' });
  });

  it('needs every requested day and never reaches a complete quote without fee records', () => {
    const twoWeeks = { ...scenario, to: '2027-06-25' };
    expect(evaluateOption(camp('a', 'p'), twoWeeks, RECENT)).toMatchObject({ stage: 0, blocker: 'no-session-on-date' });
    expect(evaluateOption(camp('a', 'p'), scenario, RECENT)).toMatchObject({ stage: 4, blocker: 'required-charges-not-recorded' });
    expect(evaluateOption(camp('a', 'p', { pricing: [] }), scenario, RECENT)).toMatchObject({ stage: 3, blocker: 'tuition-unknown' });
    const extended = camp('a', 'p', { schedules: [session({ id: 'x', startTime: '09:00', endTime: '16:00', earlyDropOff: '8:00 AM', latePickup: '5:30 PM' })] });
    expect(evaluateOption(extended, scenario, RECENT).blocker).toBe('extended-care-charge-not-recorded');
  });

  it('treats $0 tuition as a known amount and a dollar signal', () => {
    const free = camp('a', 'p', { pricing: [{ ...weekly(0), scheduleId: 'a-s', label: 'Free' }] });
    expect(evaluateOption(free, scenario, RECENT)).toMatchObject({ stage: 4, blocker: 'required-charges-not-recorded' });
    const report = pilotBaseline([free], [scenario], { asOf: AS_OF, year: 2027 });
    expect(report.sessions).toMatchObject({ datedSessions: 1, withPriceSignal: 1, withTuitionEstimate: 1 });
  });

  it('counts only recent provider calendar offers as availability', () => {
    const offered = (observed: string) => camp('a', 'p', { schedules: [session({ id: 'x', booking: { bookable: true, observed } })] });
    expect(evaluateOption(offered('2026-12-15'), scenario, RECENT).available).toBe(true);
    expect(evaluateOption(offered('2026-11-01'), scenario, RECENT).available).toBe(false);
    // An observation after the measured date did not exist yet.
    expect(evaluateOption(offered('2026-12-15'), scenario, { since: '2026-10-18', until: '2026-11-01' }).available).toBe(false);
  });

  it('measures an earlier date without future offers, and keeps sessions a later observation would hide', () => {
    const camps = projectFixtureCamps([{ id: 'a', providerId: 'p', schedules: [
      session({ id: 'offered-later', booking: { bookable: true, observed: '2026-12-15' } }),
      session({ id: 'withdrawn-later', startDate: '2027-06-21', endDate: '2027-06-25', booking: { bookable: false, observed: '2026-12-15' } }),
    ] }], '2026-11-01')[0]!;
    expect(camps.schedules.map(s => [s.id, s.booking ?? null])).toEqual([['offered-later', null], ['withdrawn-later', null]]);

    const report = pilotBaseline(projectFixtureCamps(fixture('synthetic-camps.json') as Partial<Camp>[], '2026-11-01'),
      parseScenarios(fixture('scenarios.json')), { asOf: '2026-11-01', year: 2027 });
    expect(report.rules).toMatchObject({ recentSince: '2026-10-18', recentUntil: '2026-11-01' });
    expect(report.sessions.withRecentAvailability).toBe(0);
    expect(report.scenarios.met.scheduleFitRecentlyAvailable).toBe(0);
    expect(report.scenarios.rows.every(r => r.measures.scheduleFitRecentlyAvailable.options === 0)).toBe(true);
  });

  it('groups listings by provider, then organization, then website host', () => {
    expect(providerKey({ providerId: 'p', organizationName: 'X', websiteUrl: '' })).toBe('provider:p');
    expect(providerKey({ organizationName: 'Big Camp, Inc.', websiteUrl: '' })).toBe('organization:bigcampinc');
    expect(providerKey({ organizationName: null, websiteUrl: 'https://www.camp.example.test/x' })).toBe('host:camp.example.test');
    expect(providerKey({ organizationName: null, websiteUrl: 'not a url' })).toBeNull();
  });

  it('never counts listings without a provider identity as distinct providers', () => {
    const anonymous = (id: string) => camp(id, '', { providerId: null, organizationName: null, websiteUrl: '' });
    const row = evaluateScenario([camp('a', 'p'), anonymous('b'), anonymous('c')], scenario, rules);
    expect(row.measures.scheduleFit).toEqual({ options: 3, providers: 1, met: false });
    expect(row.missingFact).toBe('single-provider');
    const report = pilotBaseline([camp('a', 'p'), anonymous('b'), anonymous('c')], [scenario], { asOf: AS_OF, year: 2027 });
    expect(report.cohort).toMatchObject({ camps: 3, providers: 1, campsWithoutProvider: 2 });
  });
});

describe('scenario measure', () => {
  it('requires two providers among three options and names the missing fact', () => {
    const sameProvider = ['a', 'b', 'c'].map(id => camp(id, 'p'));
    const one = evaluateScenario(sameProvider, scenario, rules);
    expect(one.measures.scheduleFit).toEqual({ options: 3, providers: 1, met: false });
    expect(one.missingFact).toBe('single-provider');

    const mixed = [camp('a', 'p'), camp('b', 'q'), camp('c', 'q', { pricing: [] })];
    const row = evaluateScenario(mixed, scenario, rules);
    expect(row.measures.scheduleFit.met).toBe(true);
    expect(row.measures.scheduleFitWithTuition).toEqual({ options: 2, providers: 2, met: false });
    expect(row.missingFact).toBe('tuition-unknown');
    expect(row.blockers).toMatchObject({ 'tuition-unknown': 1, 'required-charges-not-recorded': 2 });
  });

  it('scopes the cohort to summer day listings, communities and a private list', () => {
    const camps = [camp('a', 'p', { communitySlug: 'north' }), camp('b', 'p', { communitySlug: 'south' }), camp('c', 'p', { campType: 'SLEEPAWAY' })];
    expect(selectCohort(camps).map(c => c.id)).toEqual(['a', 'b']);
    expect(selectCohort(camps, { communities: ['south'] }).map(c => c.id)).toEqual(['b']);
    expect(selectCohort(camps, { camps: ['a'] }).map(c => c.id)).toEqual(['a']);
    // A repeated community loads its listings twice; each is still one option.
    expect(selectCohort([...camps, ...camps], { communities: ['south', 'south'] }).map(c => c.id)).toEqual(['b']);
    expect(pilotBaseline([...camps, ...camps], [scenario], { asOf: AS_OF, year: 2027, scope: { communities: ['north', 'north'] } }).scope.communities)
      .toEqual(['north']);
  });
});

describe('synthetic dry run', () => {
  const camps = projectFixtureCamps(fixture('synthetic-camps.json') as Partial<Camp>[], AS_OF);
  const scenarios = parseScenarios(fixture('scenarios.json'));
  const report = pilotBaseline(camps, scenarios, { asOf: AS_OF, year: 2027 });

  it('reproduces the frozen baseline', () => {
    expect(report.cohort).toEqual({ camps: 10, providers: 8, campsWithoutProvider: 0, campsWithDatedSessions: 9 });
    expect(report.sessions).toMatchObject({
      datedSessions: 74, withTimeRange: 60, withPriceSignal: 64, withTimeRangeAndPriceSignal: 50, withTuitionEstimate: 59,
      withCompleteQuote: 0, withLatePickupField: 15, withRecentAvailability: 14,
    });
    expect(report.scenarios.met).toEqual({
      scheduleFit: 12, scheduleFitWithTuition: 12, completeQuote: 0, scheduleFitRecentlyAvailable: 0, completeQuoteRecentlyAvailable: 0,
    });
    expect(report.scenarios.missingFacts).toEqual({ 'required-charges-not-recorded': 12, 'hours-short': 4, 'hours-unknown': 3, ineligible: 1 });
    expect(report.scenarios.rows.find(r => r.id === 'S02')?.measures.scheduleFitRecentlyAvailable).toEqual({ options: 2, providers: 2, met: false });
  });

  it('drops past and unoffered sessions through the public projection', () => {
    expect(camps.find(c => c.id === 'i1')?.schedules).toEqual([]);
  });

  it('prints aggregate counts only', () => {
    const output = JSON.stringify(report) + textReport(report, 'fixture');
    for (const leak of ['a1', 'prov-', 'Synthetic program', 'Synthetic provider', 'example.test', '-w1', 'Weekly tuition']) {
      expect(output).not.toContain(leak);
    }
  });
});

describe('command line', () => {
  it('reads options and refuses a dated database run', () => {
    expect(parseArgs(['--fixture', 'f.json', '--as-of', AS_OF, '--community', 'north,south', '--json']))
      .toMatchObject({ fixture: 'f.json', asOf: AS_OF, communities: ['north', 'south'], json: true });
    expect(() => parseArgs(['--as-of', AS_OF])).toThrow(/only with --fixture/);
    expect(() => parseArgs(['--recent-days', '-1'])).toThrow();
    expect(() => parseArgs(['--fixture'])).toThrow(/needs a value/);
  });

  it('dedupes communities and rejects empty or non-slug values without echoing them', () => {
    expect(parseArgs(['--community', 'denver,denver', '--community', 'denver']).communities).toEqual(['denver']);
    expect(() => parseArgs(['--community', ''])).toThrow(/at least one slug/);
    expect(() => parseArgs(['--community', ' , '])).toThrow(/at least one slug/);
    expect(() => parseArgs(['--community', 'Jane Doe'])).toThrow(/^--community takes lower-case community slugs$/);
    expect(() => parseArgs(['--fixture', 'f.json', '--as-of', '2026-02-30'])).toThrow(/real/);
    expect(() => parseArgs(['--year', '27'])).toThrow(/four-digit/);
  });

  it('keeps community slugs and custom scenario ids out of public CI output', () => {
    const camps = [camp('a', 'p', { communitySlug: 'private-town' })];
    const custom = [{ ...scenario, id: 'family-of-jordan' }];
    const report = pilotBaseline(camps, custom, { asOf: AS_OF, year: 2027, scope: { communities: ['private-town'] } });
    for (const json of [true, false]) {
      const options = { fixture: true, json, scenarios: '/private/scenarios.json' };
      const local = renderReport(report, { ...options, publicOutput: false });
      if (json) expect(local).toContain('private-town');
      expect(local).toContain('family-of-jordan');
      const published = renderReport(report, { ...options, publicOutput: true });
      expect(published).not.toContain('private-town');
      expect(published).not.toContain('family-of-jordan');
      if (json) expect(JSON.parse(published).scope.communities).toEqual({ requested: 1 });
    }
    // The frozen scenarios are public repository data, so their rows stay.
    const frozen = pilotBaseline(camps, parseScenarios(fixture('scenarios.json')), { asOf: AS_OF, year: 2027 });
    expect(renderReport(frozen, { fixture: true, json: false, scenarios: 'tests/fixtures/pilot-baseline/scenarios.json', publicOutput: true }))
      .toContain('S01');
  });
});
