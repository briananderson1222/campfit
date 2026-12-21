import { describe, expect, it } from 'vitest';
import { audience, formatPrice, sessionSummary, sessions, validateSessionDrafts } from '@/lib/admin/session-drafts';

const leads = [{ name: 'Greater Austin YMCA', websiteUrl: 'https://www.austinymca.org/camp/summer-day/' }];
const draft = () => ({
  provider: 'Greater Austin YMCA',
  site: 'https://www.austinymca.org/camp/summer-day/',
  communitySlug: 'austin',
  slug: 'austin-ymca-summer-day-camp',
  name: 'Greater Austin YMCA Summer Day Camp',
  url: 'https://www.austinymca.org/camp/summer-day/',
  calendar: 'https://www.austinymca.org/camp/summer-day/',
  checkedOn: '2026-12-20',
  city: 'Austin',
  state: 'TX',
  address: '',
  zip: '78701',
  category: 'MULTI_ACTIVITY',
  campType: 'SUMMER_DAY',
  description: 'Full-day summer camp.',
  note: 'Confirm the site.',
  minAge: 5,
  maxAge: 12,
  sessions: [
    {
      label: 'Week 1',
      startDate: '2027-06-01',
      endDate: '2027-06-04',
      startTime: '9:00 AM',
      endTime: '4:00 PM',
      earlyDropOff: '7:00 AM',
      latePickup: '6:00 PM',
      price: { amount: 199.99, unit: 'PER_WEEK', label: 'Members' },
    },
  ],
});
type Draft = Record<string, unknown> & { sessions: Record<string, unknown>[] };
const check = (change: (d: Draft) => void, taken = {}) => {
  const d = draft() as Draft;
  change(d);
  return validateSessionDrafts('austin', [d], leads, taken);
};

describe('session draft validation', () => {
  it('accepts a sourced listing with dollars and cents', () => {
    expect(check(() => {})).toEqual([]);
    expect(validateSessionDrafts('austin', [], leads)).toEqual([]);
  });

  it.each([
    ['an impossible month', (d: Draft) => (d.sessions[0].startDate = '2027-13-01'), 'dates must be YYYY-MM-DD'],
    ['a rolled-over day', (d: Draft) => (d.sessions[0].endDate = '2027-02-30'), 'dates must be YYYY-MM-DD'],
    ['another year', (d: Draft) => (d.sessions[0].startDate = '2026-06-01'), 'dates must be in 2027'],
    ['a reversed session', (d: Draft) => (d.sessions[0].endDate = '2027-05-30'), 'ends before it starts'],
    ['a 24-hour time', (d: Draft) => (d.sessions[0].endTime = '16:00'), 'endTime must look like 9:00 AM'],
    ['drop-off after the start', (d: Draft) => (d.sessions[0].earlyDropOff = '9:30 AM'), 'early drop-off'],
    ['pickup without an end', (d: Draft) => delete d.sessions[0].endTime, 'late pickup must be after'],
    ['an invalid check date', (d: Draft) => (d.checkedOn = '2026-02-31'), 'checkedOn'],
    ['a Denver city', (d: Draft) => (d.city = 'Denver'), 'city must be one of the Austin'],
    ['another area ZIP', (d: Draft) => (d.zip = '87102'), 'zip must be in the Austin area'],
    ['another state', (d: Draft) => (d.state = 'NM'), 'state must be TX'],
    ['another area', (d: Draft) => (d.communitySlug = 'albuquerque'), 'communitySlug must be austin'],
    ['a renamed provider', (d: Draft) => (d.provider = 'Austin YMCA'), 'match one discovery lead exactly'],
    ['a changed site', (d: Draft) => (d.site = 'https://www.austinymca.org/'), 'match one discovery lead exactly'],
    ['a status claim', (d: Draft) => (d.registrationStatus = 'OPEN'), 'unknown field registrationStatus'],
    ['a verification claim', (d: Draft) => (d.verified = true), 'unknown field verified'],
    ['a session status', (d: Draft) => (d.sessions[0].spotsLeft = 3), 'unknown field spotsLeft'],
    ['a dated slug', (d: Draft) => (d.slug = 'austin-ymca-2027'), 'slug must not contain a year'],
    ['another area slug', (d: Draft) => (d.slug = 'ymca-austin'), 'slug must be lowercase words starting with austin-'],
    ['fractions of a cent', (d: Draft) => ((d.sessions[0].price as { amount: number }).amount = 19.999), 'price amount'],
    ['a free price', (d: Draft) => ((d.sessions[0].price as { amount: number }).amount = 0), 'price amount'],
    ['a camp-wide unit', (d: Draft) => ((d.sessions[0].price as { unit: string }).unit = 'PER_CAMP'), 'price unit'],
    ['reversed ages', (d: Draft) => (d.minAge = 13), 'minAge is above maxAge'],
    ['a grade past 12', (d: Draft) => (d.maxGrade = 13), 'maxGrade must be a whole number'],
    ['no sessions', (d: Draft) => (d.sessions = []), 'sessions are required'],
    ['pending dates with sessions', (d: Draft) => (d.datesPending = true), 'dates pending has sessions: []'],
    ['pending dates without a sessions list', (d: Draft) => Object.assign(d, { datesPending: true, sessions: undefined }), 'sessions: []'],
    ['a false pending flag', (d: Draft) => Object.assign(d, { datesPending: false, sessions: [] }), 'datesPending must be true'],
    ['a text pending flag', (d: Draft) => Object.assign(d, { datesPending: 'true', sessions: [] }), 'datesPending must be true'],
    ['half a session grade pair', (d: Draft) => (d.sessions[0].minGrade = 0), 'must both be whole numbers'],
    ['a session grade past 12', (d: Draft) => Object.assign(d.sessions[0], { minGrade: 0, maxGrade: 13 }), 'must both be whole numbers'],
    ['reversed session grades', (d: Draft) => Object.assign(d.sessions[0], { minGrade: 5, maxGrade: 2 }), 'minGrade is above maxGrade'],
    [
      'session grades outside the program',
      (d: Draft) => Object.assign(d, { minGrade: 0, maxGrade: 5 }) && Object.assign(d.sessions[0], { minGrade: 3, maxGrade: 6 }),
      "inside the program's grades",
    ],
    ['an http link', (d: Draft) => (d.calendar = 'http://example.org/'), 'https links'],
    ['an unknown category', (d: Draft) => (d.category = 'toString'), 'unknown category'],
  ])('rejects %s', (_, change, message) => {
    expect(() => check(change)).not.toThrow();
    expect(check(change).join('\n')).toContain(message);
  });

  it('rejects duplicates within and across areas, including Denver drafts', () => {
    const twice = [draft(), { ...draft(), name: 'Other' }];
    expect(validateSessionDrafts('austin', twice, leads).join()).toContain('duplicate slug');
    expect(check(() => {}, { names: ['greater austin ymca summer day camp'.toUpperCase()] }).join()).toContain('duplicate name');
    const session = draft().sessions[0];
    expect(check((d) => (d.sessions = [session, session])).join()).toContain('duplicate session');
  });

  it('allows several programs per provider in one city and omitted optional fields', () => {
    const second = { ...draft(), slug: 'austin-ymca-teen-camp', name: 'Greater Austin YMCA Teen Camp' };
    const bare = draft() as Draft;
    for (const key of ['zip', 'minAge', 'maxAge']) delete bare[key];
    bare.sessions = [{ label: 'Week 1', startDate: '2027-06-01', endDate: '2027-06-04' }];
    expect(validateSessionDrafts('austin', [bare, second], leads)).toEqual([]);
    expect(validateSessionDrafts('denver', [draft()], leads)).toEqual(['denver: not a pilot area']);
    expect(validateSessionDrafts('austin', { length: 1 }, leads)).toEqual(['austin: expected an array']);
  });

  it('accepts session grades inside the program, including one course per grade band on the same day', () => {
    const course = (label: string, minGrade: number, maxGrade: number) => ({ ...draft().sessions[0], label, minGrade, maxGrade });
    expect(
      check((d) => {
        Object.assign(d, { minGrade: -1, maxGrade: 8 });
        d.sessions = [course('Science week', -1, 0), course('Science week', 6, 8)];
      }),
    ).toEqual([]);
    // Without program grades, any valid pair is allowed.
    expect(check((d) => (d.sessions = [course('Week 1', 0, 2)]))).toEqual([]);
  });

  it('accepts a program whose 2027 dates are pending with no sessions', () => {
    expect(check((d) => Object.assign(d, { datesPending: true, sessions: [] }))).toEqual([]);
    expect(sessionSummary({ datesPending: true, sessions: [] })).toBe('2027 dates pending');
    expect(sessionSummary({ sessions: [{}] })).toBe('1 session');
  });

  it('describes audience and per-session price', () => {
    expect(audience({ minAge: 5, maxAge: 12, minGrade: 0, maxGrade: 5 })).toBe('Ages 5–12 · Grades K–5');
    expect(audience({ minGrade: -1 })).toBe('Grades Pre-K+');
    expect(audience({})).toBe('');
    expect(sessions(1)).toBe('1 session');
    expect(sessions(4)).toBe('4 sessions');
    expect(formatPrice({ amount: 199.5, unit: 'PER_WEEK', label: 'Members' })).toBe('$199.50 per week (Members)');
    expect(formatPrice({ amount: 1200, unit: 'PER_SESSION', label: 'All campers' })).toBe('$1,200 per session (All campers)');
  });
});
