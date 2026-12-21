/**
 * Complete-quote metrics in the pilot baseline (roadmap A + E–G): reviewed
 * care sheets feed the shared quote. Synthetic fixtures only.
 */
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScenarios, pilotBaseline, projectFixtureCamps } from '@/lib/pilot-baseline';
import { careRulesFixture, parseArgs } from '@/scripts/pilot-baseline';
import type { Camp } from '@/lib/types';

const fixture = (name: string) => JSON.parse(fs.readFileSync(`tests/fixtures/pilot-baseline/${name}`, 'utf8')) as unknown;
const AS_OF = '2026-12-21';
const camps = projectFixtureCamps(fixture('synthetic-camps.json') as Partial<Camp>[], AS_OF);
const scenarios = parseScenarios(fixture('scenarios.json'));
const careRules = careRulesFixture(fixture('care-rules.json'));

describe('complete quotes from reviewed care sheets', () => {
  const without = pilotBaseline(camps, scenarios, { asOf: AS_OF, year: 2027 });
  const report = pilotBaseline(camps, scenarios, { asOf: AS_OF, year: 2027, careRules });

  it('leaves the frozen baseline unchanged without sheets', () => {
    expect(without.sessions).toMatchObject({ withCompleteQuote: 0, withReviewedCareRules: 0 });
    expect(without.scenarios.met.completeQuote).toBe(0);
    expect(without.scenarios.missingFacts['required-charges-not-recorded']).toBe(12);
  });

  it('counts sessions with a complete quote for the regular day', () => {
    expect(report.sessions).toMatchObject({ datedSessions: 74, withReviewedCareRules: 45, withCompleteQuote: 34 });
    expect(report.sessions.unknown).toMatchObject({ 'required-charges-not-recorded': 29, 'quote-incomplete': 11 });
  });

  it('meets the core measure only where every required charge is known and the hours are covered', () => {
    expect(report.scenarios.met).toEqual({
      scheduleFit: 10, scheduleFitWithTuition: 10, completeQuote: 9, scheduleFitRecentlyAvailable: 0, completeQuoteRecentlyAvailable: 0,
    });
    expect(report.scenarios.missingFacts).toEqual({ 'hours-short': 6, 'hours-unknown': 3, ineligible: 1, 'quote-incomplete': 1 });
  });

  it('keeps an option with an unknown required fee out of the core measure', () => {
    // S12 spans the week whose field trip fee is unknown.
    const row = report.scenarios.rows.find((r) => r.id === 'S12')!;
    expect(row.measures.scheduleFitWithTuition).toMatchObject({ options: 3, met: true });
    expect(row.measures.completeQuote).toMatchObject({ options: 2, met: false });
    expect(row.missingFact).toBe('quote-incomplete');
  });

  it('treats a reviewed closure inside the session dates as uncovered', () => {
    // S13 includes a day the provider is closed.
    const row = report.scenarios.rows.find((r) => r.id === 'S13')!;
    expect(row.measures.scheduleFit.options).toBe(2);
    expect(row.missingFact).toBe('hours-short');
  });

  it('prices care the family needs, once per season', () => {
    // S04 needs 7:30–6:00: morning and afternoon care on top of tuition.
    expect(report.scenarios.rows.find((r) => r.id === 'S04')!.measures.completeQuote.options).toBe(1);
  });
});

describe('the --care-rules option', () => {
  it('is for fixture runs only and validates its file', () => {
    expect(parseArgs(['--fixture', 'x.json', '--care-rules', 'y.json']).careRules).toBe('y.json');
    expect(() => parseArgs(['--care-rules', 'y.json'])).toThrow(/only with --fixture/);
    expect(() => careRulesFixture([{ campId: 'a' }])).toThrow(/array of care sheets/);
    expect(careRulesFixture([{ campId: 'a', season: 2027, options: [], fees: [] }]).a[0]).toMatchObject({ operatingWeekdays: [1, 2, 3, 4, 5] });
  });
});
