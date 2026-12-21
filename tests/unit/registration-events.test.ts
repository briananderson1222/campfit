import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  civilToday,
  eventIcsLines,
  eventPhase,
  eventState,
  formatEventDay,
  formatEventTime,
  isTimeZone,
  legacyTimeZone,
  nextEvent,
  parseEventInput,
  reminderAudience,
  reminderDue,
  reminderStillUseful,
  scheduleKey,
  shownOpening,
  splitTimeline,
  zonedInstant,
  type EventRecord,
  type TimelineEvent,
} from '@/lib/registration-events';
import { renderRegistrationReminder } from '@/lib/notifications/registration-reminder-email';
import { readRollout } from '@/lib/rollout';
import { readFileSync } from 'node:fs';

const camp = {
  id: 'museum', communitySlug: 'denver', campType: 'SUMMER_DAY', campTypes: [], registrationSeason: 2027,
  registrationOpenDate: '2027-02-04', registrationOpenTime: '10:00 AM', registrationCloseDate: null,
  schedules: [{ id: 'wk1', label: 'Week 1' }, { id: 'wk2', label: 'Week 2' }],
} as unknown as Parameters<typeof buildTimeline>[0];

function event(over: Partial<EventRecord> = {}): EventRecord {
  return {
    id: 'e1', campId: 'museum', season: 2027, kind: 'OPENING', audience: '', localDate: '2027-02-04', localTime: '10:00',
    timeZone: 'America/Denver', startsAt: '2027-02-04T17:00:00.000Z', allSessions: true, sessionIds: [], status: 'PUBLISHED',
    reviewNote: null, sourceUrl: 'https://museum.example/camp', officialUrl: 'https://museum.example/register', revision: 1,
    reviewedOn: '2026-12-20', reviewedBy: 'staff@campfit.test', version: 1, ...over,
  };
}

describe('time zones', () => {
  it('derives UTC from a known wall time in the provider’s zone, not the browser’s', () => {
    expect(zonedInstant('2027-02-01', '10:00', 'America/Denver')).toEqual({ ok: true, iso: '2027-02-01T17:00:00.000Z' });
    // Austin: resident and nonresident windows on one day, Central time.
    expect(zonedInstant('2027-01-12', '09:00', 'America/Chicago')).toEqual({ ok: true, iso: '2027-01-12T15:00:00.000Z' });
    expect(zonedInstant('2027-01-12', '12:00', 'America/Chicago')).toEqual({ ok: true, iso: '2027-01-12T18:00:00.000Z' });
    expect(zonedInstant('2027-07-15', '12:00', 'America/Chicago')).toEqual({ ok: true, iso: '2027-07-15T17:00:00.000Z' });
  });

  it('queues daylight-saving gaps and repeats for review', () => {
    expect(zonedInstant('2027-03-14', '02:30', 'America/Denver')).toEqual({ ok: false, reason: 'time-nonexistent' });
    expect(zonedInstant('2027-11-07', '01:30', 'America/Chicago')).toEqual({ ok: false, reason: 'time-ambiguous' });
    expect(zonedInstant('2027-11-07', '03:00', 'America/Chicago')).toEqual({ ok: true, iso: '2027-11-07T09:00:00.000Z' });
  });

  it('accepts real region zones and gives each community its own zone, unknown ones none', () => {
    expect(isTimeZone('America/Denver')).toBe(true);
    expect(isTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('UTC')).toBe(false);
    expect(legacyTimeZone('denver')).toBe('America/Denver');
    expect(legacyTimeZone('colorado')).toBe('America/Denver');
    expect(legacyTimeZone('albuquerque')).toBe('America/Denver');
    expect(legacyTimeZone('austin')).toBe('America/Chicago');
    expect(legacyTimeZone('nowhere')).toBeNull();
    expect(legacyTimeZone(null)).toBeNull();
    expect(civilToday('America/Denver', new Date('2027-02-01T06:30:00Z'))).toBe('2027-01-31');
  });
});

describe('revisions and scope', () => {
  it('starts a new revision for schedule changes only', () => {
    const base = event();
    expect(scheduleKey({ ...base, sourceUrl: 'https://other.example', officialUrl: null } as EventRecord)).toBe(scheduleKey(base));
    expect(scheduleKey({ ...base, localTime: '11:00' })).not.toBe(scheduleKey(base));
    expect(scheduleKey({ ...base, audience: 'Members' })).not.toBe(scheduleKey(base));
    const scoped = event({ allSessions: false, sessionIds: ['wk2', 'wk1'] });
    expect(scheduleKey(scoped)).toBe(scheduleKey({ ...scoped, sessionIds: ['wk1', 'wk2'] }));
  });

  it('hides an event whose last session went away instead of broadening it', () => {
    const live = new Set(['wk1', 'wk2']);
    expect(eventState(event({ allSessions: false, sessionIds: ['wk1'] }), camp, live, '2026-12-20')).toBe('live');
    expect(eventState(event({ allSessions: false, sessionIds: ['gone'] }), camp, live, '2026-12-20')).toBe('scope');
    expect(eventState(event({ allSessions: false, sessionIds: [] }), camp, live, '2026-12-20')).toBe('scope');
    expect(eventState(event({ status: 'DISPUTED' }), camp, live, '2026-12-20')).toBe('disputed');
  });

  it('ends an event at season rollover', () => {
    const live = new Set(['wk1']);
    const after = { ...camp, registrationSeason: 2027 } as typeof camp;
    expect(eventState(event({ season: 2027 }), after, live, '2027-09-02')).toBe('ended');
    expect(eventState(event({ season: 2028 }), after, live, '2026-12-20')).toBe('later');
  });
});

describe('family timeline', () => {
  const today = '2026-12-20';

  it('shows the listing opening as a general event until a reviewed general, all-sessions one replaces it', () => {
    const legacy = buildTimeline(camp, [], today);
    expect(legacy).toMatchObject([{ id: 'legacy-open-museum', legacy: true, localTime: '10:00', startsAt: '2027-02-04T17:00:00.000Z' }]);
    expect(buildTimeline(camp, [event()], today).map((e) => e.id)).toEqual(['e1']);
  });

  it('keeps the listing opening beside a priority-group event on the same date', () => {
    const members = event({ id: 'members', audience: 'Members' });
    expect(buildTimeline(camp, [members], today).map((e) => e.id)).toEqual(['legacy-open-museum', 'members']);
  });

  it('keeps the listing opening beside a single-session event', () => {
    const early = event({ id: 'wk1-early', allSessions: false, sessionIds: ['wk1'], localDate: '2027-01-23', startsAt: '2027-01-23T17:00:00.000Z' });
    const list = buildTimeline(camp, [early], today);
    expect(list.map((e) => e.id)).toEqual(['wk1-early', 'legacy-open-museum']);
    expect(list[0].sessions).toEqual([{ id: 'wk1', label: 'Week 1' }]);
  });

  it('orders membership windows on Feb 1, 2 and 4 and marks a disputed one unconfirmed', () => {
    const events = [
      event({ id: 'general' }),
      event({ id: 'premier', audience: 'Premier members', localDate: '2027-02-01', startsAt: '2027-02-01T17:00:00.000Z' }),
      event({ id: 'members', audience: 'Members', localDate: '2027-02-02', startsAt: '2027-02-02T17:00:00.000Z', status: 'DISPUTED' }),
      event({ id: 'draft', status: 'DRAFT', localDate: '2027-01-01' }),
    ];
    const list = buildTimeline(camp, events, today);
    expect(list.map((e) => [e.id, e.confirmed])).toEqual([['premier', true], ['members', false], ['general', true]]);
    expect(nextEvent(list, new Date('2027-02-01T18:00:00Z'))?.id).toBe('members');
  });

  it('reads a legacy time in the community’s zone, keeps unknown ones date-only, and hides a passed listing date', () => {
    // Austin: 10:00 AM Central is 16:00 UTC in February.
    const austin = { ...camp, communitySlug: 'austin' } as typeof camp;
    expect(buildTimeline(austin, [], today)[0]).toMatchObject({ localTime: '10:00', startsAt: '2027-02-04T16:00:00.000Z', timeZone: 'America/Chicago' });
    // Albuquerque stays Mountain: 17:00 UTC.
    const abq = { ...camp, communitySlug: 'albuquerque' } as typeof camp;
    expect(buildTimeline(abq, [], today)[0]).toMatchObject({ startsAt: '2027-02-04T17:00:00.000Z', timeZone: 'America/Denver' });
    const elsewhere = { ...camp, communitySlug: 'nowhere' } as typeof camp;
    expect(buildTimeline(elsewhere, [], today)[0]).toMatchObject({ localTime: null, startsAt: null, timeZone: null });
    expect(buildTimeline(camp, [], '2027-02-05')).toEqual([]);
  });

  it('says a passed opening has arrived, never that it is open', () => {
    const [e] = buildTimeline(camp, [event()], today);
    expect(eventPhase(e, new Date('2027-02-04T16:59:00Z'))).toBe('today');
    expect(eventPhase(e, new Date('2027-02-04T17:00:00Z'))).toBe('passed');
    expect(eventPhase({ localDate: e.localDate, timeZone: e.timeZone, startsAt: null }, new Date('2027-02-04T23:00:00Z'))).toBe('today');
  });

  it('formats the provider’s own date and zone in English and Spanish', () => {
    const [e] = buildTimeline(camp, [event()], today);
    expect(formatEventDay('2027-02-04')).toBe('Thu, Feb 4');
    expect(formatEventDay('2027-02-04', 'es')).toMatch(/4.*feb/i);
    expect(formatEventTime(e)).toBe('10:00 AM MST');
    expect(formatEventTime({ ...e, localTime: null, startsAt: null })).toBeNull();
  });
});

describe('staff input', () => {
  const opts = { seasons: [2026, 2027, 2028], sessionIds: new Set(['wk1', 'wk2']) };
  const base = { season: 2027, kind: 'OPENING', localDate: '2027-02-01', localTime: '10:00', timeZone: 'America/Denver', allSessions: true, sourceUrl: 'https://museum.example' };

  it('requires an explicit all-sessions scope or chosen current sessions', () => {
    expect(parseEventInput({ ...base, allSessions: false }, opts)).toEqual({ error: expect.stringMatching(/sessions/) });
    expect(parseEventInput({ ...base, allSessions: false, sessionIds: ['other'] }, opts)).toEqual({ error: expect.stringMatching(/current sessions/) });
    expect(parseEventInput({ ...base, allSessions: false, sessionIds: ['wk1'] }, opts)).toMatchObject({ value: { allSessions: false, sessionIds: ['wk1'] } });
    expect(parseEventInput(base, opts)).toMatchObject({ value: { allSessions: true, sessionIds: [], audience: '', officialUrl: null } });
  });

  it('rejects bad times, zones, dates and links', () => {
    expect(parseEventInput({ ...base, localTime: '9am' }, opts)).toHaveProperty('error');
    expect(parseEventInput({ ...base, timeZone: 'Mountain' }, opts)).toHaveProperty('error');
    expect(parseEventInput({ ...base, localDate: '2029-01-01' }, opts)).toHaveProperty('error');
    expect(parseEventInput({ ...base, sourceUrl: 'javascript:alert(1)' }, opts)).toHaveProperty('error');
    expect(parseEventInput({ ...base, kind: 'WAITLIST' }, opts)).toHaveProperty('error');
    expect(parseEventInput({ ...base, localTime: '' }, opts)).toMatchObject({ value: { localTime: null } });
  });
});

describe('reminders', () => {
  it('promises advance notice only, never on or after the date', () => {
    expect(reminderDue('WEEK', '2027-02-04', '2027-01-28')).toBe(true);
    expect(reminderDue('WEEK', '2027-02-04', '2027-02-02')).toBe(true);
    expect(reminderDue('WEEK', '2027-02-04', '2027-02-03')).toBe(false);
    expect(reminderDue('DAY', '2027-02-04', '2027-02-03')).toBe(true);
    expect(reminderDue('DAY', '2027-02-04', '2027-02-04')).toBe(false);
    expect(reminderStillUseful('DAY', '2027-02-04', '2027-02-05')).toBe(false);
    expect(reminderStillUseful('WEEK', '2027-02-04', '2027-02-04')).toBe(false);
  });

  it('reaches only accounts both switches include', () => {
    const listing = { id: 'museum', communitySlug: 'denver' };
    const on = readRollout('X', { X: 'on' });
    const pilot = readRollout('X', { X: 'staff', X_ACCOUNTS: 'parent' });
    const other = readRollout('X', { X: 'staff', X_ACCOUNTS: 'someone-else' });
    expect(reminderAudience(on, on, 'parent', listing)).toBe(true);
    expect(reminderAudience(on, pilot, 'parent', listing)).toBe(true);
    expect(reminderAudience(on, pilot, 'other', listing)).toBe(false);
    expect(reminderAudience(other, on, 'parent', listing)).toBe(false);
    expect(reminderAudience(on, readRollout('X', { X: 'on', X_COMMUNITIES: 'boulder' }), 'parent', listing)).toBe(false);
    expect(reminderAudience(readRollout('X', {}), on, 'parent', listing)).toBe(false);
    expect(reminderAudience(on, on, null, listing)).toBe(false);
  });

  it('labels a correction and an unconfirmed date in the email', () => {
    const item = { eventId: 'e1', kind: 'OPENING' as const, audience: 'Members', localDate: '2027-02-02', localTime: '10:00', timeZone: 'America/Denver',
      startsAt: '2027-02-02T17:00:00.000Z', campName: 'Art <Camp>', campUrl: 'https://camp.fit/c/denver/camps/art', officialUrl: null, sessions: [], correction: false, unconfirmed: false };
    const plain = renderRegistrationReminder({ to: 'parent@campfit.test', items: [item] });
    expect(plain.subject).toBe('Coming up · camp registration dates');
    expect(plain.text).toContain('Registration opens · Members · Art <Camp>');
    expect(plain.text).toContain('Tue, Feb 2, 2027, 10:00 AM MST');
    expect(plain.html).toContain('Art &lt;Camp&gt;');
    const fix = renderRegistrationReminder({ to: 'parent@campfit.test', items: [{ ...item, correction: true, unconfirmed: true }] });
    expect(fix.subject).toBe('Correction · camp registration dates');
    expect(fix.text).toContain('Correction · no longer confirmed');
  });
});

describe('calendar entries', () => {
  const opts = { campName: 'Museum Camp', detailsUrl: 'https://camp.fit/c/denver/camps/museum', stamp: new Date('2026-12-20T12:00:00Z'), snapshotDay: 'Dec 20, 2026' };
  const timed = buildTimeline(camp, [event()], '2026-12-20')[0];

  it('keeps one UID across a reschedule and uses UTC for exact times', () => {
    const moved = buildTimeline(camp, [event({ localDate: '2027-02-05', startsAt: '2027-02-05T17:00:00.000Z', revision: 2 })], '2026-12-20')[0];
    const a = eventIcsLines(timed, opts);
    const b = eventIcsLines(moved, opts);
    expect(a.find((l) => l.startsWith('UID:'))).toBe('UID:registration-event-e1@camp.fit');
    expect(b.find((l) => l.startsWith('UID:'))).toBe('UID:registration-event-e1@camp.fit');
    expect(a).toContain('DTSTART:20270204T170000Z');
    expect(b).toContain('SEQUENCE:2');
    expect(a.join('\n')).toContain('Snapshot from Dec 20\\, 2026. This file does not update');
  });

  it('exports an unknown time as a date only, and an unconfirmed date without an alarm', () => {
    const dateOnly: TimelineEvent = { ...timed, localTime: null, startsAt: null };
    const lines = eventIcsLines(dateOnly, opts);
    expect(lines).toContain('DTSTART;VALUE=DATE:20270204');
    expect(lines).toContain('DTEND;VALUE=DATE:20270205');
    const disputed = eventIcsLines({ ...timed, confirmed: false }, opts);
    expect(disputed.find((l) => l.startsWith('SUMMARY:'))).toBe('SUMMARY:Unconfirmed · Registration opens · Museum Camp');
    expect(disputed).not.toContain('BEGIN:VALARM');
  });

  it('keeps the UID the export always used for the listing opening', () => {
    const [legacy] = buildTimeline(camp, [], '2026-12-20');
    expect(eventIcsLines(legacy, opts)).toContain('UID:registration-museum@camp.fit');
  });
});

describe('one opening per page', () => {
  const listing = { registrationOpenDate: '2027-02-04', registrationOpenTime: '10:00 AM' };
  const before = new Date('2027-01-20T12:00:00Z');

  it('uses the listing fields without a timeline, or when the timeline shows them', () => {
    expect(shownOpening(listing, undefined, before)).toEqual(listing);
    expect(shownOpening(listing, buildTimeline(camp, [], '2026-12-20'), before)).toEqual(listing);
  });

  it('follows a reviewed general opening that replaced the listing date', () => {
    const moved = buildTimeline(camp, [event({ localDate: '2027-02-05', startsAt: '2027-02-05T17:00:00.000Z' })], '2026-12-20');
    expect(shownOpening(listing, moved, before)).toEqual({ registrationOpenDate: '2027-02-05', registrationOpenTime: '10:00 AM' });
    const central = buildTimeline(camp, [event({ timeZone: 'America/Chicago', startsAt: '2027-02-04T16:00:00.000Z' })], '2026-12-20');
    expect(shownOpening(listing, central, before)).toEqual({ registrationOpenDate: '2027-02-04', registrationOpenTime: null });
  });

  it('keeps a reviewed time only in the listing’s own zone, which its label names', () => {
    const austin = { ...camp, communitySlug: 'austin' } as typeof camp;
    const central = buildTimeline(austin, [event({ timeZone: 'America/Chicago', startsAt: '2027-02-04T16:00:00.000Z' })], '2026-12-20');
    expect(shownOpening({ ...listing, communitySlug: 'austin' }, central, before)).toMatchObject({ registrationOpenDate: '2027-02-04', registrationOpenTime: '10:00 AM' });
    const mountain = buildTimeline(austin, [event()], '2026-12-20');
    expect(shownOpening({ ...listing, communitySlug: 'austin' }, mountain, before)).toMatchObject({ registrationOpenTime: null });
    // An unknown community never gets a time it might not use.
    expect(shownOpening({ ...listing, communitySlug: 'nowhere' }, buildTimeline({ ...camp, communitySlug: 'nowhere' } as typeof camp, [event()], '2026-12-20'), before))
      .toMatchObject({ registrationOpenDate: '2027-02-04', registrationOpenTime: null });
  });

  it('shows no date when the general opening is unconfirmed, passed or absent', () => {
    expect(shownOpening(listing, buildTimeline(camp, [event({ status: 'DISPUTED' })], '2026-12-20'), before)).toEqual({ registrationOpenDate: null, registrationOpenTime: null });
    expect(shownOpening(listing, buildTimeline(camp, [event()], '2026-12-20'), new Date('2027-02-05T12:00:00Z'))).toEqual({ registrationOpenDate: null, registrationOpenTime: null });
    const groupOnly = buildTimeline({ ...camp, registrationOpenDate: null } as typeof camp, [event({ audience: 'Members' })], '2026-12-20');
    expect(shownOpening(listing, groupOnly, before)).toEqual({ registrationOpenDate: null, registrationOpenTime: null });
  });

  it('keeps a single Registration row in Compare, with the listing opening as fallback', () => {
    const compare = readFileSync('components/compare-client.tsx', 'utf8');
    expect(compare.match(/label="Registration"/g)).toHaveLength(1);
    expect(compare).toMatch(/registrationDates\?\.\[c\.id\] \?[\s\S]{0,120}RegistrationNextDate[\s\S]{0,80}: c\.registrationOpenDate \?/);
  });

  it('puts the dates first on the camp page and lets every other opening mention follow them', () => {
    const page = readFileSync('app/c/[community]/camps/[slug]/page.tsx', 'utf8');
    expect(page.indexOf('<RegistrationTimeline')).toBeLessThan(page.indexOf('<RegistrationPrep'));
    expect(page).toContain('<RegistrationPill camp={{ ...camp, ...opening }} />');
    expect(page).toContain('!registrationDates && camp.registrationOpenDate && (');
    expect(page).toMatch(/const listedOpening = !registrationDates &&/);
  });
});

describe('compact date lists', () => {
  const day = (id: string, localDate: string) => ({ id, localDate, startsAt: null, timeZone: 'America/Denver' });
  const list = [day('a', '2027-01-10'), day('b', '2027-02-01'), day('c', '2027-02-02'), day('d', '2027-02-04'), day('e', '2027-03-01')];
  const now = new Date('2027-01-20T12:00:00Z');

  it('lists the nearest three ahead and keeps the rest, passed included, for the disclosure', () => {
    const { shown, more } = splitTimeline(list, 3, now);
    expect(shown.map((e) => e.id)).toEqual(['b', 'c', 'd']);
    expect(more.map((e) => e.id)).toEqual(['a', 'e']);
  });

  it('shows everything when it fits, and the latest passed date when nothing is ahead', () => {
    expect(splitTimeline(list.slice(1, 3), 3, now)).toEqual({ shown: list.slice(1, 3), more: [] });
    const { shown, more } = splitTimeline(list.slice(0, 2), 3, new Date('2027-03-02T12:00:00Z'));
    expect(shown.map((e) => e.id)).toEqual(['b']);
    expect(more.map((e) => e.id)).toEqual(['a']);
  });

  it('offers a sessions shortcut on the camp page only beside pilot panels', () => {
    const page = readFileSync('app/c/[community]/camps/[slug]/page.tsx', 'utf8');
    expect(page).toMatch(/everySession\.length > 0 && \(registrationDates \|\| prep \|\| care \|\| availability\) && \(\s*<a href="#session-heading"/);
  });
});
