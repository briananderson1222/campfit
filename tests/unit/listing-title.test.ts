import { describe, expect, it } from 'vitest';
import { listingTitle } from '@/lib/listing-title';

const title = (name: string, more: Parameters<typeof listingTitle>[0] extends infer T ? Partial<T> : never = {}) =>
  listingTitle({ name, ...more });

describe('listingTitle', () => {
  it('titles the program and puts the provider under it', () => {
    expect(title('Colorado Mountain Club – Moab Adventure', { providerName: 'Colorado Mountain Club', city: 'Golden' }))
      .toEqual({ title: 'Moab Adventure', provider: 'Colorado Mountain Club' });
    expect(title('Colorado Mountain Club – Backpacking – Flat Tops Wilderness', { providerName: 'Colorado Mountain Club' }))
      .toEqual({ title: 'Backpacking – Flat Tops Wilderness', provider: 'Colorado Mountain Club' });
    expect(title('Camp Elim · Winter SimulCamp', { providerName: 'Camp Elim' }))
      .toEqual({ title: 'Winter SimulCamp', provider: 'Camp Elim' });
    expect(title('Craft and Create · Fort Collins Museum of Discovery', { providerName: 'Fort Collins Museum of Discovery' }))
      .toEqual({ title: 'Craft and Create', provider: 'Fort Collins Museum of Discovery' });
  });

  it('shows the organization name when the listing has one', () => {
    expect(title('Lakewood • Camp E.C.O.', { providerName: 'Lakewood', organizationName: 'City of Lakewood' }))
      .toEqual({ title: 'Camp E.C.O.', provider: 'City of Lakewood' });
    expect(title('Counselor in Training (CIT) Program', { providerName: 'Dream Big Day Camp', organizationName: 'Dream Big Day Camp' }))
      .toEqual({ title: 'Counselor in Training (CIT) Program', provider: 'Dream Big Day Camp' });
  });

  it('keeps a name whose rest is only where the camp meets', () => {
    expect(title('Swimming Simply – Wheat Ridge', { providerName: 'Swimming Simply', city: 'Wheat Ridge' }))
      .toEqual({ title: 'Swimming Simply – Wheat Ridge', provider: null });
    expect(title('Ta Da Gymnastics • Broadway', { organizationName: 'Ta Da Gymnastics', address: '1500 S Broadway' }))
      .toEqual({ title: 'Ta Da Gymnastics • Broadway', provider: null });
  });

  it('keeps a name whose rest is a place the directory knows, even when this listing does not say so', () => {
    expect(title('Camp Galileo – Lowry', { organizationName: 'Camp Galileo', city: 'Denver', namePlaces: ['Denver', 'Lowry'] }))
      .toEqual({ title: 'Camp Galileo – Lowry', provider: null });
    expect(title('Ta Da Gymnastics • Broadway', { organizationName: 'Ta Da Gymnastics', namePlaces: ['Broadway'] }))
      .toEqual({ title: 'Ta Da Gymnastics • Broadway', provider: null });
    // A place inside a program's name is not the whole rest: it is still the program.
    expect(title('Colorado Mountain Club – Moab Adventure', { organizationName: 'Colorado Mountain Club', namePlaces: ['Moab'] }))
      .toEqual({ title: 'Moab Adventure', provider: 'Colorado Mountain Club' });
  });

  it('never splits on a sub-brand or a provider record it does not match exactly', () => {
    expect(title('Avid4 Blue Sky • 1 Week, Grades 1–2', { providerName: 'Avid4', organizationName: 'Avid4 Adventure' }))
      .toEqual({ title: 'Avid4 Blue Sky • 1 Week, Grades 1–2', provider: 'Avid4 Adventure' });
    expect(title('Camp Galileo – Lowry', { providerName: 'Galileo Camps' }))
      .toEqual({ title: 'Camp Galileo – Lowry', provider: null });
    expect(title('Cherry Creek Dance', { providerName: 'Docs' })).toEqual({ title: 'Cherry Creek Dance', provider: null });
    expect(title('Denver Botanic Gardens', { providerName: 'Botanic Gardens' })).toEqual({ title: 'Denver Botanic Gardens', provider: null });
  });

  it('matches names regardless of case, punctuation and "&"', () => {
    expect(title("Steve & Kate's • Lowry", { providerName: "Steve and Kate's", city: 'Denver' }))
      .toEqual({ title: 'Lowry', provider: "Steve & Kate's" });
  });
});
