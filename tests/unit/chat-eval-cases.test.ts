import { describe, expect, it } from 'vitest';
import { caseProblem, namesCamp, sampleReport, STARTER_CASES, unsupportedFigures } from '@/lib/admin/chat-eval-cases';
import { TOOL_NAMES } from '@/lib/admin/chat-types';

describe('chat evaluation cases', () => {
  it('every starter question is a valid case, is unique, and the set covers every report', () => {
    for (const input of STARTER_CASES) expect(caseProblem(input), input.message).toBeNull();
    expect(new Set(STARTER_CASES.map((input) => input.message)).size).toBe(STARTER_CASES.length);
    expect(new Set(STARTER_CASES.flatMap((input) => input.reports))).toEqual(new Set(TOOL_NAMES));
  });

  it('refuses a question the chat answers without a model, and a listing question with no camp', () => {
    expect(caseProblem({ message: 'hi', reports: ['work'] })).toMatch(/between 3 and/);
    expect(caseProblem({ message: 'What can you do?', reports: ['work'] })).toMatch(/fixed help text/);
    expect(caseProblem({ message: 'Add https://camp.example.test/summer please', reports: ['links'] })).toMatch(/link/);
    expect(caseProblem({ message: 'How is Cedar Hollow doing?', reports: ['listing'] })).toMatch(/camp name/);
    expect(caseProblem({ message: 'How is Cedar Hollow doing?', reports: ['listing', 'work'], query: 'Cedar Hollow' })).toMatch(/one right report/);
    expect(caseProblem({ message: 'What failed?', reports: ['failures'], query: 'Cedar Hollow' })).toMatch(/Only a listing/);
    expect(caseProblem({ message: 'What failed?', reports: ['nope'] })).toMatch(/Choose the report/);
    expect(caseProblem({ message: 'What failed?', reports: ['failures'], page: 'not-a-page' })).toMatch(/page from the list/);
    expect(caseProblem({ message: 'What failed?', reports: ['failures'], page: 'listing-checks' })).toBeNull();
  });

  it('finds figures an answer did not get from its report or the conversation', () => {
    const report = sampleReport('reviews');
    const check = (reply: string, said = '') => unsupportedFigures(reply, 'reviews', report, said);
    expect(check('18 camp changes and 2 provider changes are waiting. The oldest has waited 9 days.')).toEqual([]);
    // A sum, a difference or a percentage of two report figures is worked out, not invented.
    expect(check('There are 20 changes waiting.')).toEqual([]);
    expect(check('16 more camp changes than provider changes.')).toEqual([]);
    expect(unsupportedFigures('About 72% of listings have dates, and 28% do not.', 'coverage', sampleReport('coverage'), '')).toEqual([]);
    expect(check('There are 25 changes waiting.')).toEqual(['25']);
    // List numbering is not a figure; a year the person mentioned is theirs.
    expect(check('1. 18 camp changes\n2. 2 provider changes')).toEqual([]);
    expect(check('For 2027, 18 camp changes are waiting.', 'What about 2027?')).toEqual([]);
    expect(check('For 2027, 18 camp changes are waiting.')).toEqual(['2027']);
    expect(unsupportedFigures('Crawls made 1930 model calls and used 4.8 million tokens.', 'usage', sampleReport('usage'), '')).toEqual([]);
  });

  it('accepts a camp name with extra words, and refuses another camp or a fragment', () => {
    expect(namesCamp('Cedar Hollow Day Camp', 'cedar hollow day camp')).toBe(true);
    expect(namesCamp('Cedar Hollow Day Camp', 'the Cedar Hollow Day Camp listing')).toBe(true);
    expect(namesCamp('Cedar Hollow Day Camp', 'Cedar Hollow')).toBe(true);
    expect(namesCamp('Cedar Hollow Day Camp', 'Camp')).toBe(false);
    expect(namesCamp('Cedar Hollow Day Camp', 'Maple Street Art Camp')).toBe(false);
    expect(namesCamp('Cedar Hollow Day Camp', undefined)).toBe(false);
    expect(sampleReport('listing', 'Cedar Hollow Day Camp').card.title).toBe('Cedar Hollow Day Camp');
  });
});
