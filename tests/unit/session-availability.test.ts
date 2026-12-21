/**
 * Session availability rules (roadmap L–M) without a database: switches,
 * the transition engine, the delivery recheck, replay of the acceptance
 * fixture, source parsing and family-facing labels. Synthetic data only.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  alertableSource,
  availabilityOverview,
  mixedAvailability,
  availabilitySwitches,
  checkedAgo,
  chipKind,
  DAILY_EMAIL_CAP,
  decide,
  deliveryVerdict,
  mapStatus,
  nextFetchDelayMinutes,
  observedLine,
  parseExport,
  parseFeed,
  parseSourceInput,
  parseStatusMap,
  replay,
  type DeliveryFacts,
  type Projection,
  type ReplayStep,
} from '@/lib/session-availability';

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 2, 1, h, m)).toISOString();
const obs = (status: Projection['status'], h: number, extra: Partial<Parameters<typeof decide>[1]> = {}) => ({
  observation: 'o' + h, status, observedAt: at(h), expiresAt: at(h + 6), revision: 'r1', run: 'run' + h, ...extra,
});

describe('switches', () => {
  it('are each off by default and independent', () => {
    const off = availabilitySwitches({});
    expect([off.display.mode, off.ingest.mode, off.alerts.mode, off.live]).toEqual(['off', 'off', 'off', false]);
    const some = availabilitySwitches({ CAMPFIT_AVAILABILITY_INGEST: 'on', CAMPFIT_AVAILABILITY_ALERTS_SEND: 'yes' });
    expect([some.display.mode, some.ingest.mode, some.alerts.mode, some.live]).toEqual(['off', 'on', 'off', false]);
    expect(availabilitySwitches({ CAMPFIT_AVAILABILITY_ALERTS_SEND: ' LIVE ' }).live).toBe(true);
  });
});

describe('decide', () => {
  const now = new Date(at(12));
  it('ignores an observation older than the current one', () => {
    const cur = decide(null, obs('FULL', 10), now, true).next;
    expect(decide(cur, obs('OPEN', 9), now, true).outcome).toBe('OUT_OF_ORDER');
    expect(decide(cur, obs('OPEN', 10, { observation: 'dup' }), now, true).outcome).toBe('OUT_OF_ORDER');
  });

  it('does not apply an observation already expired on arrival', () => {
    expect(decide(null, obs('OPEN', 1, { expiresAt: at(2) }), now, true)).toMatchObject({ outcome: 'STALE', next: null });
  });

  it('never reopens on an initial open, an unknown in between, an expired gap or a changed session', () => {
    expect(decide(null, obs('OPEN', 10), now, true).reopen).toBeNull();
    const full = decide(null, obs('FULL', 8), now, true).next;
    const unknown = decide(full, obs('UNKNOWN', 9), now, true).next;
    expect(decide(unknown, obs('OPEN', 10), now, true).reopen).toBeNull();
    const shortFull = decide(null, obs('FULL', 6, { expiresAt: at(7) }), new Date(at(6, 30)), true).next;
    expect(decide(shortFull, obs('OPEN', 10), now, true).reopen).toBeNull();
    expect(decide(full, obs('OPEN', 10, { revision: 'r2' }), now, true).reopen).toBeNull();
  });

  it('reopens on one authoritative event and keeps one reopening across repeated opens', () => {
    const full = decide(null, obs('WAITLIST', 9), now, true).next;
    const open = decide(full, obs('OPEN', 10), now, true);
    expect(open.reopen).toEqual({ from: 'WAITLIST', opened: 'o10', confirmed: 'o10' });
    const kept = decide({ ...open.next!, reopening: 'R1' }, obs('OPEN', 11), now, true);
    expect(kept.reopen).toBeNull();
    expect(kept.next?.reopening).toBe('R1');
    expect(decide(kept.next, obs('FULL', 11, { observedAt: at(11, 30) }), now, true).next?.reopening).toBeNull();
  });

  it('needs a second open from a different run when the source is not authoritative', () => {
    const full = decide(null, obs('FULL', 8), now, false).next;
    const first = decide(full, obs('OPEN', 9, { run: 'a' }), now, false);
    expect(first.reopen).toBeNull();
    expect(first.next?.pending).toEqual({ observation: 'o9', from: 'FULL', run: 'a' });
    expect(decide(first.next, obs('OPEN', 10, { run: 'a' }), now, false).reopen).toBeNull();
    expect(decide(first.next, obs('OPEN', 10, { run: 'b' }), now, false).reopen).toEqual({ from: 'FULL', opened: 'o9', confirmed: 'o10' });
    expect(decide(first.next, obs('FULL', 10), now, false).next?.pending).toBeNull();
  });
});

describe('deliveryVerdict', () => {
  const now = new Date(at(12));
  const facts = (patch: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
    watch: { state: 'ACTIVE', expiresAt: at(30), since: at(1) }, detectedAt: at(11), consent: true, publicListing: true,
    sourceActive: true, current: { status: 'OPEN', expiresAt: at(14), reopening: 'R1' }, reopening: 'R1',
    recent: [], session: 's1', ...patch,
  });
  it('sends only when every recheck passes', () => {
    expect(deliveryVerdict(facts(), now)).toBe('SEND');
    expect(deliveryVerdict(facts({ watch: null }), now)).toBe('WATCH_INACTIVE');
    expect(deliveryVerdict(facts({ watch: { state: 'PAUSED', expiresAt: at(30), since: at(1) } }), now)).toBe('WATCH_INACTIVE');
    expect(deliveryVerdict(facts({ watch: { state: 'ACTIVE', expiresAt: at(30), since: at(11, 30) } }), now)).toBe('WATCH_INACTIVE');
    expect(deliveryVerdict(facts({ watch: { state: 'ACTIVE', expiresAt: at(12), since: at(1) } }), now)).toBe('WATCH_EXPIRED');
    expect(deliveryVerdict(facts({ consent: false }), now)).toBe('NO_CONSENT');
    expect(deliveryVerdict(facts({ publicListing: false }), now)).toBe('NOT_PUBLIC');
    expect(deliveryVerdict(facts({ sourceActive: false }), now)).toBe('SOURCE_NOT_ACTIVE');
    expect(deliveryVerdict(facts({ current: { status: 'FULL', expiresAt: at(14), reopening: null } }), now)).toBe('NO_LONGER_OPEN');
    expect(deliveryVerdict(facts({ current: null }), now)).toBe('NO_LONGER_OPEN');
    expect(deliveryVerdict(facts({ current: { status: 'OPEN', expiresAt: at(11), reopening: 'R1' } }), now)).toBe('STALE');
    expect(deliveryVerdict(facts({ current: { status: 'OPEN', expiresAt: at(14), reopening: 'R2' } }), now)).toBe('SUPERSEDED');
  });
  it('holds a 24-hour cooldown per session and a daily cap per family', () => {
    expect(deliveryVerdict(facts({ recent: [{ session: 's1', sentAt: at(0) }] }), now)).toBe('COOLDOWN');
    expect(deliveryVerdict(facts({ recent: [{ session: 's1', sentAt: new Date(Date.parse(at(11)) - 86400_000).toISOString() }] }), now)).toBe('SEND');
    const others = Array.from({ length: DAILY_EMAIL_CAP }, (_, i) => ({ session: 'x' + i, sentAt: at(2 + i) }));
    expect(deliveryVerdict(facts({ recent: others }), now)).toBe('DAILY_CAP');
  });
});

describe('replay acceptance fixture', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/session-availability/acceptance.json', 'utf8')) as {
    cases: Array<{ name: string; authoritative?: boolean; steps: ReplayStep[]; expect: { reopenings: number; sent: number } }>;
  };
  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const result = replay(c.steps, { authoritative: c.authoritative });
    expect({ reopenings: result.reopenings, sent: result.sent }).toEqual(c.expect);
  });
  it('produces exactly one notification for full → open → open and none twice', () => {
    const r = replay(fixture.cases[0].steps);
    expect(r.steps.filter((s) => s.delivery === 'SEND')).toHaveLength(1);
  });
});

describe('source parsing', () => {
  it('reads explicit status definitions and treats anything else as unknown', () => {
    const map = parseStatusMap('Sold out = FULL\nSpots available = OPEN\n\nJoin waitlist = WAITLIST');
    expect('value' in map && map.value).toEqual({ 'sold out': 'FULL', 'spots available': 'OPEN', 'join waitlist': 'WAITLIST' });
    expect('error' in parseStatusMap('open = MAYBE')).toBe(true);
    expect('error' in parseStatusMap('')).toBe(true);
    const value = (map as { value: Record<string, string> }).value;
    expect(mapStatus(value, '  SOLD OUT ')).toBe('FULL');
    expect(mapStatus(value, 'Almost full')).toBe('UNKNOWN');
  });

  it('parses an operator CSV export with quotes and rejects bad rows', () => {
    const rows = parseExport('ID,Status,Observed At,Start Date,End Date\n"A-1","Sold out",2027-03-01T10:15:00-07:00,2027-06-08,2027-06-12\nA-2,"Open, few spots",,,');
    expect(rows).toEqual({ value: [
      { externalId: 'A-1', rawStatus: 'Sold out', observedAt: '2027-03-01T17:15:00.000Z', startDate: '2027-06-08', endDate: '2027-06-12' },
      { externalId: 'A-2', rawStatus: 'Open, few spots', observedAt: null, startDate: null, endDate: null },
    ] });
    expect('error' in parseExport('id,status\n')).toBe(true);
    expect('error' in parseExport('name,state\nA,Open')).toBe(true);
    expect('error' in parseExport('id,status,observed_at\nA,Open,March 1')).toBe(true);
    expect('error' in parseExport('id,status,start_date\nA,Open,6/8/2027')).toBe(true);
  });

  it('parses the feed contract and rejects anything else', () => {
    expect(parseFeed({ generatedAt: '2027-03-01T17:00:00Z', sessions: [{ id: 7, status: 'Open', startDate: '2027-06-08' }] })).toEqual({
      value: { generatedAt: '2027-03-01T17:00:00.000Z', rows: [{ externalId: '7', rawStatus: 'Open', observedAt: null, startDate: '2027-06-08', endDate: null }] },
    });
    expect(parseFeed({ items: [] })).toEqual({ error: 'FEED_SHAPE' });
    expect(parseFeed({ sessions: [{ status: 'Open' }] })).toEqual({ error: 'FEED_ROW' });
    expect(parseFeed(null)).toEqual({ error: 'FEED_SHAPE' });
  });

  it('requires written permission, a contact, an https feed and bound listings', () => {
    const base = { name: 'Pilot feed', kind: 'FEED', feedUrl: 'https://feed.example/sessions.json', refreshMinutes: 360, ttlMinutes: 720,
      statusMap: 'open = OPEN\nfull = FULL', permission: true, permissionRef: 'Private review folder, item 12', contact: 'Operations lead', camps: 'a, b, a' };
    const ok = parseSourceInput(base);
    expect('value' in ok && ok.value).toMatchObject({ kind: 'FEED', camps: ['a', 'b'], timeZone: 'America/Denver', authoritative: false });
    expect(parseSourceInput({ ...base, permission: false })).toEqual({ error: expect.stringContaining('written permission') });
    expect(parseSourceInput({ ...base, contact: '' })).toEqual({ error: expect.stringContaining('contact') });
    expect(parseSourceInput({ ...base, feedUrl: 'http://feed.example/x' })).toEqual({ error: expect.stringContaining('https') });
    expect(parseSourceInput({ ...base, feedUrl: 'https://user:pw@feed.example/x' })).toEqual({ error: expect.stringContaining('https') });
    expect(parseSourceInput({ ...base, refreshMinutes: 5 })).toEqual({ error: expect.stringContaining('refresh') });
    expect(parseSourceInput({ ...base, camps: '' })).toEqual({ error: expect.stringContaining('listings') });
    expect(parseSourceInput({ ...base, timeZone: 'Mars/Base' })).toEqual({ error: expect.stringContaining('time zone') });
    const exportSource = parseSourceInput({ ...base, kind: 'EXPORT', feedUrl: 'ignored' });
    expect('value' in exportSource && exportSource.value).toMatchObject({ feedUrl: null, refreshMinutes: null });
  });

  it('backs off a failing feed without exceeding a day or going under the permitted rate', () => {
    expect(nextFetchDelayMinutes(30, 0)).toBe(30);
    expect(nextFetchDelayMinutes(30, 2)).toBe(120);
    expect(nextFetchDelayMinutes(360, 10)).toBe(1440);
    // A weekly permit is a floor: backoff never fetches sooner than that.
    expect(nextFetchDelayMinutes(10080, 0)).toBe(10080);
    expect(nextFetchDelayMinutes(10080, 6)).toBe(10080);
    expect(nextFetchDelayMinutes(2880, 3)).toBe(2880);
  });

  it('allows reopen alerts only from feeds checked more often than daily', () => {
    expect(alertableSource({ kind: 'FEED', refreshMinutes: 30 })).toBe(true);
    expect(alertableSource({ kind: 'FEED', refreshMinutes: 1439 })).toBe(true);
    expect(alertableSource({ kind: 'FEED', refreshMinutes: 1440 })).toBe(false);
    expect(alertableSource({ kind: 'EXPORT', refreshMinutes: null })).toBe(false);
  });
});

describe('what families see', () => {
  const now = new Date(at(12));
  it('turns an expired reading into “check provider”', () => {
    expect(chipKind('OPEN', at(13), now)).toBe('open');
    expect(chipKind('FULL', at(11), now)).toBe('check');
    expect(chipKind('COMING_SOON', at(13), now)).toBe('soon');
  });
  it('calls a listing mixed only for two or more fresh, known states', () => {
    expect(mixedAvailability(['open', 'full'])).toBe(true);
    expect(mixedAvailability(['full', 'full', 'check', 'unknown'])).toBe(false);
    expect(mixedAvailability(['open'])).toBe(false);
  });
  it('counts a mixed listing, keeping untracked sessions visible', () => {
    const v = (kind: 'open' | 'full') => ({ kind, observedAt: at(10), checkEvery: 30, alertable: true, test: false });
    expect(availabilityOverview([v('open'), v('full'), v('full'), null])).toEqual({ open: 1, full: 2, untracked: 1 });
  });
  it('says when it was checked in English and Spanish', () => {
    expect(checkedAgo(at(10), now, 'en')).toBe('2 hours ago');
    expect(checkedAgo(at(10), now, 'es')).toBe('hace 2 horas');
    expect(checkedAgo(at(11, 55), now, 'en')).toBe('5 minutes ago');
  });
  it('writes the email time line in the source time zone without promising a seat', () => {
    expect(observedLine('2027-03-01T16:15:00Z', 'America/Chicago')).toBe('The provider showed this session open at 10:15 AM Central Time on March 1.');
    expect(observedLine('2027-07-01T16:15:00Z', 'America/Denver')).toContain('10:15 AM Mountain Time');
  });
});
