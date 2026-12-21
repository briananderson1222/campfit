import { describe, expect, it } from 'vitest';
import { pilotFor } from '@/lib/communities';
import { validateSessionDrafts, type SessionDraft } from '@/lib/admin/session-drafts';
import data from '@/data/sessions/albuquerque-2027.json';
import leads from '@/data/discovery/albuquerque-camp-programs.json';

const drafts = data as SessionDraft[];
const bySlug = (slug: string) => drafts.find((d) => d.slug === slug)!;
// The first batch, checked before the school and sports batches were merged.
const FIRST_BATCH = [
  'Albuquerque Academy Think Summer', 'National Museum of Nuclear Science & History',
  'Ronald Gardenswartz Jewish Community Center of Greater Albuquerque', "Explora Science Center and Children's Museum",
  'Championship Basketball Academy', 'Sandia Preparatory School SummerPrep',
];
const firstBatch = drafts.filter((d) => FIRST_BATCH.includes(d.provider));
const dates = (d: SessionDraft) => d.sessions.map((s) => s.startDate);

describe('Albuquerque 2027 sessions', () => {
  it('validate against the Albuquerque leads', () => {
    expect(validateSessionDrafts('albuquerque', data, leads)).toEqual([]);
  });

  it('give each Explora camp its own session and the grades its label names', () => {
    const grade = (g: string) => (g === 'Pre-K' ? -1 : g === 'K' ? 0 : Number(g));
    const explora = drafts.filter((d) => d.slug.includes('explora'));
    for (const d of explora)
      for (const s of d.sessions) {
        const [, lo, hi] = /^(?:Grades )?(Pre-K|K|\d)(?: &|–) ?(K|\d)/.exec(s.label)!;
        expect([s.minGrade, s.maxGrade], s.label).toEqual([grade(lo), grade(hi)]);
        expect(s.minGrade).toBeGreaterThanOrEqual(d.minGrade!);
        expect(s.maxGrade).toBeLessThanOrEqual(d.maxGrade!);
      }
    expect(explora[0].sessions.map((s) => s.label)).toEqual(expect.arrayContaining(['Grades K–2: Pi All Around', 'Grades K–2: Moving Forces']));
  });

  it('name Sandia Prep closures on the sessions they fall in', () => {
    const labels = drafts.filter((d) => d.slug.startsWith('albuquerque-sandia-prep')).flatMap((d) => d.sessions);
    for (const s of labels) {
      const hasJune18 = s.startDate <= '2027-06-18' && s.endDate >= '2027-06-18';
      const hasJuly5 = s.startDate <= '2027-07-05' && s.endDate >= '2027-07-05';
      expect(s.label.includes('closed June 18'), s.label).toBe(hasJune18);
      expect(s.label.includes('closed July 5'), s.label).toBe(hasJuly5);
    }
    expect(bySlug('albuquerque-sandia-prep-main-stage-musical').sessions.map((s) => s.price?.amount)).toEqual([750, 750]);
  });

  it('keep Think Summer as one six-week program, with no invented weeks or price', () => {
    const full = bySlug('albuquerque-academy-think-summer-full-day');
    expect(full.sessions).toEqual([
      expect.objectContaining({ startDate: '2027-06-14', endDate: '2027-07-23', startTime: '8:10 AM', endTime: '3:30 PM', earlyDropOff: '7:15 AM', latePickup: '5:30 PM' }),
    ]);
    expect(full.note).toMatch(/Juneteenth and Independence Day/);
    // In the first batch only the Sandia Prep musicals publish one rate for everyone.
    expect(firstBatch.flatMap((d) => d.sessions).filter((s) => s.price)).toHaveLength(2);
  });

  it('cover the January 4 school day off from several providers', () => {
    const jan4 = new Set(drafts.filter((d) => dates(d).includes('2027-01-04')).map((d) => d.provider));
    expect([...jan4].filter((p) => FIRST_BATCH.includes(p))).toHaveLength(3);
    expect(jan4.has('Learners Chess')).toBe(true);
  });

  it('draw on summer programs from several providers', () => {
    const summer = drafts.filter((d) => d.campType === 'SUMMER_DAY').map((d) => d.provider);
    expect(new Set(summer).size).toBeGreaterThanOrEqual(3);
    const area = pilotFor('albuquerque')!.cities as readonly string[];
    for (const d of drafts) expect(area.includes(d.city) && d.state === 'NM', d.slug).toBe(true);
    expect(new Set(drafts.map((d) => d.city))).toEqual(new Set(['Albuquerque', 'Rio Rancho']));
  });

  it('hold the three Rock 101 programs until 2027 dates are published, with hours in the copy', () => {
    const rock = drafts.filter((d) => d.provider === 'Rock 101 Music Academy');
    expect(rock.map((d) => [d.name, d.minAge, d.maxAge])).toEqual([
      ['Rock 101 Young Guns Summer Session', 7, 11],
      ['Rock 101 Old School Summer Session', 12, 18],
      ['Rock 101 Summer FreeBirds', 3, 6],
    ]);
    for (const d of rock) {
      expect(d).toMatchObject({ datesPending: true, sessions: [], category: 'MUSIC' });
      expect(d.description).toMatch(/Monday–Friday, \d{1,2}:00( AM| PM)?–\d{1,2}:00 PM/);
    }
    expect(rock.find((d) => d.slug.endsWith('freebirds'))!.address).toBe('');
  });

  it('keep the three Camp Invention venues as published for 2027', () => {
    const venues = drafts.filter((d) => d.provider === 'Camp Invention');
    expect(venues.map((d) => [d.city, d.address, d.sessions[0].startDate, d.sessions[0].endDate, d.sessions[0].price?.amount])).toEqual([
      ['Rio Rancho', '2100 10th St SE', '2027-06-07', '2027-06-11', 315],
      ['Rio Rancho', '3100 Stapleton Ave NE', '2027-07-05', '2027-07-09', 315],
      ['Albuquerque', '311 Shropshire Place NW', '2027-07-12', '2027-07-16', 295],
    ]);
    for (const d of venues) {
      expect(d).toMatchObject({ minGrade: 0, maxGrade: 6 });
      expect(d.sessions).toEqual([expect.objectContaining({ startTime: '9:00 AM', endTime: '3:30 PM' })]);
    }
  });

  it('keep the Learners Chess days from its public calendar', () => {
    const spring = ['2027-03-22', '2027-03-23', '2027-03-24', '2027-03-25', '2027-03-26'];
    expect(dates(bySlug('albuquerque-learners-chess-central-single-day'))).toEqual(['2027-01-04', '2027-02-15', ...spring, '2027-03-29', '2027-03-30']);
    expect(dates(bySlug('albuquerque-learners-chess-rio-rancho-single-day'))).toEqual(['2027-01-04', ...spring]);
    for (const slug of ['albuquerque-learners-chess-central-single-day', 'albuquerque-learners-chess-rio-rancho-single-day'])
      for (const s of bySlug(slug).sessions) expect([s.startTime, s.endTime, s.earlyDropOff, s.price]).toEqual(['8:30 AM', '4:30 PM', undefined, undefined]);
  });

  it('keep the BioPark grade and fee blocks, with drop-off and pickup windows for families', () => {
    const half = bySlug('albuquerque-biopark-spring-break-half-day');
    const full = bySlug('albuquerque-biopark-spring-break-full-day');
    expect([half.minGrade, half.maxGrade, full.minGrade, full.maxGrade]).toEqual([0, 1, 2, 5]);
    expect(half.sessions.map((s) => s.price?.amount)).toEqual([65, 65]);
    expect(full.sessions.map((s) => s.price?.amount)).toEqual([120, 120]);
    for (const d of [half, full]) {
      expect(dates(d)).toEqual(['2027-03-22', '2027-03-24']);
      expect(d.description).toMatch(/Drop off 8:45–9:00 AM/);
      expect(d.description).toMatch(/book one per facility/);
      expect(d.note).toMatch(/recheck the fees/);
    }
    expect(half.description).toMatch(/pick up 12:15–12:30 PM/);
    expect(full.description).toMatch(/pick up 3:45–4:00 PM/);
    expect(bySlug('albuquerque-camp-biopark-summer')).toMatchObject({ minGrade: 0, maxGrade: 9, datesPending: true, sessions: [] });
  });

  it('hold City spring break until the week is posted, without borrowed grades', () => {
    const d = bySlug('albuquerque-city-community-center-spring-break');
    expect(d).toMatchObject({ datesPending: true, sessions: [], campType: 'SCHOOL_BREAK' });
    expect(d.description).toMatch(/Monday–Friday, 7:30 AM–5:30 PM/);
    expect([d.minAge, d.maxAge, d.minGrade, d.maxGrade]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('flag every pending draft with an empty session list, and only pending drafts', () => {
    for (const d of drafts) expect(d.sessions.length === 0, d.slug).toBe(d.datesPending === true);
  });

  it('keep lead-only arts providers for a 2027 recheck', () => {
    const arts = ['NDI New Mexico', 'Harwood Art Center', 'Flamenco Works', 'Albuquerque Youth Symphony Program', 'Canvas and Coffee', 'New Mexico Young Actors', 'Stitchology'];
    for (const name of arts) {
      const lead = leads.find((l) => l.name === name)!;
      expect(lead.provenanceExcerpt, name).toMatch(/Recheck for 2027/);
      expect(drafts.some((d) => d.provider === name), name).toBe(false);
    }
  });

  it('keep only the two confirmed soccer weeks and the pending Stone Age camp from the sports batch', () => {
    const real = bySlug('albuquerque-real-madrid-foundation-soccer-camp');
    expect(real).toMatchObject({ address: '2811 Karsten Ct SE', minAge: 5, maxAge: 17 });
    expect(real.sessions).toEqual([expect.objectContaining({ startDate: '2027-06-07', endDate: '2027-06-11', startTime: '8:00 AM', endTime: '2:00 PM' })]);
    const arsenal = bySlug('albuquerque-arsenal-soccer-camp');
    expect(arsenal.sessions).toEqual([{ label: 'Summer camp week', startDate: '2027-07-26', endDate: '2027-07-30', startTime: '8:00 AM', endTime: '2:00 PM' }]);
    expect([arsenal.address, arsenal.minAge, arsenal.maxAge]).toEqual(['', undefined, undefined]);
    expect(arsenal.description).toMatch(/Location TBD/);
    expect(arsenal.description).toMatch(/camp kit .*extra cost/);
    expect(bySlug('albuquerque-stone-age-spring-climbing-camp')).toMatchObject({ datesPending: true, sessions: [], address: '' });
    for (const provider of ['Cottonwood Gulch Expeditions', 'Ultimate Ninja Gym', 'New Mexico United', 'Enchanted Equine Adventures'])
      expect(drafts.some((d) => d.provider === provider), provider).toBe(false);
  });

  it('keep the two Nike Swim Camp sessions at UNM with their own ages, and no draft for the add-on clinic', () => {
    const swim = bySlug('albuquerque-nike-swim-camp-unm');
    expect(swim).toMatchObject({ address: '300 Cornell Dr SE', zip: '87106', minAge: 9, maxAge: 18, campType: 'SUMMER_DAY' });
    expect(swim.sessions.map((s) => [s.label, s.startDate, s.endDate, s.startTime, s.endTime, s.price?.amount])).toEqual([
      ['Session I (ages 9–18)', '2027-06-01', '2027-06-04', '9:00 AM', '3:00 PM', 319],
      ['Session II (ages 12–18)', '2027-06-07', '2027-06-10', '9:00 AM', '3:00 PM', 319],
    ]);
    expect(swim.note).toMatch(/Starts & Turns clinic .*June 11/);
  });

  it('hold the new lead-only providers until they publish readable 2027 sessions', () => {
    for (const name of ['UNM Lobo Athletics Summer Camps', 'SOL Forest School', 'Tuskegee Airmen Inc. Albuquerque Chapter']) {
      expect(leads.some((l) => l.name === name), name).toBe(true);
      expect(drafts.some((d) => d.provider === name), name).toBe(false);
    }
  });
});
