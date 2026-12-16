import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

// Values that must never reach the public queue report.
const PRIVATE = ['sunshine-art-camp-boulder', 'https://provider.example.test/summer', 'Registration opens Feb 3'];

type Row = Parameters<typeof import('@/scripts/crawl-queue-report').adaptiveSchedulingSummary>[0][number];
const row = (over: {
  due?: boolean;
  facts?: Row['facts'];
  readPreference?: string;
  readOrder?: string[];
  status?: string;
  phase?: string | null;
}): Row =>
  ({
    due: over.due ?? false,
    facts: over.facts ?? null,
    watch: {
      readPreference: over.readPreference ?? 'insufficient',
      readOrder: over.readOrder ?? ['static', 'browser'],
      release: { status: over.status ?? 'insufficient', phase: over.phase ?? null, within: over.phase === 'within' },
    },
  }) as Row;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('adaptive scheduling queue report line', () => {
  it('imports without running the report or silencing the console', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    const before = console.log;
    await import('@/scripts/crawl-queue-report');
    expect(console.log).toBe(before);
  });

  it('counts method preferences, release windows and scoped rechecks', async () => {
    const { adaptiveSchedulingSummary } = await import('@/scripts/crawl-queue-report');
    const out = adaptiveSchedulingSummary([
      row({ readPreference: 'required', readOrder: ['browser'] }),
      row({ readPreference: 'preferred', readOrder: ['browser', 'static'], status: 'predicted', phase: 'within' }),
      row({ readPreference: 'preferred', readOrder: ['static', 'browser'], status: 'predicted', phase: 'before' }),
      row({ readPreference: 'reprobe', status: 'conflicting' }),
      row({ due: true, facts: { due: ['pricing'], held: [], early: true } }),
      row({ due: false, facts: { due: ['schedules'], held: ['schedules'], early: true } }),
      row({ due: true, facts: { due: ['pricing'], held: [], early: false } }),
    ]);
    expect(out).toEqual({
      readPreference: { required: 1, preferred: 2, reprobe: 1, insufficient: 3 },
      browserFirst: 1,
      releaseWindows: { predicted: 2, conflicting: 1, insufficient: 4 },
      releasePhase: { within: 1, before: 1 },
      factRechecks: { scoped: 3, due: 1, held: 1 },
    });
  });

  it('supports an empty plan', async () => {
    const { adaptiveSchedulingSummary } = await import('@/scripts/crawl-queue-report');
    expect(adaptiveSchedulingSummary([])).toEqual({
      readPreference: {},
      browserFirst: 0,
      releaseWindows: {},
      releasePhase: {},
      factRechecks: { scoped: 0, due: 0, held: 0 },
    });
  });

  it('never publishes free text, field names or identities', async () => {
    const { adaptiveSchedulingSummary } = await import('@/scripts/crawl-queue-report');
    const text = JSON.stringify(
      adaptiveSchedulingSummary([
        row({ readPreference: PRIVATE[0], status: PRIVATE[1], phase: PRIVATE[2] }),
        row({ due: true, facts: { due: ['registrationOpenDate', PRIVATE[2]], held: [PRIVATE[0]], early: true } }),
      ]),
    );
    for (const value of [...PRIVATE, 'registrationOpenDate', 'pricing']) expect(text).not.toContain(value);
    expect(text).toContain('"other":1');
  });

  it('logs the summary once from the plan', () => {
    const source = read('scripts/crawl-queue-report.ts');
    expect(source.match(/log\('Adaptive scheduling', JSON\.stringify\(adaptiveSchedulingSummary\(plan\)\)\)/g)).toHaveLength(1);
  });
});

describe('scheduled and manual date reads', () => {
  const source = read('scripts/refresh-directory.ts');

  it('pass the measured order after the browser requirement', () => {
    expect(source).toMatch(/row\.watch\.requiresRender,\s*(?:\/\/[^\n]*\n\s*)*row\.watch\.readOrder,\s*\)/);
    expect(source.match(/\bdateReader\(/g)).toHaveLength(1);
  });

  it('never gives retry-dates a renderer', () => {
    expect(source).toMatch(/dateReader\(retryDates \? undefined : tryCreateCampfitRenderImpl\(\)\)/);
  });
});
