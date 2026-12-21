import { describe, expect, it } from 'vitest';
import {
  nextPrepMarks,
  nextPrepStep,
  parsePrepInput,
  parsePrepRecheck,
  prepChecklist,
  prepLink,
  prepState,
  readPrepMarks,
  stepsChanged,
  writePrepMarks,
  type PrepListing,
  type PrepRecord,
} from '@/lib/registration-prep';
import { readRollout, rolloutMode, rolloutPreview, rolloutShows } from '@/lib/rollout';

// Synthetic listings and checklists only: no real provider's steps or links.
const TODAY = '2026-12-20';
const listing: PrepListing = {
  websiteUrl: 'https://camp.example/summer', communitySlug: 'denver',
  campType: 'SUMMER_DAY', campTypes: ['SUMMER_DAY'], registrationSeason: null,
};
const record: PrepRecord = {
  id: 'prep-1', campId: 'camp-1', season: 2027, status: 'PUBLISHED',
  steps: [
    { text: 'Create a family account', url: 'https://register.example/account', due: null },
    { text: 'Upload the health form', url: null, due: '2027-01-03' },
  ],
  sourceUrl: 'https://camp.example/summer/register', revision: 1, revisedAt: '2026-12-18T17:00:00.000Z',
  reviewedOn: '2026-12-18', expiresOn: '2027-01-17', reviewedBy: 'staff@campfit.test',
  listingWebsite: 'https://camp.example/summer', listingCommunity: 'denver', version: 1,
};

describe('rollout switch', () => {
  it('is off unless set to staff or on', () => {
    for (const raw of [undefined, '', 'true', '1', 'yes', 'everyone', 'of']) expect(rolloutMode(raw)).toBe('off');
    expect(rolloutMode(' Staff ')).toBe('staff');
    expect(rolloutMode('ON')).toBe('on');
  });

  it('scopes families to listed listings or communities, and staff see everything as a preview', () => {
    const scoped = readRollout('X', { X: 'on', X_LISTINGS: 'camp-1, camp-2', X_COMMUNITIES: 'boulder' });
    const family = { staff: false, userId: null };
    const staff = { staff: true, userId: 'staff' };
    expect(rolloutShows(scoped, family, { id: 'camp-1', communitySlug: 'denver' })).toBe(true);
    expect(rolloutShows(scoped, family, { id: 'camp-9', communitySlug: 'boulder' })).toBe(true);
    expect(rolloutShows(scoped, family, { id: 'camp-9', communitySlug: 'denver' })).toBe(false);
    expect(rolloutShows(scoped, staff, { id: 'camp-9', communitySlug: 'denver' })).toBe(true);
    expect(rolloutPreview(scoped, staff, { id: 'camp-9', communitySlug: 'denver' })).toBe(true);
    expect(rolloutPreview(scoped, staff, { id: 'camp-1', communitySlug: 'denver' })).toBe(false);
  });

  it('shows staff mode to staff and named pilot accounts only', () => {
    const pilot = readRollout('X', { X: 'staff', X_ACCOUNTS: 'parent-a' });
    const camp = { id: 'camp-1', communitySlug: 'denver' };
    expect(rolloutShows(pilot, { staff: false, userId: null }, camp)).toBe(false);
    expect(rolloutShows(pilot, { staff: false, userId: 'parent-b' }, camp)).toBe(false);
    expect(rolloutShows(pilot, { staff: false, userId: 'parent-a' }, camp)).toBe(true);
    expect(rolloutPreview(pilot, { staff: false, userId: 'parent-a' }, camp)).toBe(false);
    expect(rolloutPreview(pilot, { staff: true, userId: 'staff' }, camp)).toBe(true);
    expect(rolloutShows(readRollout('X', {}), { staff: true, userId: 'staff' }, camp)).toBe(false);
  });
});

describe('staff input', () => {
  const body = {
    season: 2027, sourceUrl: 'https://camp.example/register', reviewedOn: '2026-12-18', expiresOn: '2027-01-17',
    steps: [{ text: '  Create   a family account ', url: '' }, { text: '', url: '', due: '' }, { text: 'Find the waiver', due: '2027-01-02' }],
  };
  const opts = { today: TODAY, seasons: [2026, 2027, 2028] };

  it('accepts a short checklist and drops blank rows', () => {
    expect(parsePrepInput(body, opts)).toEqual({
      value: {
        season: 2027, sourceUrl: 'https://camp.example/register', reviewedOn: '2026-12-18', expiresOn: '2027-01-17',
        steps: [{ text: 'Create a family account', url: null, due: null }, { text: 'Find the waiver', url: null, due: '2027-01-02' }],
      },
    });
  });

  it.each([
    [{ season: 2030 }, 'season'],
    [{ steps: [] }, 'at least one step'],
    [{ steps: [{ text: 'ok' }] }, 'say what to do'],
    [{ steps: [{ text: 'x'.repeat(241) }] }, 'under 240'],
    [{ steps: Array.from({ length: 7 }, (_, i) => ({ text: 'Step number ' + i })) }, '6 steps'],
    [{ steps: [{ text: 'Open the form', url: 'javascript:alert(1)' }] }, 'http or https'],
    [{ steps: [{ text: 'Open the form', url: 'https://user:pw@camp.example/' }] }, 'http or https'],
    [{ steps: [{ text: 'Open the form', due: '2027-02-30' }] }, 'not a date'],
    [{ sourceUrl: 'camp.example' }, 'provider page'],
    [{ reviewedOn: '2026-12-21' }, 'last 30 days'],
    [{ reviewedOn: '2026-11-01' }, 'last 30 days'],
    [{ expiresOn: '2026-12-19' }, 'expiry'],
    [{ expiresOn: '2027-04-18' }, 'expiry'],
  ])('rejects %o', (patch, message) => {
    const result = parsePrepInput({ ...body, ...patch }, opts);
    expect('error' in result && result.error).toContain(message);
  });

  it('keeps links to plain http(s) addresses', () => {
    expect(prepLink('https://forms.example/a?b=1')).toBe('https://forms.example/a?b=1');
    expect(prepLink('')).toBeNull();
    expect(prepLink('ftp://camp.example/')).toBeUndefined();
    expect(prepLink('https://localhost/')).toBeUndefined();
  });

  it('rechecks for at most the longest review period', () => {
    expect(parsePrepRecheck({}, TODAY)).toEqual({ value: { reviewedOn: TODAY, expiresOn: '2027-01-19' } });
    expect('error' in parsePrepRecheck({ expiresOn: '2027-06-01' }, TODAY)).toBe(true);
  });
});

describe('when families see a checklist', () => {
  it('shows a published, current, unexpired checklist with a step still to do', () => {
    expect(prepState(record, listing, TODAY)).toBe('live');
  });

  it.each([
    ['draft', { status: 'DRAFT' as const }, listing],
    ['withdrawn', { status: 'WITHDRAWN' as const }, listing],
    ['source', {}, { ...listing, websiteUrl: 'https://camp.example/new-site' }],
    ['source', {}, { ...listing, communitySlug: 'boulder' }],
    ['ended', { season: 2026 }, listing],
    ['upcoming', { season: 2028 }, listing],
    ['ended', {}, { ...listing, registrationSeason: 2028 }],
    ['expired', { expiresOn: '2026-12-19' }, listing],
    ['past', { steps: [{ text: 'Apply for aid', url: null, due: '2026-12-15' }] }, listing],
  ])('hides it when %s', (state, patch, where) => {
    expect(prepState({ ...record, ...patch }, where, TODAY)).toBe(state);
  });

  it('follows the school year for school-break programs', () => {
    const breaks = { ...listing, campType: 'SCHOOL_BREAK' as const, campTypes: ['SCHOOL_BREAK' as const] };
    const thisYear = { ...record, season: 2026, expiresOn: '2026-06-30', reviewedOn: '2026-05-20' };
    expect(prepState(thisYear, breaks, '2026-05-31')).toBe('live');
    expect(prepState(record, breaks, '2026-05-31')).toBe('upcoming');
    // The school year turns over in June.
    expect(prepState(thisYear, breaks, '2026-06-01')).toBe('ended');
  });

  it('marks passed steps instead of dropping them, and carries no staff identity', () => {
    const checklist = prepChecklist(record, listing, '2027-01-05')!;
    expect(checklist.steps.map((s) => s.past)).toEqual([false, true]);
    expect(checklist.seasonLabel).toBe('Summer 2027');
    expect(JSON.stringify(checklist)).not.toContain('staff@campfit.test');
    expect(checklist).not.toHaveProperty('version');
    expect(prepChecklist({ ...record, status: 'DRAFT' }, listing, TODAY)).toBeNull();
  });
});

describe('revisions and check marks', () => {
  it('starts a new revision only when the instructions change', () => {
    const same = record.steps.map((s) => ({ ...s, text: ` ${s.text.replace(' ', '  ')} ` }));
    expect(stepsChanged(record.steps, same)).toBe(false);
    expect(stepsChanged(record.steps, [{ ...record.steps[0], url: 'https://register.example/new' }, record.steps[1]])).toBe(true);
    expect(stepsChanged(record.steps, [record.steps[0], { ...record.steps[1], due: '2027-01-04' }])).toBe(true);
    expect(stepsChanged(record.steps, [record.steps[1], record.steps[0]])).toBe(true);
  });

  it('keeps marks for the same revision and clears them for a new one', () => {
    const stored = writePrepMarks(1, [1, 0, 1]);
    expect(readPrepMarks(stored, 1, 2)).toEqual({ done: [0, 1], cleared: false, newer: false });
    expect(readPrepMarks(stored, 2, 2)).toEqual({ done: [], cleared: true, newer: false });
    expect(readPrepMarks(writePrepMarks(1, []), 2, 2)).toEqual({ done: [], cleared: false, newer: false });
    expect(readPrepMarks('{not json', 1, 2)).toEqual({ done: [], cleared: false, newer: false });
    expect(readPrepMarks(null, 1, 2)).toEqual({ done: [], cleared: false, newer: false });
    expect(readPrepMarks(JSON.stringify({ r: 1, d: [0, 7, -1, 'x'] }), 1, 2)).toEqual({ done: [0], cleared: false, newer: false });
  });

  it('never lets a tab still showing an older revision clear or overwrite newer marks', () => {
    // Another tab loaded revision 2 and ticked its first step.
    const newer = writePrepMarks(2, [0]);
    // The old tab, still on revision 1, sees no marks and is told to reload, without clearing.
    expect(readPrepMarks(newer, 1, 2)).toEqual({ done: [], cleared: false, newer: true });
    // Ticking in the old tab writes nothing.
    expect(nextPrepMarks(newer, 1, 2, 1, true)).toBeNull();
    expect(nextPrepMarks(newer, 1, 2, 0, false)).toBeNull();
    // The current tab still reads its own marks.
    expect(readPrepMarks(newer, 2, 2)).toEqual({ done: [0], cleared: false, newer: false });
  });

  it('merges a tick into what is stored now, so two tabs on the same revision keep both marks', () => {
    const afterOtherTab = writePrepMarks(2, [0]);
    expect(nextPrepMarks(afterOtherTab, 2, 3, 2, true)).toBe(writePrepMarks(2, [0, 2]));
    expect(nextPrepMarks(afterOtherTab, 2, 3, 0, false)).toBe(writePrepMarks(2, []));
    // Older stored marks are replaced by this revision's.
    expect(nextPrepMarks(writePrepMarks(1, [0, 1]), 2, 3, 2, true)).toBe(writePrepMarks(2, [2]));
    expect(nextPrepMarks(null, 2, 3, 1, true)).toBe(writePrepMarks(2, [1]));
  });

  it('leads with the first step that is neither done nor past', () => {
    const checklist = prepChecklist({ ...record, steps: [...record.steps, { text: 'Pick sessions', url: null, due: null }] }, listing, '2027-01-05')!;
    expect(nextPrepStep(checklist, [])?.index).toBe(0);
    expect(nextPrepStep(checklist, [0])?.index).toBe(2);
    expect(nextPrepStep(checklist, [0, 2])).toBeNull();
  });
});
