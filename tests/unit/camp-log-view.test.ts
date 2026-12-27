import { describe, expect, it } from 'vitest';

import { runOutcome, campLogOutcome, campLogOutcomeCounts, campLogOutcomeNote, outputCapCount } from '@/app/admin/crawls/camp-log-view';

describe('crawl camp-log outcome', () => {
  it('never shows an incomplete run as unchanged or plainly changed', () => {
    const incomplete = { reason: 'provider-failure', unreadRanges: 2 };
    expect(campLogOutcome({ status: 'no_changes', incomplete })).toBe('incomplete');
    expect(campLogOutcome({ status: 'ok', incomplete })).toBe('incomplete');
    expect(campLogOutcome({ status: 'error', incomplete })).toBe('error');
    expect(campLogOutcome({ status: 'no_changes' })).toBe('unchanged');
    expect(campLogOutcome({ status: 'ok' })).toBe('changed');

    const note = campLogOutcomeNote({ status: 'no_changes', incomplete, fieldsChanged: [] })!;
    expect(note).toContain('Extraction incomplete (provider-failure)');
    expect(note).toContain('not a confirmation that the page is unchanged');
    expect(note).not.toContain('data looks current');
    expect(campLogOutcomeNote({ status: 'no_changes', fieldsChanged: [] })).toBe('No changes proposed from this page.');
  });

  it('shows a partial read alongside a protected review without counting it twice', () => {
    const entry = { status: 'review_preserved', fieldsChanged: [],
      incomplete: { reason: 'provider-failure', unreadRanges: 1 } } as const;
    expect(campLogOutcomeCounts([entry])).toEqual({ changed: 0, unchanged: 0, incomplete: 0, error: 0, preserved: 1 });
    const note = campLogOutcomeNote({ ...entry, fieldsChanged: [] });
    expect(note).toContain('open review');
    expect(note).toContain('new read was incomplete');
    expect(note).not.toContain('No change');
  });

  it('counts incomplete entries on their own', () => {
    expect(campLogOutcomeCounts([
      { status: 'ok' },
      { status: 'no_changes' },
      { status: 'no_changes', incomplete: { reason: 'max-chunks', unreadRanges: 3 } },
      { status: 'error' },
      { status: 'review_preserved' },
      { status: 'error', error: 'review-preserved: pending' },
    ])).toEqual({ changed: 1, unchanged: 1, incomplete: 1, error: 1, preserved: 2 });
  });

  it('counts pages that hit the output cap among pages that were extracted', () => {
    expect(outputCapCount([
      { status: 'ok', incomplete: { reason: 'output-truncated', unreadRanges: 1, outputTruncated: true } },
      { status: 'no_changes', incomplete: { reason: 'provider-failure', unreadRanges: 1, outputTruncated: false } },
      { status: 'no_changes' },
      { status: 'error' },
      // Written before the flag existed: not counted as a cap hit.
      { status: 'no_changes', incomplete: { reason: 'output-truncated', unreadRanges: 1 } },
    ])).toEqual({ truncated: 1, extracted: 4 });
  });

  it('includes measured failures and excludes cached listings from the cutoff rate', () => {
    expect(outputCapCount([
      { status:'error', budget:{mode:'learn',model:'test',limit:2048,focused:false,calls:2,cutoffs:1,
        reported:1,errors:1,tokens:2048,peak:2048} },
      { status:'no_changes' },
    ])).toEqual({ truncated:1, extracted:1 });
  });

  it('builds the incomplete note from what was actually withheld or filled', () => {
    const base = { reason: 'output-truncated', unreadRanges: 1, outputTruncated: true };
    const listsOnly = campLogOutcomeNote({
      status: 'no_changes', fieldsChanged: [],
      incomplete: { ...base, withheldListFields: ['schedules', 'pricing', 'ageGroups'] },
    })!;
    expect(listsOnly).toContain('List updates for sessions, pricing, age groups were withheld');
    expect(listsOnly).not.toContain('No change was found');

    const scalarOnly = campLogOutcomeNote({ status: 'ok', fieldsChanged: ['city'], incomplete: base })!;
    expect(scalarOnly).toContain('The proposal covers only what was read.');
    expect(scalarOnly).not.toContain('withheld');

    const populated = campLogOutcomeNote({ status: 'ok', fieldsChanged: ['ageGroups'], incomplete: { ...base, populatedListFields: ['ageGroups'] } })!;
    expect(populated).toContain('possibly missing entries: age groups');
    expect(populated).not.toContain('withheld');
  });
});

it('separates legacy protected reviews from errors without masking interruptions or real failures', () => {
  const held = { campId: 'a', url: 'https://arts.example', error: 'review-preserved: earlier choices' };
  const run = {
    status: 'FAILED' as const, totalCamps: 1, processedCamps: 1, errorCount: 1,
    errorLog: [held], campLog: [],
  };
  expect(runOutcome(run)).toEqual({ status: 'Preserved', failed: 0, preserved: 1, missing: [held] });
  expect(runOutcome({ ...run, totalCamps: 2 }).status).toBe('FAILED');
  expect(runOutcome({ ...run, status: 'RUNNING' }).status).toBe('RUNNING');
  expect(runOutcome({ ...run, errorLog: [held, { ...held, campId: 'run', error: 'run aborted' }] }))
    .toMatchObject({ status: 'FAILED', failed: 1, preserved: 1 });
  const entry = {
    ...held, campName: 'Arts', model: 'fixture', status: 'error' as const,
    proposals: 0, durationMs: 20, processedAt: '2026-11-02', fieldsChanged: [],
  };
  expect(runOutcome({ ...run, campLog: [entry] }))
    .toEqual({ status: 'Preserved', failed: 0, preserved: 1, missing: [] });
});
