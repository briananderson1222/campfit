import { describe, expect, it } from 'vitest';
import { PREP_COPY, prepDay, prepSeasonLabel } from '@/lib/registration-prep-copy';

describe('registration prep words', () => {
  it('has every label in English and Spanish', () => {
    expect(Object.keys(PREP_COPY.es).sort()).toEqual(Object.keys(PREP_COPY.en).sort());
    expect(PREP_COPY.en.done(1, 2)).toBe('1 of 2 done');
    expect(PREP_COPY.es.done(1, 2)).toBe('1 de 2 hechos');
    expect(PREP_COPY.es.heading).toBe('Prepárate para inscribirte');
    // Each saved camp's checklist summary names its camp (screen readers, and tests that pick one).
    expect(PREP_COPY.en.heading + PREP_COPY.en.forCamp('Watercolor Workshop')).toBe('Get ready to register for Watercolor Workshop');
    expect(PREP_COPY.es.forCamp('Taller')).toBe(' para Taller');
  });

  it('translates the season chip but leaves anything else as entered', () => {
    expect(prepSeasonLabel('Summer 2027', 'es')).toBe('Verano 2027');
    expect(prepSeasonLabel('2026–27 school year', 'es')).toBe('Año escolar 2026–27');
    expect(prepSeasonLabel('Summer 2027', 'en')).toBe('Summer 2027');
    expect(prepSeasonLabel('Spring break', 'es')).toBe('Spring break');
  });

  it('formats civil dates as themselves and instants in Denver', () => {
    expect(prepDay('2026-12-20', 'en')).toBe('Dec 20, 2026');
    expect(prepDay('2027-01-30', 'en', false)).toBe('Jan 30');
    expect(prepDay('2027-01-30', 'es', false)).toMatch(/30.*ene/i);
    expect(prepDay('2026-12-21T05:00:00.000Z', 'en')).toBe('Dec 20, 2026');
  });
});
